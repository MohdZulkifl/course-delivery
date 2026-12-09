import { Router } from 'express';
import { withActor } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError, UUID_RE, handle, text } from '../utils/http.js';

/*
 * Lessons inside a course: add, edit, reorder, remove. Instructor only.
 * Mounted at /api/courses/:courseId/lessons.
 *
 * Reading lessons is NOT done here. GET /api/courses/:id already returns the
 * lessons in order with the right visibility per role (content locked for
 * learners who are not enrolled), so there is a single copy of that rule.
 *
 * Positions are always 1..n with no gaps among active lessons. Every write
 * keeps that true, so "position" is simply "n-th lesson".
 *
 * How the database helps:
 *  - Removal is soft (removed_at), so learners' progress history survives.
 *  - Triggers write the activity log: lesson_added, lesson_edited,
 *    lesson_reordered, lesson_removed. That is why every write runs inside
 *    withActor() and why this file never touches course_activity.
 *  - A trigger refuses to remove the last lesson of a published course.
 *  - The (course_id, position) unique constraint is deferred, so positions can
 *    be shifted in one statement without tripping over each other.
 *
 * Audit side effect: a trigger logs one lesson_reordered entry for each lesson
 * whose position really changes, so moving or removing lesson 1 of 10 logs the
 * nine lessons that shifted. Only rows that change are updated, to keep that minimal.
 */

const router = Router({ mergeParams: true }); // :courseId comes from the parent path
router.use(requireAuth, requireRole('instructor'));

const MAX_TITLE = 200;
const MAX_CONTENT = 100000;

const notFound = (res, what) => res.status(404).json({ error: `${what} not found.` });

router.use((req, res, next) =>
  UUID_RE.test(req.params.courseId) ? next() : notFound(res, 'Course'),
);
router.param('lessonId', (_req, res, next, id) =>
  UUID_RE.test(id) ? next() : notFound(res, 'Lesson'),
);

// ------------------------------------------------------------- input ----

// Accepts 3 or "3"; returns null for anything else.
function toPositiveInt(raw) {
  const isNumeric = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '');
  const n = isNumeric ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : null;
}

// Create needs a title; edit (partial) accepts any subset, at least one.
function parseLessonInput(body, { partial }) {
  const values = {};

  if (!partial || body?.title !== undefined) {
    const title = text(body?.title).trim();
    if (title.length < 1 || title.length > MAX_TITLE) {
      return { error: `Title is required and must be at most ${MAX_TITLE} characters.` };
    }
    values.title = title;
  }

  if (body?.content !== undefined) {
    if (typeof body.content !== 'string' || body.content.length > MAX_CONTENT) {
      return { error: `Content must be text of at most ${MAX_CONTENT} characters.` };
    }
    values.content = body.content; // kept exactly as typed (may be markdown)
  }

  if (body?.position !== undefined && body.position !== null) {
    const position = toPositiveInt(body.position);
    if (position === null) return { error: 'position must be a whole number, 1 or higher.' };
    values.position = position;
  }

  if (partial && Object.keys(values).length === 0) return { error: 'Nothing to update.' };
  return { values };
}

// ------------------------------------------------------------- queries ----

/*
 * Locks the course row for the rest of the transaction. This serialises lesson
 * changes per course (two removals cannot both pass the "last lesson" check) and
 * stops a concurrent archive from slipping in. Publish locks the same row.
 */
async function lockCourse(db, courseId) {
  const { rows } = await db.query('SELECT status FROM courses WHERE id = $1 FOR UPDATE', [
    courseId,
  ]);
  if (!rows[0]) throw new HttpError(404, 'Course not found.');
  if (rows[0].status === 'archived') {
    throw new HttpError(409, 'Lessons cannot be changed on an archived course. Restore it first.');
  }
}

async function listLessons(db, courseId) {
  const { rows } = await db.query(
    `SELECT id, title, content, position, created_at, updated_at
     FROM lessons
     WHERE course_id = $1 AND removed_at IS NULL
     ORDER BY position`,
    [courseId],
  );
  return rows;
}

async function activeLessonIds(db, courseId) {
  const { rows } = await db.query(
    `SELECT id FROM lessons
     WHERE course_id = $1 AND removed_at IS NULL
     ORDER BY position`,
    [courseId],
  );
  return rows.map((r) => r.id);
}

// Gives the listed lessons positions 1..n in the given order. Rows that already
// have the right position are skipped so they do not create audit entries.
async function applyOrder(db, courseId, orderedIds) {
  await db.query(
    `UPDATE lessons l
     SET position = v.pos
     FROM unnest($2::uuid[]) WITH ORDINALITY AS v(id, pos)
     WHERE l.id = v.id
       AND l.course_id = $1
       AND l.removed_at IS NULL
       AND l.position IS DISTINCT FROM v.pos`,
    [courseId, orderedIds],
  );
}

/*
 * After a lesson is removed, a learner who had finished every remaining lesson
 * has nothing left to do, and nothing would ever move them to Completed (that
 * normally happens when they finish a lesson). Complete them here. This is the
 * normal In Progress -> Completed move; the enrollment trigger re-checks it.
 */
async function completeFinishedEnrollments(db, courseId) {
  await db.query(
    `UPDATE enrollments e
     SET status = 'completed', completed_at = now()
     WHERE e.course_id = $1
       AND e.status = 'in_progress'
       AND EXISTS (SELECT 1 FROM lessons WHERE course_id = $1 AND removed_at IS NULL)
       AND NOT EXISTS (
         SELECT 1 FROM lessons l
         WHERE l.course_id = $1 AND l.removed_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM lesson_progress lp
             WHERE lp.enrollment_id = e.id AND lp.lesson_id = l.id
           )
       )`,
    [courseId],
  );
}

