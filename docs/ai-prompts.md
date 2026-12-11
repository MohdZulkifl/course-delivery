# AI Prompts

Prompts are listed in the order of the work. They are short summaries of my requests, not word-for-word copies. For each one I note what I got and what I changed or checked. Anything I only read in the source, and did not run, is marked as such.

## 1. Setup and database

### Project setup

**Prompt:** Set up React/Vite frontend, Express backend, PostgreSQL connection, migration runner, health route and docs stubs, in small stages, without exposing credentials.
**Got:** `frontend`, `backend`, `docs` folders, a Postgres pool, a health endpoint and local-run steps.
**Fixed/checked:** A shell PATH issue (Node not found) and a wrongly encoded frontend file; both corrected.

### Understanding the DB pools and schema

**Prompt:** Why separate app and admin pools plus a migration runner, and does `schema.sql` match what the routes expect?
**Got:** Explanation of each pool's role. Also found that the live DB can have older tables than `schema.sql`.
**Fixed/checked:** Matched route SQL against the schema (`users.name`, lesson soft-removal fields). Supabase errors for `search_tsv` / `removed_at` came from an old table shape: `CREATE TABLE IF NOT EXISTS` does not add columns to an existing table.

### Rebuild the database?

**Prompt:** After failed incremental schema fixes, is dropping and recreating the tables sensible? Safe Supabase steps?
**Got:** Dropping is destructive; existing databases should normally change via migrations.
**Fixed/checked:** No wipe or SQL was run while writing this. The `backend/migrations/` directory is missing, so a fresh migration run is **not verified**.

## 2. Authentication

### Auth routes vs schema

**Prompt:** Check auth route imports and mounting, align queries with the schema, explain a logout 404.
**Got:** Router must be mounted at `/api/auth`; queries must use real column names; a 404 means the path or method is not registered on the running server.
**Fixed/checked:** Route uses `users.name`; middleware checks the account is active. No production-DB tests claimed.

### JWT with Axios

**Prompt:** Store the JWT after login and send it as a Bearer token; keep the backend aligned.
**Got:** Axios interceptor sets `Authorization: Bearer ...`; `requireAuth` verifies the token and reloads the active user.
**Fixed/checked:** Logout only clears the browser token; a copied JWT stays valid until expiry.

### Learner-only signup

**Prompt:** Signup shows an instructor option, but public signup creates learners. Fix the UI.
**Got:** Backend `/register` always assigns learner; instructors are created via a separate authorized route.
**Fixed/checked:** Removed the role dropdown and role from the request payload; updated the helper text. Frontend-only change, not built or tested.

## 3. Courses, lessons, progress

### Course routes

**Prompt:** Implement create/edit/publish/archive/restore and server-side catalogue handling, backend only.
**Got:** Course router with lifecycle transitions; DB triggers reject illegal moves and publishing without active lessons.
**Fixed/checked:** Inspected router and triggers in the audit; no route tests run.

### Lesson management

**Prompt:** Add create, edit, reorder, remove and ordered display for lessons.
**Got:** Instructor-only routes using transactions, soft removal and ordered positions.
**Fixed/checked:** Confirmed soft-removed lessons keep progress rows. Source review only, no concurrency test.

### Progress and state transitions

**Prompt:** Does progress need its own route? Empty-course publish and illegal moves must be rejected.
**Got:** Progress comes from completing lessons; DB triggers advance enrollment state, so clients cannot set arbitrary statuses.
**Fixed/checked:** Found a mismatch: the API rejects progress on archived courses, but the UI still shows a complete button. Recorded as open.

### Course discovery

**Prompt:** Server-side search, category/status/instructor filters, sorting, role-based visibility, paginated total.
**Got:** Parameterized SQL, count query, full-text search plus title match; UI requests the API instead of filtering locally.
**Fixed/checked:** Confirmed count query and pagination controls in the code.

### Bulk enrollment and CSV export

**Prompt:** Bulk-enrol from pasted/uploaded emails with a per-address result, plus a CSV progress export.
**Got:** Handlers report new, already enrolled, unknown, non-learner and invalid addresses; single transaction; CSV download.
**Fixed/checked:** Code reviewed only; no live bulk run or CSV download.

### Dashboard

**Prompt:** Headline numbers, breakdowns by course and state, eight-week completions chart.
**Got:** One dashboard endpoint plus instructor and learner views.
**Fixed/checked:** UI requests only six courses, so the course breakdown is cut off beyond six. Recorded as a limit.

### Activity log and comments

**Prompt:** Append-only history with no edit/delete route.
**Got:** Comment routes plus DB triggers that write events and block update/delete/truncate.
**Fixed/checked:** Gaps found: edit events omit old/new values, UI does not load older pages, `schema.md` describes a different schema than the source.

### Inactivity alerts

**Prompt:** Alerts for in-progress learners idle over 14 days, nav badge, per-enrollment dismissal, reappearance after new progress then another quiet period.
**Got:** View derived from `last_progress_at`; dismissal stores the progress marker; frontend polls the badge count.
**Fixed/checked:** View excludes archived courses; UI loads at most 100 alerts with no paging. The dismiss/reappear scenario was inspected, **not run**.

## 4. Seed, frontend, deployment

### Seed data

**Prompt:** Review the seed script, save it as `backend/seed.js`, run it.
**Got:** Script creating accounts, courses, lessons, enrollments, activity, comments and inactivity cases.
**Fixed/checked:** Needs a compatible schema and a configured DB URL. A successful seed run is **not established**.

### Frontend pages

**Prompt:** Build dashboard, role-aware nav, catalogue, course detail, learning list, people and alerts pages.
**Got:** Shared API functions and pages for the main instructor and learner flows.
**Fixed/checked:** Compared API calls with mounted routes; found pagination gaps. No browser-level testing.

### API URL for Render

**Prompt:** Point the frontend at `https://course-delivery-ttgd.onrender.com`, keeping it environment-driven.
**Got:** Axios already used `VITE_API_URL`.
**Fixed/checked:** Made Axios prefer `VITE_API_URL` with the Render URL as fallback; updated `.env.example` and `.env.local`. Backend `CLIENT_ORIGIN` must allow the frontend origin. No build or request run.

### Start command and port

**Prompt:** Does the backend need `server.js`, and is the port hardcoded?
**Got:** Entry point is `src/index.js` with `process.env.PORT || 4000`; `app.js` only exports the app.
**Fixed/checked:** Existing `start` and `dev` scripts already correct; no change. Deploy failures need Render logs.

## 5. Review and git

### Rollback of a backend fix

**Prompt:** Explain whether a pasted backend fix can be rolled back, then revert it after I confirmed.
**Got:** Rollback scope explained first, action only after my go-ahead.
**Fixed/checked:** Treated as its own operation, not a history reset.

### Commit planning

**Prompt:** Split current changes into eight progressive commits with `git add` commands and messages; do not commit.
**Got:** Groups: database, auth, course/lesson routes, enrollment/progress, lookup/activity, dashboard/alerts, frontend.
**Fixed/checked:** First course/lesson message was too generic; revised. Nothing was committed by the AI.

### Audit of the ten goals

**Prompt:** Check every goal on backend and frontend, report only, no code changes.
**Got:** Goal-to-route/trigger/page mapping with partial gaps in dashboard, activity detail/paging, alerts paging/archive behaviour and signup role.
**Fixed/checked:** Read-only; afterwards only the signup dropdown was fixed. No tests, no Supabase connection.
