import { Router } from 'express';
import { pool, withActor } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

/*
 * Courses: catalogue (search/filter/sort/paginate), create, edit, detail,
 * and the Draft -> Published -> Archived lifecycle.
 *
 * Rules this file relies on:
 *  - Every write runs inside withActor(), so the DB audit triggers record who
 *    did it (goal 9). Nothing here writes to course_activity directly.
 *  - Any instructor can manage any course (the brief gives the role these powers
 *    without ownership limits).
 *  - Lesson writes live in lessons.js; this file only reads lessons for detail.
 *  - Illegal state moves are rejected here with a clear message, and again by the
 *    DB trigger (courses_guard_status) as a backstop. The "cannot publish an empty
 *    course" rule is enforced by that trigger; its message is passed through.
 */

const router = Router();
router.use(requireAuth);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUSES = ['draft', 'published', 'archived'];
const SORT_KEYS = ['title', 'created', 'enrollments', 'relevance'];
const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;
const MAX_TITLE = 200; // matches courses.title CHECK
const MAX_DESCRIPTION = 10000;
const MAX_SEARCH = 200;

const text = (value) => (typeof value === 'string' ? value : '');

// ---------------------------------------------------------------- errors ----

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Turns known failures into { status, message }; returns null for real bugs.
function toHttpError(err) {
  if (err instanceof HttpError) return err;
  // 23514: check_violation raised by our triggers (message is written for users).
  if (err.code === '23514') return new HttpError(409, err.message);
  if (err.code === '23503') return new HttpError(400, 'The selected category does not exist.');
  if (err.code === '42501') return new HttpError(403, 'You do not have permission to do this.');
  return null;
}

// Works on Express 4 and 5: known errors become JSON, the rest go to next().
const handle = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res)).catch((err) => {
    const mapped = toHttpError(err);
    if (mapped) return res.status(mapped.status).json({ error: mapped.message });
    return next(err);
  });

// An id that is not a UUID can never exist, so answer 404 instead of a DB error.
router.param('id', (_req, res, next, id) =>
  UUID_RE.test(id) ? next() : res.status(404).json({ error: 'Course not found.' }),
);

// ------------------------------------------------------------- input ----

// Accepts 7 or "7"; returns null for anything else (smallint range).
function toSmallint(raw) {
  const isNumeric = typeof raw === 'number' || (typeof raw === 'string' && raw.trim() !== '');
  const n = isNumeric ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 1 && n <= 32767 ? n : null;
}

// Create needs title + category; edit (partial) accepts any subset, at least one.
function parseCourseInput(body, { partial }) {
  const values = {};

  if (!partial || body?.title !== undefined) {
    const title = text(body?.title).trim();
    if (title.length < 1 || title.length > MAX_TITLE) {
      return { error: `Title is required and must be at most ${MAX_TITLE} characters.` };
    }
    values.title = title;
  }

  if (body?.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.length > MAX_DESCRIPTION) {
      return { error: `Description must be text of at most ${MAX_DESCRIPTION} characters.` };
    }
    values.description = body.description.trim();
  }

  if (!partial || body?.category_id !== undefined) {
    const categoryId = toSmallint(body?.category_id);
    if (categoryId === null) return { error: 'Choose a category.' };
    values.category_id = categoryId;
  }

  if (partial && Object.keys(values).length === 0) return { error: 'Nothing to update.' };
  return { values };
}

function parsePositiveInt(raw, fallback, max) {
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) return null;
  return Math.min(n, max);
}