// -------------------------------------------------------------- routes ----

// POST /api/courses/:courseId/lessons  — add a lesson (at the end, or at `position`).
router.post(
  '/',
  handle(async (req, res) => {
    const { error, values } = parseLessonInput(req.body, { partial: false });
    if (error) throw new HttpError(400, error);
    const { courseId } = req.params;

    const { id, lessons } = await withActor(req.user.id, async (db) => {
      await lockCourse(db, courseId);

      const count = (await activeLessonIds(db, courseId)).length;
      const position = values.position ?? count + 1;
      if (position > count + 1) {
        throw new HttpError(400, `position must be between 1 and ${count + 1}.`);
      }

      // Make room first, so only lessons that really move are logged as reordered.
      await db.query(
        `UPDATE lessons SET position = position + 1
         WHERE course_id = $1 AND removed_at IS NULL AND position >= $2`,
        [courseId, position],
      );
      const { rows } = await db.query(
        `INSERT INTO lessons (course_id, title, content, position)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [courseId, values.title, values.content ?? '', position],
      );
      return { id: rows[0].id, lessons: await listLessons(db, courseId) };
    });

    res.status(201).json({ lesson: lessons.find((l) => l.id === id), lessons });
  }),
);

// PUT /api/courses/:courseId/lessons/order  — set the whole running order at once
// (what a drag-and-drop screen sends). Body: { lesson_ids: [...] } listing every
// active lesson exactly once.
router.put(
  '/order',
  handle(async (req, res) => {
    const requested = req.body?.lesson_ids;
    const wellFormed =
      Array.isArray(requested) && requested.every((id) => typeof id === 'string' && UUID_RE.test(id));
    if (!wellFormed) throw new HttpError(400, 'lesson_ids must be a list of lesson ids.');

    const orderedIds = requested.map((id) => id.toLowerCase());
    const { courseId } = req.params;

    const lessons = await withActor(req.user.id, async (db) => {
      await lockCourse(db, courseId);

      const current = await activeLessonIds(db, courseId);
      const wanted = new Set(orderedIds);
      const isExactSet =
        wanted.size === orderedIds.length &&
        wanted.size === current.length &&
        current.every((id) => wanted.has(id));
      if (!isExactSet) {
        throw new HttpError(400, 'lesson_ids must list every lesson of this course exactly once.');
      }

      await applyOrder(db, courseId, orderedIds);
      return listLessons(db, courseId);
    });

    res.json({ lessons });
  }),
);

// PATCH /api/courses/:courseId/lessons/:lessonId  — edit title/content and/or move
// the lesson to `position`.
router.patch(
  '/:lessonId',
  handle(async (req, res) => {
    const { error, values } = parseLessonInput(req.body, { partial: true });
    if (error) throw new HttpError(400, error);
    const { courseId } = req.params;
    const lessonId = req.params.lessonId.toLowerCase();

    const lessons = await withActor(req.user.id, async (db) => {
      await lockCourse(db, courseId);

      const { rows } = await db.query(
        `SELECT title, content FROM lessons
         WHERE id = $1 AND course_id = $2 AND removed_at IS NULL
         FOR UPDATE`,
        [lessonId, courseId],
      );
      const current = rows[0];
      if (!current) throw new HttpError(404, 'Lesson not found.');

      const title = values.title ?? current.title;
      const content = values.content ?? current.content;
      // Skip no-op updates so they do not bump updated_at or the activity log.
      if (title !== current.title || content !== current.content) {
        await db.query('UPDATE lessons SET title = $2, content = $3 WHERE id = $1', [
          lessonId,
          title,
          content,
        ]);
      }

      // Moving is a separate statement: the trigger logs only one kind of change
      // per UPDATE, so combining it with a text edit would hide the edit.
      if (values.position !== undefined) {
        const ids = await activeLessonIds(db, courseId);
        if (values.position > ids.length) {
          throw new HttpError(400, `position must be between 1 and ${ids.length}.`);
        }
        const reordered = ids.filter((id) => id !== lessonId);
        reordered.splice(values.position - 1, 0, lessonId);
        await applyOrder(db, courseId, reordered);
      }

      return listLessons(db, courseId);
    });

    res.json({ lesson: lessons.find((l) => l.id === lessonId), lessons });
  }),
);

// DELETE /api/courses/:courseId/lessons/:lessonId  — remove a lesson. It is only
// marked removed, so learners' progress history is kept. The database refuses to
// remove the last lesson of a published course.
router.delete(
  '/:lessonId',
  handle(async (req, res) => {
    const { courseId } = req.params;
    const lessonId = req.params.lessonId.toLowerCase();

    const lessons = await withActor(req.user.id, async (db) => {
      await lockCourse(db, courseId);

      const { rows } = await db.query(
        `SELECT id FROM lessons
         WHERE id = $1 AND course_id = $2 AND removed_at IS NULL
         FOR UPDATE`,
        [lessonId, courseId],
      );
      if (!rows[0]) throw new HttpError(404, 'Lesson not found.');

      await db.query('UPDATE lessons SET removed_at = now(), position = NULL WHERE id = $1', [
        lessonId,
      ]);

      // Close the gap, then settle learners who had finished everything that is left.
      await applyOrder(db, courseId, await activeLessonIds(db, courseId));
      await completeFinishedEnrollments(db, courseId);
      return listLessons(db, courseId);
    });

    res.json({ lessons });
  }),
);

export default router;