import { Router } from 'express';
import { pool, withActor } from '../db/pool.js';
import { requireAuth } from '../middleware/auth.js';
import { HttpError, UUID_RE, handle, parsePositiveInt, text } from '../utils/http.js';

/*
 * Course activity log (goal 9). Mounted at /api/courses/:courseId/activity.
 *
 *   GET  /api/courses/:courseId/activity   read the log (newest first)
 *   POST /api/courses/:courseId/activity   add a comment
 *
 * There is deliberately NO PUT / PATCH / DELETE route. Any other method on this
 * path answers 405. That is the application half of "nothing can be rewritten";
 * the database half is the course_activity triggers (UPDATE / DELETE / TRUNCATE
 * all raise), so even a bug or a direct query cannot edit history.
 *
 * Who can do what:
 *  - Instructor: reads the full log of any course, comments on any course.
 *  - Learner: only for a course they are ENROLLED in (archived courses stay
 *    reachable, because enrollment history is kept). They see comments and the
 *    course/lesson lifecycle events, but NOT learner_enrolled (it carries other
 *    learners' ids) or lesson_reordered (noise). The filter is applied in SQL
 *    from the verified role, never from a query parameter.
 *
 * Writes: the only thing written here is a 'comment' row, inside withActor() so
 * course_activity_comment_guard can check actor_id = app.actor_id. All other
 * log rows are written by triggers in other routes' transactions.
 *
 * Pagination is keyset (?before=<id>), not OFFSET: the log is append-only and
 * new rows keep arriving at the top, so page numbers would shift under the reader.
 */

const router = Router({ mergeParams: true }); // :courseId comes from the parent path
router.use(requireAuth);
router.use((req, res, next) =>
  UUID_RE.test(req.params.courseId) ? next() : res.status(404).json({ error: 'Course not found.' }),
);

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const MAX_COMMENT = 2000;

const ALL_TYPES = [
  'course_created', 'course_edited', 'course_published', 'course_archived',
  'course_restored', 'lesson_added', 'lesson_edited', 'lesson_reordered',
  'lesson_removed', 'learner_enrolled', 'comment',
];
// What a learner may see. Everything else is instructor-only.
const LEARNER_TYPES = ALL_TYPES.filter((t) => t !== 'learner_enrolled' && t !== 'lesson_reordered');

// 405 for every method except GET and POST. (HEAD/OPTIONS are handled by Express.)
router.all('/', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'POST') return next();
  res.set('Allow', 'GET, POST');
  return res.status(405).json({ error: 'The activity log is append-only. It cannot be edited or deleted.' });
});

// ------------------------------------------------------------- queries ----

// The course plus whether the viewer is enrolled in it, or null if it does not exist.
async function loadCourse(db, courseId, user) {
  const { rows } = await db.query(
    `SELECT c.status,
            EXISTS (SELECT 1 FROM enrollments e
                    WHERE e.course_id = c.id AND e.learner_id = $2) AS enrolled
     FROM courses c WHERE c.id = $1`,
    [courseId, user.id],
  );
  return rows[0] ?? null;
}

// Instructors always pass. A learner must be enrolled; a learner who is not gets
// 404 for an unpublished course (it must not be discoverable) and 403 otherwise.
function assertAccess(course, user, action) {
  if (!course) throw new HttpError(404, 'Course not found.');
  if (user.role === 'learner' && !course.enrolled) {
    if (course.status !== 'published') throw new HttpError(404, 'Course not found.');
    throw new HttpError(403, `Enrol in this course to ${action}.`);
  }
}

const ENTRY_SQL = `
  SELECT a.id::text AS id, a.type, a.body, a.details, a.created_at,
         a.actor_id, u.name AS actor_name, u.role AS actor_role
  FROM course_activity a
  JOIN users u ON u.id = a.actor_id`;

const shape = (r) => ({
  id: r.id,
  type: r.type,
  body: r.body,
  details: r.details,
  created_at: r.created_at,
  actor: { id: r.actor_id, name: r.actor_name, role: r.actor_role },
});

// -------------------------------------------------------------- routes ----

// GET /api/courses/:courseId/activity?limit=&before=&type=
router.get(
  '/',
  handle(async (req, res) => {
    const courseId = req.params.courseId.toLowerCase();

    const limit = parsePositiveInt(req.query.limit, DEFAULT_LIMIT, MAX_LIMIT);
    if (limit === null) throw new HttpError(400, 'limit must be a positive integer.');

    const before = text(req.query.before);
    if (before && !/^\d{1,18}$/.test(before)) {
      throw new HttpError(400, 'before must be an activity id.');
    }

    const requestedType = text(req.query.type);
    if (requestedType && !ALL_TYPES.includes(requestedType)) {
      throw new HttpError(400, `type must be one of: ${ALL_TYPES.join(', ')}.`);
    }

    const course = await loadCourse(pool, courseId, req.user);
    assertAccess(course, req.user, 'see its activity');

    // Learners are limited to LEARNER_TYPES; asking for a hidden type just finds nothing.
    let types = requestedType ? [requestedType] : null;
    if (req.user.role === 'learner') {
      types = (types ?? LEARNER_TYPES).filter((t) => LEARNER_TYPES.includes(t));
    }
    if (types && types.length === 0) return res.json({ data: [], has_more: false, next_before: null });

    const params = [courseId];
    const where = ['a.course_id = $1'];
    if (types) {
      params.push(types);
      where.push(`a.type = ANY($${params.length}::activity_type[])`);
    }
    if (before) {
      params.push(before);
      where.push(`a.id < $${params.length}::bigint`);
    }
    params.push(limit + 1); // one extra row tells us whether there is a next page

    const { rows } = await pool.query(
      `${ENTRY_SQL}
       WHERE ${where.join(' AND ')}
       ORDER BY a.id DESC
       LIMIT $${params.length}`,
      params,
    );

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    res.json({
      data: page.map(shape),
      has_more: hasMore,
      next_before: hasMore ? page[page.length - 1].id : null,
    });
  }),
);

// POST /api/courses/:courseId/activity  { body }  — add a comment.
router.post(
  '/',
  handle(async (req, res) => {
    const courseId = req.params.courseId.toLowerCase();

    const body = text(req.body?.body).trim();
    if (body.length < 1 || body.length > MAX_COMMENT) {
      throw new HttpError(400, `A comment must be 1 to ${MAX_COMMENT} characters.`);
    }

    const entry = await withActor(req.user.id, async (db) => {
      const course = await loadCourse(db, courseId, req.user);
      assertAccess(course, req.user, 'comment');

      const { rows } = await db.query(
        `INSERT INTO course_activity (course_id, actor_id, type, body)
         VALUES ($1, $2, 'comment', $3)
         RETURNING id`,
        [courseId, req.user.id, body],
      );
      const created = await db.query(`${ENTRY_SQL} WHERE a.id = $1`, [rows[0].id]);
      return shape(created.rows[0]);
    });

    res.status(201).json({ activity: entry });
  }),
);

export default router;