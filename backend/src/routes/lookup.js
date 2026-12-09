import { Router } from 'express';
import { pool } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError, UUID_RE, handle, parsePositiveInt, text } from '../utils/http.js';

/*
 * Small lists the UI needs for dropdowns and pickers. Mounted at /api, so:
 *
 *   GET  /api/categories          any signed-in user (course form, catalogue filter)
 *   POST /api/categories          instructor: add a category
 *   GET  /api/users?role=instructor   any signed-in user (catalogue "instructor" filter)
 *   GET  /api/users?role=learner      instructor only (enrol picker)
 *
 * IMPORTANT: this router is mounted at the shared prefix /api, so it must NOT
 * call router.use(requireAuth). That would also run on /api/auth/login and
 * lock everyone out. Auth is attached to each route instead.
 *
 * Privacy (goal 1):
 *  - A learner may list instructors (id + name only: they need it to filter the
 *    catalogue), but is refused the learner list: 403.
 *  - Emails are only ever returned to instructors.
 *  - There is no "list all users". `role` is required, so the endpoint cannot be
 *    used to dump accounts.
 *
 * Learner picker: ?q= matches name or email, ?exclude_course_id= leaves out
 * learners who are already enrolled in that course, and only active accounts are listed.
 */

const router = Router();

const MAX_CATEGORY_NAME = 60;
const MAX_SEARCH = 100;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
const ROLES = ['instructor', 'learner'];

// Escapes LIKE wildcards so a search for "100%" does not match everything.
const escapeLike = (value) => value.replace(/[\\%_]/g, '\\$&');

// ---------------------------------------------------------- categories ----

router.get(
  '/categories',
  requireAuth,
  handle(async (_req, res) => {
    const { rows } = await pool.query('SELECT id, name::text AS name FROM categories ORDER BY name, id');
    res.json({ data: rows });
  }),
);

router.post(
  '/categories',
  requireAuth,
  requireRole('instructor'),
  handle(async (req, res) => {
    const name = text(req.body?.name).trim().replace(/\s+/g, ' ');
    if (name.length < 1 || name.length > MAX_CATEGORY_NAME) {
      throw new HttpError(400, `Category name is required and must be at most ${MAX_CATEGORY_NAME} characters.`);
    }

    try {
      const { rows } = await pool.query(
        'INSERT INTO categories (name) VALUES ($1) RETURNING id, name::text AS name',
        [name],
      );
      res.status(201).json({ category: rows[0] });
    } catch (err) {
      // categories.name is citext UNIQUE, so "Safety" and "safety" collide.
      if (err.code === '23505') throw new HttpError(409, 'A category with this name already exists.');
      throw err;
    }
  }),
);

// --------------------------------------------------------------- users ----

router.get(
  '/users',
  requireAuth,
  handle(async (req, res) => {
    const role = text(req.query.role);
    if (!ROLES.includes(role)) throw new HttpError(400, `role must be one of: ${ROLES.join(', ')}.`);

    const viewerIsInstructor = req.user.role === 'instructor';
    if (role === 'learner' && !viewerIsInstructor) {
      throw new HttpError(403, 'You do not have permission to list learners.');
    }

    const page = parsePositiveInt(req.query.page, 1, 1_000_000);
    const pageSize = parsePositiveInt(req.query.page_size, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    if (page === null || pageSize === null) {
      throw new HttpError(400, 'page and page_size must be positive integers.');
    }

    const params = [role];
    const add = (value) => {
      params.push(value);
      return `$${params.length}`;
    };

    const where = ['u.role = $1'];
    // Instructors stay listed even if deactivated: their old courses can still be filtered by them.
    if (role === 'learner') where.push('u.is_active');

    const q = text(req.query.q).trim().slice(0, MAX_SEARCH);
    if (q) {
      const like = add(`%${escapeLike(q)}%`);
      where.push(`(u.name ILIKE ${like} ESCAPE '\\' OR u.email::text ILIKE ${like} ESCAPE '\\')`);
    }

    const excludeCourse = text(req.query.exclude_course_id).toLowerCase();
    if (excludeCourse) {
      if (role !== 'learner') throw new HttpError(400, 'exclude_course_id only applies to role=learner.');
      if (!UUID_RE.test(excludeCourse)) throw new HttpError(400, 'exclude_course_id must be a valid id.');
      const courseParam = add(excludeCourse);
      where.push(
        `NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.course_id = ${courseParam} AND e.learner_id = u.id)`,
      );
    }

    const whereSql = `WHERE ${where.join(' AND ')}`;
    const columns = viewerIsInstructor ? 'u.id, u.name, u.email::text AS email' : 'u.id, u.name';

    const countParams = [...params];
    const limitParam = add(pageSize);
    const offsetParam = add((page - 1) * pageSize);

    const [count, list] = await Promise.all([
      pool.query(`SELECT count(*)::int AS total FROM users u ${whereSql}`, countParams),
      pool.query(
        `SELECT ${columns} FROM users u ${whereSql}
         ORDER BY lower(u.name), u.id
         LIMIT ${limitParam} OFFSET ${offsetParam}`,
        params,
      ),
    ]);

    const total = count.rows[0].total;
    res.json({
      data: list.rows,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  }),
);

export default router;