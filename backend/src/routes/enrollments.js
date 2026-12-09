import { Router } from 'express';
import { pool, withActor } from '../db/pool.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { HttpError, UUID_RE, handle, parsePositiveInt, text } from '../utils/http.js';

/*
 * Enrollment: enrol (self or by an instructor), "my courses", the instructor's
 * per-course learner list, bulk enrol by email list, and CSV export.
 * Mounted at /api/enrollments.
 *
 * Who can do what (enforced here from the verified role, and again by the
 * enrollments_guard trigger as a backstop):
 *  - Learner: enrol themselves in a published course; read their own list.
 *  - Instructor: enrol any learner; see every learner of a course; bulk; export.
 *
 * Marking lessons complete (which drives progress) lives in progress.js.
 * Progress here is only ever read, never written.
 */

const router = Router();
router.use(requireAuth);

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/; // same rule as users_email_format
const MAX_BULK = 500;
const MAX_PAGE_SIZE = 100;
const DEFAULT_PAGE_SIZE = 25;
const STATUSES = ['not_started', 'in_progress', 'completed'];

// ------------------------------------------------------------- queries ----

// Progress columns for one enrollment: its status and how many of the course's
// ACTIVE lessons the learner has completed. Removed lessons never count.
const PROGRESS_COLUMNS = `
  e.id AS enrollment_id, e.course_id, e.learner_id, e.status,
  e.enrolled_at, e.started_at, e.completed_at, e.last_progress_at,
  lt.n AS lessons_total, lc.n AS lessons_completed`;

const PROGRESS_JOINS = `
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS n FROM lessons
    WHERE course_id = e.course_id AND removed_at IS NULL
  ) lt ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS n
    FROM lesson_progress lp
    JOIN lessons l ON l.id = lp.lesson_id AND l.course_id = lp.course_id
    WHERE lp.enrollment_id = e.id AND l.removed_at IS NULL
  ) lc ON true`;

// Same 14-day rule as the inactivity_alerts view, shown as a flag on the list.
const QUIET_COLUMN = `
  (e.status = 'in_progress' AND e.last_progress_at < now() - interval '14 days') AS is_quiet`;

async function fetchEnrollment(db, enrollmentId) {
  const { rows } = await db.query(
    `SELECT ${PROGRESS_COLUMNS} FROM enrollments e ${PROGRESS_JOINS} WHERE e.id = $1`,
    [enrollmentId],
  );
  return rows[0];
}

// A published course is the only thing anyone can be enrolled in. Locks the row
// shared so it cannot be archived between this check and the insert.
async function requirePublishedCourse(db, courseId, user) {
  const { rows } = await db.query('SELECT status FROM courses WHERE id = $1 FOR SHARE', [courseId]);
  const status = rows[0]?.status;
  // A learner must not learn that an unpublished course exists.
  if (!status || (user.role === 'learner' && status !== 'published')) {
    throw new HttpError(404, 'Course not found.');
  }
  if (status !== 'published') {
    throw new HttpError(409, 'Enrolment is only possible in a published course.');
  }
}

// Rows for one course's learners, shared by the list and the CSV export.
const COURSE_LEARNERS_SQL = `
  SELECT ${PROGRESS_COLUMNS}, ${QUIET_COLUMN},
         u.name AS learner_name, u.email::text AS learner_email
  FROM enrollments e
  JOIN users u ON u.id = e.learner_id
  ${PROGRESS_JOINS}`;

async function requireCourseExists(courseIdRaw) {
  const courseId = text(courseIdRaw).toLowerCase();
  if (!UUID_RE.test(courseId)) throw new HttpError(400, 'course_id is required.');
  const { rows } = await pool.query('SELECT id, title FROM courses WHERE id = $1', [courseId]);
  if (!rows[0]) throw new HttpError(404, 'Course not found.');
  return rows[0];
}

// -------------------------------------------------------------- routes ----

