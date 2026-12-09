import { Router } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError, handle, parsePositiveInt } from '../utils/http.js';

/*
 * Dashboard (goal 8). Instructor only: it aggregates every learner's progress,
 * which learners must not see (goal 1). Mounted at /api/dashboard.
 *
 *   GET /api/dashboard?course_limit=20
 *
 * Everything is aggregated in SQL; nothing is loaded and summed in Node.
 *
 * Definitions (also written in docs/decisions.md):
 *  - total_learners          active learner ACCOUNTS (not only those enrolled).
 *  - published_courses       courses currently in 'published'.
 *  - completions_this_month  enrollments completed since the 1st of this month.
 *  - learners_in_progress    DISTINCT learners with at least one In Progress
 *                            enrollment. A learner on three courses counts once.
 *                            in_progress_enrollments is the per-course count.
 *
 * Time: months and weeks are cut in UTC and weeks start on Monday, so the
 * numbers do not depend on the database session's timezone. The comparisons are
 * made against the raw completed_at column so enrollments_completed_idx stays usable.
 *
 * The weekly chart always returns exactly 8 buckets (this week and the 7 before
 * it), with 0 for weeks with no completions, so the chart has no gaps.
 */

const router = Router();
router.use(requireAuth, requireRole('instructor'));

const DEFAULT_COURSE_LIMIT = 20;
const MAX_COURSE_LIMIT = 100;

// UTC midnight of the first of this month, as a timestamptz.
const MONTH_START = `(date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')`;

const HEADLINE_SQL = `
  SELECT
    (SELECT count(*)::int FROM users WHERE role = 'learner' AND is_active)           AS total_learners,
    (SELECT count(*)::int FROM courses WHERE status = 'published')                   AS published_courses,
    (SELECT count(*)::int FROM enrollments
       WHERE status = 'completed' AND completed_at >= ${MONTH_START})                AS completions_this_month,
    (SELECT count(DISTINCT learner_id)::int FROM enrollments
       WHERE status = 'in_progress')                                                 AS learners_in_progress,
    (SELECT count(*)::int FROM enrollments WHERE status = 'in_progress')             AS in_progress_enrollments`;

const BY_STATE_SQL = `SELECT status, count(*)::int AS n FROM enrollments GROUP BY status`;

// Drafts cannot have enrollments, so only published and archived courses are listed.
// Busiest courses first. The window count is the number of courses before LIMIT.
const BY_COURSE_SQL = `
  SELECT c.id AS course_id, c.title, c.status,
         count(e.id) FILTER (WHERE e.status = 'not_started')::int AS not_started,
         count(e.id) FILTER (WHERE e.status = 'in_progress')::int AS in_progress,
         count(e.id) FILTER (WHERE e.status = 'completed')::int   AS completed,
         count(e.id)::int                                         AS total,
         (count(*) OVER ())::int                                  AS courses_total
  FROM courses c
  LEFT JOIN enrollments e ON e.course_id = c.id
  WHERE c.status <> 'draft'
  GROUP BY c.id
  ORDER BY count(e.id) DESC, lower(c.title), c.id
  LIMIT $1`;

const WEEKLY_SQL = `
  WITH weeks AS (
    SELECT gs AS week_start,
           (gs AT TIME ZONE 'UTC')                           AS starts_at,
           ((gs + interval '1 week') AT TIME ZONE 'UTC')     AS ends_at
    FROM generate_series(
      date_trunc('week', now() AT TIME ZONE 'UTC') - interval '7 weeks',
      date_trunc('week', now() AT TIME ZONE 'UTC'),
      interval '1 week'
    ) AS gs
  )
  SELECT to_char(w.week_start, 'YYYY-MM-DD') AS week_start,
         count(e.id)::int AS completions
  FROM weeks w
  LEFT JOIN enrollments e
    ON e.status = 'completed' AND e.completed_at >= w.starts_at AND e.completed_at < w.ends_at
  GROUP BY w.week_start
  ORDER BY w.week_start`;

// GET /api/dashboard
router.get(
  '/',
  handle(async (req, res) => {
    const courseLimit = parsePositiveInt(req.query.course_limit, DEFAULT_COURSE_LIMIT, MAX_COURSE_LIMIT);
    if (courseLimit === null) throw new HttpError(400, 'course_limit must be a positive integer.');

    const [headline, byState, byCourse, weekly] = await Promise.all([
      pool.query(HEADLINE_SQL),
      pool.query(BY_STATE_SQL),
      pool.query(BY_COURSE_SQL, [courseLimit]),
      pool.query(WEEKLY_SQL),
    ]);

    // Always return all three states, even when one has no rows.
    const states = { not_started: 0, in_progress: 0, completed: 0 };
    for (const { status, n } of byState.rows) states[status] = n;

    res.set('Cache-Control', 'no-store');
    res.json({
      generated_at: new Date().toISOString(),
      headline: headline.rows[0],
      enrollments_by_state: {
        ...states,
        total: states.not_started + states.in_progress + states.completed,
      },
      enrollments_by_course: {
        shown: byCourse.rows.length,
        total_courses: byCourse.rows[0]?.courses_total ?? 0,
        data: byCourse.rows.map(({ courses_total: _total, ...course }) => course),
      },
      completions_by_week: weekly.rows, // [{ week_start: 'YYYY-MM-DD' (Monday, UTC), completions }]
    });
  }),
);

export default router;