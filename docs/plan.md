# Plan

I worked through the assignment in dependency order: database and authentication first, then the course and learner workflows, then reporting features, and the frontend and deployment last. This is a retrospective plan reconstructed from the work itself. I did not keep session-by-session time estimates, so I have not invented exact hours.

## How did you break the work into sessions?

I divided the work into six sessions, each building on the data and permissions established by the one before it.

### Session 1 — Database foundation and authentication

I set up the PostgreSQL schema, the connection pool and the backend entry point, then built the identity layer that every later check depends on:

- Registration, login, logout and the "who am I" flow
- JWT verification in `requireAuth`, which reloads the active user from PostgreSQL
- The role policy: public signup creates learners only, and instructor creation is a separate protected flow

I also decided on raw SQL with `pg` instead of an ORM here (see decisions.md), so every table and query was something I wrote and could explain.

### Session 2 — Course and lesson APIs

I added the instructor workflows:

- Create and edit courses; publish, archive and restore them
- Add, edit, reorder and remove lessons, with removal preserving history
- Lifecycle and ordering rules enforced by database constraints and triggers, not only by route code

This session decided the data model that later sessions rely on: soft-removed lessons, a deferred unique constraint on lesson position, and a trigger that rejects publishing a course with no active lessons.

### Session 3 — Enrollment and learner progress

I built enrollment and progress around the course and lesson schema:

- Learner self-enrollment and instructor enrollment
- The learner's list of enrolled courses with progress
- Lesson completion that advances progress for that learner on that course

Progress state moves through database triggers instead of accepting a status from the client, so illegal moves cannot be requested at all.

### Session 4 — Finding courses and instructor tools

With courses and enrollments in place, I added what queries them:

- Server-side search, category/status/instructor filters, sorting and pagination with a total count
- Bulk enrollment from pasted or uploaded emails, with a per-address result, and a CSV progress export
- Lookup, dashboard, activity-log and inactivity-alert routes

### Session 5 — Frontend application workflows

I connected the React app to the API using the configured API base URL, then built role-aware navigation and the pages for course discovery, course details, learner progress, people and alerts. The frontend is split into pages, shared components and API helpers.

### Session 6 — Deployment and documentation

- Checked the backend start command and port handling for hosting
- Configured the frontend API URL through environment variables
- Wrote the architecture, decisions and AI-prompt documentation
- Audited the ten goals against the code to list what was still incomplete

---

## What order did you build in, and why that order?

**Schema → Auth and roles → Courses → Lessons → Enrollment and progress → Course search → Bulk enrollment and CSV export → Dashboard, activity and alerts → Frontend workflows → Deployment and documentation**

I chose this order because each stage depends on the one before it:

- Courses need instructors and a role system, so auth comes first.
- Lessons belong to courses, so they come after courses.
- Enrollment and progress need both courses and lessons.
- Search, bulk enrollment, the dashboard, activity and alerts all query enrollment and progress records, so they are built once that data exists.
- Stretch features were not started, so they could never cost time from a required goal.

The frontend was built after the backend workflows had taken shape, rather than building every screen on mock data first. That let me wire the pages to the real API contract. The cost is that some UI coverage is still behind the backend.

---

## What did you estimate versus what did it actually take?

I did not write down hour estimates or track time per session, so I cannot give an honest numerical comparison. What I can say is where the effort went beyond what I expected:

- **Authentication and the schema took more iteration than planned.** The routes, role behaviour and the existing database shape all had to agree. A concrete example: Supabase reported missing `search_tsv` and `removed_at` columns because the live tables were older than `schema.sql`, and `CREATE TABLE IF NOT EXISTS` does not add columns to an existing table.
- **The course and lesson lifecycle took extra care.** Ordering, soft removal and progress history all interact, which is why those rules ended up in the database.
- **The frontend needed more work than the API did.** One set of routes had to support several role-specific workflows.
- **The final audit showed an endpoint is not a finished feature.** Having a route did not mean the matching user flow was complete in the UI.

---

## What did you cut or leave incomplete?

- No optional stretch features; the priority stayed on the ten required goals.
- Some frontend coverage is incomplete: the dashboard shows only six courses in its breakdown, the activity screen does not load older pages, and alerts load at most 100 rows.
- The archived-course mismatch: the UI can still show a complete button although the progress endpoint rejects it.
- No comprehensive automated test suite for every goal, concurrency case and role boundary. Code review and manual checking do not replace that.
- No dedicated least-privilege runtime database role; the grants in the schema are comments only.
- `backend/migrations/` is missing, so a fresh migration run has not been verified.
- Deployment is configured but not verified end to end (live frontend URL, CORS origin, hosted database).
- No measured development hours, so estimates stay qualitative.

---

## Final prioritization

If I continued, my priority order would be:

=> Add automated backend tests for lifecycle rules, access control and concurrent writes

This keeps the remaining effort on finishing and verifying required behaviour before anything optional.