// GET /api/enrollments/mine  — a learner's one list of every course they are in,
// with progress. Archived courses stay listed: enrollment history is kept.
router.get(
  '/mine',
  requireRole('learner'),
  handle(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT ${PROGRESS_COLUMNS},
              c.title AS course_title, c.description AS course_description,
              c.status AS course_status, cat.name AS category_name
       FROM enrollments e
       JOIN courses c ON c.id = e.course_id
       JOIN categories cat ON cat.id = c.category_id
       ${PROGRESS_JOINS}
       WHERE e.learner_id = $1
       ORDER BY e.enrolled_at DESC, e.id`,
      [req.user.id],
    );
    res.json({ data: rows });
  }),
);

// POST /api/enrollments  — enrol. Body: { course_id } for a learner (self only),
// { course_id, learner_id } for an instructor.
router.post(
  '/',
  handle(async (req, res) => {
    const courseId = text(req.body?.course_id).toLowerCase();
    if (!UUID_RE.test(courseId)) throw new HttpError(400, 'course_id is required.');

    let learnerId;
    if (req.user.role === 'learner') {
      learnerId = req.user.id;
      const requested = req.body?.learner_id;
      if (requested !== undefined && text(requested).toLowerCase() !== learnerId) {
        throw new HttpError(403, 'Learners can only enrol themselves.');
      }
    } else {
      learnerId = text(req.body?.learner_id).toLowerCase();
      if (!UUID_RE.test(learnerId)) throw new HttpError(400, 'learner_id is required.');
    }

    const enrollment = await withActor(req.user.id, async (db) => {
      await requirePublishedCourse(db, courseId, req.user);

      if (req.user.role === 'instructor') {
        const learner = await db.query(
          `SELECT 1 FROM users WHERE id = $1 AND role = 'learner' AND is_active`,
          [learnerId],
        );
        if (!learner.rows[0]) throw new HttpError(404, 'Learner not found.');
      }

      try {
        const { rows } = await db.query(
          `INSERT INTO enrollments (course_id, learner_id, enrolled_by)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [courseId, learnerId, req.user.id],
        );
        return await fetchEnrollment(db, rows[0].id);
      } catch (err) {
        // enrollments_course_learner_uk: one enrollment per learner per course.
        if (err.code === '23505') {
          throw new HttpError(409, 'This learner is already enrolled in this course.');
        }
        throw err;
      }
    });

    res.status(201).json({ enrollment });
  }),
);

