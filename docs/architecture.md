# Architecture

## What are the moving pieces, and how do they talk to each other?

Three main parts: a React client, an Express server, and a PostgreSQL database. The client never
talks to the database; everything goes through the server's REST API.

- **Client:** React with Vite and React Router. Pages never call `axios` directly. They call shared
  functions in `frontend/src/api/`, and those all use one Axios instance. That instance reads
  `VITE_API_URL` (falling back to the configured Render API URL) and attaches the JWT stored in
  `localStorage` as an `Authorization: Bearer ...` header on every request. `AuthContext` keeps the
  signed-in user's public profile available to the UI so navigation and pages can adapt to the role.
  The learner and instructor workflows are separate views, but the client is treated as untrusted:
  hiding a button is a convenience, and the server is what actually enforces access.
  The instructor navigation polls the alert count periodically so the badge stays roughly current
  without needing a WebSocket.

- **Server:** Node.js with Express, using ES modules. Each resource has its own router.
  `src/index.js` only starts the listener on `process.env.PORT` (4000 locally). `src/app.js`
  configures JSON parsing and CORS and mounts the health, auth, course, lesson, enrollment,
  progress, lookup, dashboard, activity and alert routers. That split keeps the configured app
  separate from the code that listens, so the app can be inspected or tested without opening a port.
  - `requireAuth` verifies the JWT and reloads the user from PostgreSQL, rejecting inactive accounts.
    Reloading means a deactivated account stops working even though its old token is still valid.
  - `requireRole(...)` and route-level checks protect restricted operations.

- **Database:** PostgreSQL, intended to run on Supabase, accessed through `pg` with no ORM.
  - `src/db/pool.js` provides the connection pool and a `withActor()` transaction helper.
  - `withActor()` sets a transaction-local `app.actor_id`. Database triggers read it when writing
    course activity, so the activity log records who made a change even though the trigger, not the
    route, writes the row. Because the setting is transaction-local, it cannot leak to another request
    that reuses the same pooled connection.
  - `src/db/schema.sql` defines tables, constraints, indexes, triggers and the inactivity-alert view.

Why the database does so much: course and progress state moves, "publish needs at least one lesson",
progress ownership and the append-only activity log are all enforced by triggers and constraints, not
only by route code. A future route, script or manual query that forgets a check still cannot break the
rules.

## Where does each piece run?

- **Client:** Built with Vite and intended for a static frontend host. The API origin comes from
  `VITE_API_URL`, so the same build logic works locally and when deployed.
- **Server:** Intended for Render or another Node web-service host. It listens on the host-provided
  `PORT`. `CLIENT_ORIGIN` controls which browser origin CORS accepts, so it must match the deployed
  frontend URL exactly.
- **Database:** Intended for Supabase PostgreSQL. The server reads its connection string from
  `APP_DATABASE_URL` or `DATABASE_URL`, kept in environment variables and never in the repository.

The backend URL configured for the frontend is `https://course-delivery-ttgd.onrender.com`. A live
frontend deployment and its matching `CLIENT_ORIGIN` have **not** been verified in this repository
review. These are deployment settings, not a claim that the hosted app works end to end.

## What is the request path for one representative user action, end to end?

Example: a learner completes a lesson. This path touches authentication, role checks, ownership checks,
a transaction, and several database triggers, so it shows most of the design.

1. **Open the course.** The learner opens an enrolled course. The course endpoint returns the active
   (not soft-removed) lessons in position order, plus completion state for that learner's enrollment.
2. **Click Mark complete.** The shared API client sends
   `POST /api/enrollments/:enrollmentId/lessons/:lessonId/complete` with the Bearer token.
3. **Authenticate.** `requireAuth` verifies the JWT, looks up the user in PostgreSQL, confirms the
   account is active and attaches it to `req.user`.
4. **Authorize the role.** `requireRole('learner')` stops an instructor from using the learner
   progress endpoint.
5. **Open a transaction.** The route calls `withActor()`, which starts a transaction and sets
   `app.actor_id` for the triggers.
6. **Scope the lookup to the caller.** The enrollment is fetched using both its ID **and** the
   authenticated learner's ID. If someone else's enrollment ID is sent, the query finds nothing and the
   response is "not found", so the API does not reveal that the enrollment exists. The route also
   checks the course (archived courses reject progress) and that the lesson is active.
7. **Record the progress.** The route inserts a `lesson_progress` row. A uniqueness constraint plus
   `ON CONFLICT` makes a repeated completion request a harmless no-op, so double-clicks and retries
   are safe.
8. **Triggers do the state work.** Database triggers validate that the learner owns the enrollment,
   move progress from Not Started to In Progress, update the last-progress timestamp, and mark the
   enrollment Completed once every active lesson is done. The client never sends a status, so it cannot
   request an illegal move. The last-progress timestamp is also what the inactivity alert view uses.
9. **Commit and respond.** The transaction commits and the route returns the updated progress. The
   frontend refreshes the course details and shows the new completion state.

The same server-side shape is used for catalogue search and pagination: query parameters become
validated, parameterized SQL filters (category, status, instructor, full-text search over title and
description), a count query calculates the total matches, and the browser receives only the requested
page. The server decides which statuses the caller may see based on the verified role, never on a
client-supplied value.

## Where does the server double-check what the client already checks?

Every rule the UI shows is enforced again on the server:

- **Authentication and role:** JWT verification and the active-account check run in `requireAuth`.
  Protected endpoints add `requireRole` or compare the authenticated user with the requested
  enrollment, so a learner cannot read another learner's progress by changing an ID in the URL.
- **Visibility:** Catalogue visibility (published only for learners, everything for instructors) is
  decided by the verified role in the SQL.
- **Backstops in the database:** state transitions, publishing only with active lessons, enrollment
  identity, lesson/course relationships, progress ownership and the append-only activity log.
- **Learner-only signup:** The signup screen has no role field, and the server's `/register` route
  always creates a learner whatever the request body says. Instructor accounts can only be created by
  an already authenticated instructor.

Current limitation: any authenticated instructor can manage **any** course. Course ownership is not
used as an authorization boundary. Learners can only read their own enrollment and progress through
learner-facing APIs.

## What did you decide not to build, and why?

- **No refresh-token flow.** The app uses a single eight-hour JWT in `localStorage`. A database-backed
  refresh/session system was outside the current scope. Consequence: logout clears the browser token
  but cannot revoke a copied token before it expires.
- **No WebSocket updates.** The alert badge polls periodically and the dashboard loads when opened.
  This is simpler to reason about, and the brief does not ask for live updates.
- **No quizzes, certificates or other stretch features.** The brief marks them optional, so the time
  went into the ten required goals: courses, progress, enrollment, reporting, activity and alerts.
- **No public instructor signup.** Public registration creates learners only. This keeps privilege
  escalation off the open internet.
- **No server-side CSV upload parser.** The browser reads the selected text/CSV file and sends its text
  to the same bulk-enrollment endpoint used for pasted addresses, so there is one code path to
  validate and test instead of two.
- **No ORM.** Raw SQL through `pg` keeps the triggers, views and constraints visible and avoids
  fighting a framework over database-level logic.

## What's still a known gap?

- **Activity detail.** Entries do not include all old/new values for course descriptions and lesson
  edits. The trigger blocks ordinary update/delete on the log, but the application database role and
  its privileges must be configured carefully on the deployed connection.

- **Deployment verification.** The live frontend URL, deployed CORS origin, database migration and
  end-to-end hosted behaviour still need to be checked. No production database test is claimed here.
