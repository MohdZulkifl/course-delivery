import { Router } from 'express';
import { pool, withActor } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError, UUID_RE, handle } from '../utils/http.js';

/*
 * Progress: a learner marks lessons complete, and anyone allowed can read the
 * result. Mounted at /api/enrollments (next to enrollments.js), so the paths are
 *   POST /api/enrollments/:enrollmentId/lessons/:lessonId/complete
 *   GET  /api/enrollments/:enrollmentId/progress
 *
 * Progress is never typed in by anyone. The only thing a learner can do is
 * record "I finished this lesson". Everything else follows from the database:
 *  - the first lesson moves the enrollment Not Started -> In Progress;
 *  - finishing the last active lesson moves it In Progress -> Completed;
 *  - last_progress_at is refreshed each time, which feeds the inactivity alerts.
 * Those moves happen in the lesson_progress triggers, in the same transaction,
 * so there is no endpoint to set a status and no way to make an illegal move.
 *
 * Rules:
 *  - Only the enrolled learner can record progress (instructors cannot do it for
 *    them; lesson_progress_guard checks this in the database as well).
 *  - Lessons can be done in any order.
 *  - A lesson cannot be un-completed: completion rows are immutable by design.
 *  - Marking the same lesson twice is harmless (200 instead of 201, nothing changes).
 *  - Archived courses are frozen: no new progress.
 */

const router = Router();

const notFound = (res, what) => res.status(404).json({ error: `${what} not found.` });

router.param('enrollmentId', (_req, res, next, id) =>
  UUID_RE.test(id) ? next() : notFound(res, 'Enrollment'),
);
router.param('lessonId', (_req, res, next, id) =>
  UUID_RE.test(id) ? next() : notFound(res, 'Lesson'),
);

/*
 * One enrollment with its per-lesson state, or null. Only ACTIVE lessons are
 * listed and counted, matching the rule the completion trigger uses.
 */
async function fetchProgress(db, enrollmentId) {
  const { rows } = await db.query(
    `SELECT e.id AS enrollment_id, e.course_id, e.learner_id, u.name AS learner_name,
            e.status, e.started_at, e.completed_at, e.last_progress_at
     FROM enrollments e
     JOIN users u ON u.id = e.learner_id
     WHERE e.id = $1`,
    [enrollmentId],
  );
  const enrollment = rows[0];
  if (!enrollment) return null;

  const lessonRows = await db.query(
    `SELECT l.id, l.title, l.position, lp.completed_at
     FROM lessons l
     LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.enrollment_id = $1
     WHERE l.course_id = $2 AND l.removed_at IS NULL
     ORDER BY l.position`,
    [enrollmentId, enrollment.course_id],
  );
  const lessons = lessonRows.rows.map((l) => ({ ...l, completed: l.completed_at !== null }));

  return {
    ...enrollment,
    lessons_total: lessons.length,
    lessons_completed: lessons.filter((l) => l.completed).length,
    lessons,
  };
}

// POST /api/enrollments/:enrollmentId/lessons/:lessonId/complete  — learner.
router.post(
  '/:enrollmentId/lessons/:lessonId/complete',
  requireAuth,
  requireRole('learner'),
  handle(async (req, res) => {
    const enrollmentId = req.params.enrollmentId.toLowerCase();
    const lessonId = req.params.lessonId.toLowerCase();

    const { progress, isNew } = await withActor(req.user.id, async (db) => {
      // Looked up by BOTH id and learner, so someone else's enrollment is simply
      // "not found". The row is locked to serialise a learner's quick double clicks.
      const found = await db.query(
        `SELECT e.course_id, c.status AS course_status
         FROM enrollments e
         JOIN courses c ON c.id = e.course_id
         WHERE e.id = $1 AND e.learner_id = $2
         FOR UPDATE OF e`,
        [enrollmentId, req.user.id],
      );
      const enrollment = found.rows[0];
      if (!enrollment) throw new HttpError(404, 'Enrollment not found.');
      if (enrollment.course_status === 'archived') {
        throw new HttpError(409, 'This course is archived, so progress can no longer be recorded.');
      }

      // The lesson must be an active lesson of THIS enrollment's course.
      const lesson = await db.query(
        `SELECT 1 FROM lessons WHERE id = $1 AND course_id = $2 AND removed_at IS NULL`,
        [lessonId, enrollment.course_id],
      );
      if (!lesson.rows[0]) throw new HttpError(404, 'Lesson not found.');

      // ON CONFLICT makes a repeat a no-op; the triggers only run for a real insert.
      // If the enrollment is already Completed, the trigger rejects a NEW lesson
      // (for example one added after completion) with its own 409 message.
      const inserted = await db.query(
        `INSERT INTO lesson_progress (enrollment_id, lesson_id, course_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (enrollment_id, lesson_id) DO NOTHING
         RETURNING lesson_id`,
        [enrollmentId, lessonId, enrollment.course_id],
      );

      return {
        isNew: inserted.rowCount === 1,
        progress: await fetchProgress(db, enrollmentId),
      };
    });

    res.status(isNew ? 201 : 200).json({ progress, already_completed: !isNew });
  }),
);

// GET /api/enrollments/:enrollmentId/progress  — the learner's own progress, or any
// learner's for an instructor. A learner asking for someone else's gets 404.
router.get(
  '/:enrollmentId/progress',
  requireAuth,
  handle(async (req, res) => {
    const progress = await fetchProgress(pool, req.params.enrollmentId.toLowerCase());
    const allowed =
      progress && (req.user.role === 'instructor' || progress.learner_id === req.user.id);
    if (!allowed) throw new HttpError(404, 'Enrollment not found.');
    res.json({ progress });
  }),
);

export default router;