// Validates ?q, category_id, status, instructor_id, sort, order, page, page_size.
function parseListQuery(query) {
  const q = text(query.q).trim().slice(0, MAX_SEARCH);
  const parsed = { q };

  if (query.category_id !== undefined && query.category_id !== '') {
    parsed.categoryId = toSmallint(query.category_id);
    if (parsed.categoryId === null) return { error: 'category_id must be a positive integer.' };
  }

  if (query.status !== undefined && query.status !== '') {
    parsed.status = text(query.status);
    if (!STATUSES.includes(parsed.status)) {
      return { error: `status must be one of: ${STATUSES.join(', ')}.` };
    }
  }

  if (query.instructor_id !== undefined && query.instructor_id !== '') {
    parsed.instructorId = text(query.instructor_id);
    if (!UUID_RE.test(parsed.instructorId)) return { error: 'instructor_id must be a valid id.' };
  }

  let sort = text(query.sort) || (q ? 'relevance' : 'created');
  if (!SORT_KEYS.includes(sort)) return { error: `sort must be one of: ${SORT_KEYS.join(', ')}.` };
  if (sort === 'relevance' && !q) sort = 'created'; // nothing to rank against
  parsed.sort = sort;

  const order = (text(query.order) || (sort === 'title' ? 'asc' : 'desc')).toLowerCase();
  if (order !== 'asc' && order !== 'desc') return { error: 'order must be asc or desc.' };
  parsed.order = order;

  parsed.page = parsePositiveInt(query.page, 1, Number.MAX_SAFE_INTEGER);
  parsed.pageSize = parsePositiveInt(query.page_size, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (parsed.page === null) return { error: 'page must be a positive integer.' };
  if (parsed.pageSize === null) return { error: 'page_size must be a positive integer.' };

  return { parsed };
}

// Escapes LIKE wildcards so a search for "100%" does not match everything.
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');

// ------------------------------------------------------------- queries ----

const COURSE_COLUMNS = `
  c.id, c.title, c.description, c.status,
  c.category_id, cat.name AS category_name,
  c.instructor_id, u.name AS instructor_name,
  c.created_at, c.updated_at, c.published_at, c.archived_at,
  ec.n AS enrollment_count,
  lc.n AS lesson_count,
  me.id AS my_enrollment_id, me.status AS my_status`;

// actorParam is the placeholder (e.g. '$2') holding the viewer's id. "me" is the
// viewer's own enrollment only, so no other learner's data is ever joined in.
const courseFrom = (actorParam) => `
  FROM courses c
  JOIN categories cat ON cat.id = c.category_id
  JOIN users u ON u.id = c.instructor_id
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS n FROM enrollments WHERE course_id = c.id
  ) ec ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS n FROM lessons WHERE course_id = c.id AND removed_at IS NULL
  ) lc ON true
  LEFT JOIN enrollments me ON me.course_id = c.id AND me.learner_id = ${actorParam}`;

function shapeCourse({ my_enrollment_id: enrollmentId, my_status: status, ...course }) {
  return { ...course, my_enrollment: enrollmentId ? { id: enrollmentId, status } : null };
}

/*
 * One course as the viewer is allowed to see it, or null.
 * Learners see published courses, plus any course they are enrolled in (so an
 * archived course stays reachable from their own enrollment history).
 */
async function fetchCourse(db, id, user) {
  const learnerRule =
    user.role === 'learner' ? `AND (c.status = 'published' OR me.id IS NOT NULL)` : '';
  const { rows } = await db.query(
    `SELECT ${COURSE_COLUMNS} ${courseFrom('$2')} WHERE c.id = $1 ${learnerRule}`,
    [id, user.id],
  );
  return rows[0] ? shapeCourse(rows[0]) : null;
}

/*
 * Active lessons in running order.
 *  - Instructors get full content.
 *  - Learners not enrolled get titles only (content_locked) so enrolment, and
 *    therefore progress tracking, is how content is consumed.
 *  - Enrolled learners get content plus their OWN completed flag per lesson.
 */
async function fetchLessons(db, course, user) {
  const { rows } = await db.query(
    `SELECT id, title, content, position
     FROM lessons
     WHERE course_id = $1 AND removed_at IS NULL
     ORDER BY position`,
    [course.id],
  );
  if (user.role === 'instructor') return rows;

  if (!course.my_enrollment) {
    return rows.map(({ content: _content, ...lesson }) => ({
      ...lesson,
      content: null,
      content_locked: true,
    }));
  }

  const done = await db.query('SELECT lesson_id FROM lesson_progress WHERE enrollment_id = $1', [
    course.my_enrollment.id,
  ]);
  const completed = new Set(done.rows.map((r) => r.lesson_id));
  return rows.map((lesson) => ({ ...lesson, completed: completed.has(lesson.id) }));
}

// -------------------------------------------------------------- routes ----

// GET /api/courses  — the one catalogue list (goal 6). Everything runs in SQL.
router.get(
  '/',
  handle(async (req, res) => {
    const { error, parsed } = parseListQuery(req.query);
    if (error) throw new HttpError(400, error);

    const { q, categoryId, status, instructorId, sort, order, page, pageSize } = parsed;

    // Placeholders are numbered as values are added, so SQL text never contains input.
    const params = [];
    const add = (value) => {
      params.push(value);
      return `$${params.length}`;
    };

    const where = [];
    // Visibility is decided by the server from the verified role, never by a filter.
    if (req.user.role === 'learner') where.push(`c.status = 'published'`);

    let rank = null;
    if (q) {
      const qParam = add(q);
      const likeParam = add(`%${escapeLike(q)}%`);
      // Full-text over title+description, plus a title substring match so partial
      // words still find something. 'english' matches the generated search_tsv column.
      where.push(
        `(c.search_tsv @@ websearch_to_tsquery('english', ${qParam}::text)
          OR c.title ILIKE ${likeParam} ESCAPE '\\')`,
      );
      rank = `ts_rank(c.search_tsv, websearch_to_tsquery('english', ${qParam}::text))`;
    }
    if (categoryId) where.push(`c.category_id = ${add(categoryId)}`);
    if (status) where.push(`c.status = ${add(status)}`);
    if (instructorId) where.push(`c.instructor_id = ${add(instructorId)}`);

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    // Sort column comes from a fixed whitelist; only the direction is validated input.
    const sortSql = {
      title: 'lower(c.title)',
      created: 'c.created_at',
      enrollments: 'ec.n',
      relevance: rank,
    }[sort];

    // Count uses only the filter params, so take its copy before adding the rest.
    const countParams = [...params];
    const actorParam = add(req.user.id);
    const limitParam = add(pageSize);
    const offsetParam = add((page - 1) * pageSize);

    const [countResult, listResult] = await Promise.all([
      pool.query(`SELECT count(*)::int AS total FROM courses c ${whereSql}`, countParams),
      pool.query(
        `SELECT ${COURSE_COLUMNS} ${courseFrom(actorParam)}
         ${whereSql}
         ORDER BY ${sortSql} ${order}, c.id
         LIMIT ${limitParam} OFFSET ${offsetParam}`,
        params,
      ),
    ]);

    const total = countResult.rows[0].total;
    res.json({
      data: listResult.rows.map(shapeCourse),
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  }),
);

// POST /api/courses  — create a draft (instructor).
router.post(
  '/',
  requireRole('instructor'),
  handle(async (req, res) => {
    const { error, values } = parseCourseInput(req.body, { partial: false });
    if (error) throw new HttpError(400, error);

    const course = await withActor(req.user.id, async (db) => {
      const { rows } = await db.query(
        `INSERT INTO courses (title, description, category_id, instructor_id)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [values.title, values.description ?? '', values.category_id, req.user.id],
      );
      return fetchCourse(db, rows[0].id, req.user);
    });
    res.status(201).json({ course });
  }),
);

// GET /api/courses/:id  — course with its lessons in order.
// Unknown and not-visible both answer 404, so drafts are not discoverable by id.
router.get(
  '/:id',
  handle(async (req, res) => {
    const course = await fetchCourse(pool, req.params.id, req.user);
    if (!course) throw new HttpError(404, 'Course not found.');
    const lessons = await fetchLessons(pool, course, req.user);
    res.json({ course: { ...course, lessons } });
  }),
);

// PATCH /api/courses/:id  — edit title / description / category (instructor).
router.patch(
  '/:id',
  requireRole('instructor'),
  handle(async (req, res) => {
    const { error, values } = parseCourseInput(req.body, { partial: true });
    if (error) throw new HttpError(400, error);

    const course = await withActor(req.user.id, async (db) => {
      // Lock the row so a concurrent archive cannot slip between check and update.
      const { rows } = await db.query(
        'SELECT title, description, category_id, status FROM courses WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      const current = rows[0];
      if (!current) throw new HttpError(404, 'Course not found.');
      if (current.status === 'archived') {
        throw new HttpError(409, 'An archived course cannot be edited. Restore it first.');
      }

      const next = { ...current, ...values };
      const changed = ['title', 'description', 'category_id'].some((k) => next[k] !== current[k]);
      // Skip no-op updates so they do not bump updated_at or the activity log.
      if (changed) {
        await db.query(
          'UPDATE courses SET title = $2, description = $3, category_id = $4 WHERE id = $1',
          [req.params.id, next.title, next.description, next.category_id],
        );
      }
      return fetchCourse(db, req.params.id, req.user);
    });
    res.json({ course });
  }),
);

/*
 * Lifecycle moves. Each action is allowed from exactly one state, so any other
 * move (publish a published course, archive a draft, ...) is rejected with 409.
 */
const TRANSITIONS = {
  publish: { from: 'draft', to: 'published', rule: 'Only a draft course can be published.' },
  archive: { from: 'published', to: 'archived', rule: 'Only a published course can be archived.' },
  restore: { from: 'archived', to: 'published', rule: 'Only an archived course can be restored.' },
};

for (const [action, move] of Object.entries(TRANSITIONS)) {
  // POST /api/courses/:id/publish | archive | restore  (instructor)
  router.post(
    `/:id/${action}`,
    requireRole('instructor'),
    handle(async (req, res) => {
      const course = await withActor(req.user.id, async (db) => {
        const { rows } = await db.query('SELECT status FROM courses WHERE id = $1 FOR UPDATE', [
          req.params.id,
        ]);
        if (!rows[0]) throw new HttpError(404, 'Course not found.');
        if (rows[0].status !== move.from) {
          throw new HttpError(409, `${move.rule} This course is ${rows[0].status}.`);
        }

        // For publish/restore the DB trigger also refuses a course with no active
        // lessons; that message reaches the client through toHttpError (409).
        await db.query('UPDATE courses SET status = $2 WHERE id = $1', [req.params.id, move.to]);
        return fetchCourse(db, req.params.id, req.user);
      });
      res.json({ course });
    }),
  );
}

export default router;