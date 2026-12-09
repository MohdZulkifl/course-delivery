import { Router } from 'express';
import { pool, withActor } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError, UUID_RE, handle, parsePositiveInt, text } from '../utils/http.js';

/*
 * Inactivity alerts (goal 10). Instructor only. Mounted at /api/alerts.
 *
 *   GET  /api/alerts?course_id=&page=&page_size=   the alerts, longest quiet first
 *   GET  /api/alerts/count                          the number for the nav badge
 *   POST /api/alerts/:enrollmentId/dismiss          dismiss one learner on one course
 *
 * An "alert" is a row of the inactivity_alerts view: In Progress, course not
 * archived, last_progress_at older than 14 days, and no dismissal recorded for
 * that exact last_progress_at. Nothing is stored per alert, so there is nothing
 * to clean up or to get out of sync.
 *
 * Why a dismissed alert comes back (goal 10):
 *  A dismissal remembers the last_progress_at it was made for (progress_marker).
 *  When the learner completes another lesson, last_progress_at moves, the old
 *  dismissal no longer matches, and 14 quiet days later the view lists them again.
 *
 * The marker is NEVER taken from the client. Postgres stores microseconds and a
 * JS Date only milliseconds, so a round-tripped value would not compare equal.
 * The dismiss statement copies last_progress_at straight from the view in SQL.
 *
 * Dismiss only works on a CURRENT alert. If the learner is not quiet right now
 * we refuse (409) rather than record a dismissal, because a dismissal recorded
 * against a fresh marker would silently suppress the NEXT alert for that learner.
 *
 * Learners whose account is deactivated are left out of the list and the count.
 */

const router = Router();
router.use(requireAuth, requireRole('instructor'));

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

router.param('enrollmentId', (_req, res, next, id) =>
  UUID_RE.test(id) ? next() : res.status(404).json({ error: 'Alert not found.' }),
);

// Shared by the list and the count so the badge always matches the list.
const ALERT_FROM = `
  FROM inactivity_alerts a
  JOIN courses c ON c.id = a.course_id
  JOIN users u ON u.id = a.learner_id AND u.is_active`;

// GET /api/alerts/count  — small and cheap: this is polled for the badge.
router.get(
  '/count',
  handle(async (_req, res) => {
    const { rows } = await pool.query(`SELECT count(*)::int AS count ${ALERT_FROM}`);
    res.set('Cache-Control', 'no-store');
    res.json({ count: rows[0].count });
  }),
);

// GET /api/alerts
router.get(
  '/',
  handle(async (req, res) => {
    const page = parsePositiveInt(req.query.page, 1, 1_000_000);
    const pageSize = parsePositiveInt(req.query.page_size, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    if (page === null || pageSize === null) {
      throw new HttpError(400, 'page and page_size must be positive integers.');
    }

    const params = [];
    const where = [];
    const courseId = text(req.query.course_id).toLowerCase();
    if (courseId) {
      if (!UUID_RE.test(courseId)) throw new HttpError(400, 'course_id must be a valid id.');
      params.push(courseId);
      where.push(`a.course_id = $${params.length}`);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const countParams = [...params];
    params.push(pageSize, (page - 1) * pageSize);

    const [count, list] = await Promise.all([
      pool.query(`SELECT count(*)::int AS total ${ALERT_FROM} ${whereSql}`, countParams),
      pool.query(
        `SELECT a.enrollment_id, a.course_id, c.title AS course_title,
                a.learner_id, u.name AS learner_name, u.email::text AS learner_email,
                a.last_progress_at,
                floor(extract(epoch FROM now() - a.last_progress_at) / 86400)::int AS days_quiet,
                lt.n AS lessons_total, lc.n AS lessons_completed
         ${ALERT_FROM}
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS n FROM lessons
           WHERE course_id = a.course_id AND removed_at IS NULL
         ) lt ON true
         LEFT JOIN LATERAL (
           SELECT count(*)::int AS n
           FROM lesson_progress lp
           JOIN lessons l ON l.id = lp.lesson_id AND l.course_id = lp.course_id
           WHERE lp.enrollment_id = a.enrollment_id AND l.removed_at IS NULL
         ) lc ON true
         ${whereSql}
         ORDER BY a.last_progress_at, a.enrollment_id
         LIMIT $${params.length - 1} OFFSET $${params.length}`,
        params,
      ),
    ]);

    const total = count.rows[0].total;
    res.set('Cache-Control', 'no-store');
    res.json({
      data: list.rows,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  }),
);

// POST /api/alerts/:enrollmentId/dismiss  — no body needed.
// 201 = dismissed now, 200 = it was already dismissed (a double click is harmless).
router.post(
  '/:enrollmentId/dismiss',
  handle(async (req, res) => {
    const enrollmentId = req.params.enrollmentId.toLowerCase();

    let outcome;
    try {
      outcome = await withActor(req.user.id, async (db) => {
        // Same lock the lesson_progress trigger takes. If the learner completes a
        // lesson at this moment, one of us waits, and the marker we copy below
        // is the committed latest one, so the stale-marker check cannot trip.
        const locked = await db.query('SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE', [
          enrollmentId,
        ]);
        if (!locked.rows[0]) throw new HttpError(404, 'Alert not found.');

        const inserted = await db.query(
          `INSERT INTO alert_dismissals (enrollment_id, dismissed_by, progress_marker)
           SELECT a.enrollment_id, $2, a.last_progress_at
           FROM inactivity_alerts a
           WHERE a.enrollment_id = $1
           ON CONFLICT (enrollment_id, progress_marker) DO NOTHING
           RETURNING dismissed_at`,
          [enrollmentId, req.user.id],
        );
        if (inserted.rows[0]) return { isNew: true, dismissedAt: inserted.rows[0].dismissed_at };

        // Nothing inserted: either already dismissed for the current marker, or not quiet.
        const existing = await db.query(
          `SELECT d.dismissed_at
           FROM alert_dismissals d
           JOIN enrollments e ON e.id = d.enrollment_id AND d.progress_marker = e.last_progress_at
           WHERE d.enrollment_id = $1`,
          [enrollmentId],
        );
        if (existing.rows[0]) return { isNew: false, dismissedAt: existing.rows[0].dismissed_at };

        throw new HttpError(
          409,
          'This learner is not flagged as inactive right now, so there is nothing to dismiss.',
        );
      });
    } catch (err) {
      // alert_dismissals_guard: the marker moved between our read and the insert.
      if (err.code === '23514') throw new HttpError(409, err.message);
      throw err;
    }

    res.status(outcome.isNew ? 201 : 200).json({
      enrollment_id: enrollmentId,
      dismissed: true,
      already_dismissed: !outcome.isNew,
      dismissed_at: outcome.dismissedAt,
    });
  }),
);

export default router;