// GET /api/enrollments?course_id=...  — instructor: every learner of a course with
// progress and a quiet flag. Optional ?status= and ?page= / ?page_size=.
router.get(
  '/',
  requireRole('instructor'),
  handle(async (req, res) => {
    const course = await requireCourseExists(req.query.course_id);

    const status = text(req.query.status);
    if (status && !STATUSES.includes(status)) {
      throw new HttpError(400, `status must be one of: ${STATUSES.join(', ')}.`);
    }
    const page = parsePositiveInt(req.query.page, 1);
    const pageSize = parsePositiveInt(req.query.page_size, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
    if (page === null || pageSize === null) {
      throw new HttpError(400, 'page and page_size must be positive integers.');
    }

    const filterParams = status ? [course.id, status] : [course.id];
    const statusSql = status ? 'AND e.status = $2' : '';
    const [count, list] = await Promise.all([
      pool.query(
        `SELECT count(*)::int AS total FROM enrollments e WHERE e.course_id = $1 ${statusSql}`,
        filterParams,
      ),
      pool.query(
        `${COURSE_LEARNERS_SQL}
         WHERE e.course_id = $1 ${statusSql}
         ORDER BY u.name, e.id
         LIMIT $${filterParams.length + 1} OFFSET $${filterParams.length + 2}`,
        [...filterParams, pageSize, (page - 1) * pageSize],
      ),
    ]);

    const total = count.rows[0].total;
    res.json({
      data: list.rows,
      pagination: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
    });
  }),
);

/*
 * Pasted text or an array -> a de-duplicated, lower-cased list of addresses.
 * Splits on whitespace, commas and semicolons, so a column pasted from a
 * spreadsheet, a comma list and an uploaded .csv/.txt (read by the browser and
 * sent as text) all work the same way.
 */
function parseEmailList(raw) {
  const joined = Array.isArray(raw) ? raw.map(text).join('\n') : text(raw);
  const seen = new Set();
  const emails = [];
  for (const piece of joined.split(/[\s,;]+/)) {
    const email = piece.trim().toLowerCase();
    if (email && !seen.has(email)) {
      seen.add(email);
      emails.push(email);
    }
  }
  return emails;
}

/*
 * POST /api/enrollments/bulk  — instructor. Body: { course_id, emails }.
 * One result per address, with exactly one of:
 *   enrolled          newly enrolled now
 *   already_enrolled  a learner who was already in the course
 *   unknown           no account with that address
 *   not_a_learner     an account exists but it is an instructor or is disabled
 *   invalid_email     not an email address
 * The batch is one transaction. The insert uses ON CONFLICT DO NOTHING, so two
 * overlapping requests cannot enrol anyone twice or fail half way.
 */
router.post(
  '/bulk',
  requireRole('instructor'),
  handle(async (req, res) => {
    const courseId = text(req.body?.course_id).toLowerCase();
    if (!UUID_RE.test(courseId)) throw new HttpError(400, 'course_id is required.');

    const emails = parseEmailList(req.body?.emails);
    if (emails.length === 0) throw new HttpError(400, 'Provide at least one email address.');
    if (emails.length > MAX_BULK) {
      throw new HttpError(400, `At most ${MAX_BULK} addresses at a time. You sent ${emails.length}.`);
    }

    const results = await withActor(req.user.id, async (db) => {
      await requirePublishedCourse(db, courseId, req.user);

      const wellFormed = emails.filter((email) => EMAIL_RE.test(email));
      const { rows: accounts } = await db.query(
        `SELECT id, email::text AS email, name, role, is_active
         FROM users WHERE email = ANY($1::citext[])`,
        [wellFormed],
      );
      const byEmail = new Map(accounts.map((a) => [a.email.toLowerCase(), a]));

      const learnerIds = accounts.filter((a) => a.role === 'learner' && a.is_active).map((a) => a.id);
      const { rows: inserted } = await db.query(
        `INSERT INTO enrollments (course_id, learner_id, enrolled_by)
         SELECT $1, learner_id, $3 FROM unnest($2::uuid[]) AS learner_id
         ON CONFLICT (course_id, learner_id) DO NOTHING
         RETURNING learner_id`,
        [courseId, learnerIds, req.user.id],
      );
      const newlyEnrolled = new Set(inserted.map((r) => r.learner_id));

      return emails.map((email) => {
        if (!EMAIL_RE.test(email)) return { email, status: 'invalid_email' };
        const account = byEmail.get(email);
        if (!account) return { email, status: 'unknown' };
        if (account.role !== 'learner' || !account.is_active) {
          return { email, status: 'not_a_learner' };
        }
        return {
          email,
          name: account.name,
          status: newlyEnrolled.has(account.id) ? 'enrolled' : 'already_enrolled',
        };
      });
    });

    const summary = { total: results.length, enrolled: 0, already_enrolled: 0, unknown: 0, not_a_learner: 0, invalid_email: 0 };
    for (const { status } of results) summary[status] += 1;

    res.json({ course_id: courseId, summary, results });
  }),
);

// ---------------------------------------------------------------- CSV ----

// One CSV cell. Values that start with = + - @ are prefixed with ' so a
// spreadsheet shows them as text instead of running them as a formula.
function csvCell(value) {
  if (value === null || value === undefined) return '';
  let cell = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(cell)) cell = `'${cell}`;
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
}

const CSV_COLUMNS = [
  ['Name', (r) => r.learner_name],
  ['Email', (r) => r.learner_email],
  ['Status', (r) => r.status],
  ['Lessons completed', (r) => r.lessons_completed],
  ['Lessons total', (r) => r.lessons_total],
  [
    'Progress %',
    (r) => (r.lessons_total ? Math.round((100 * r.lessons_completed) / r.lessons_total) : 0),
  ],
  ['Enrolled at', (r) => r.enrolled_at],
  ['Started at', (r) => r.started_at],
  ['Completed at', (r) => r.completed_at],
  ['Last progress at', (r) => r.last_progress_at],
];

// GET /api/enrollments/export?course_id=...  — instructor: every learner of the
// course and their progress as a CSV download.
router.get(
  '/export',
  requireRole('instructor'),
  handle(async (req, res) => {
    const course = await requireCourseExists(req.query.course_id);

    const { rows } = await pool.query(
      `${COURSE_LEARNERS_SQL} WHERE e.course_id = $1 ORDER BY u.name, e.id`,
      [course.id],
    );

    const lines = [
      CSV_COLUMNS.map(([header]) => header).join(','),
      ...rows.map((row) => CSV_COLUMNS.map(([, get]) => csvCell(get(row))).join(',')),
    ];
    const slug = course.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${slug || 'course'}-progress.csv"`,
    });
    // BOM so Excel reads names with accents correctly. CRLF line ends per the CSV spec.
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
  }),
);

export default router;