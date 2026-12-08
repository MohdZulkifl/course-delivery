# AI prompts

The prompts used so far, in order and grouped by goal. Continue recording what each prompt produced and any corrections. Include at least one bad output and the fix.

## Project setup

### Prompt 1 (assessment brief, verbatim)

> You are helping me set up the foundation for a take-home assessment: a "Course Delivery & Enrollment" web app (instructors build/publish courses, learners enrol and progress is tracked, dashboard, inactivity alerts, etc.). In this session ONLY do project setup, not features.
>
> Stack (fixed):
> - Frontend: React (JavaScript) + Vite, in /frontend
> - Backend: Node.js + Express, in /backend
> - Database: Supabase (PostgreSQL), accessed from the backend via the `pg` library (no ORM) with plain SQL migration files
> - Deployment target later: Vercel (frontend), Render (backend), Supabase (db)
>
> STEP 1 — Check the environment (do not install anything yet, just report):
> - Run `node -v`, `npm -v`, `git --version`.
> - Require Node >= 18 (prefer 20 LTS). If anything is missing or too old, stop and tell me exactly what to install for my OS, then wait.
> - Check that I'm inside a git repo; if not, run `git init`.
>
> STEP 2 — Scaffold the monorepo with exactly this structure:
>
>   /frontend      (React + Vite)
>   /backend       (Node + Express)
>   /docs          (5 stub files)
>   README.md, SUBMISSION.md, .gitignore, .nvmrc, package.json (root helper scripts)
>
> Root files:
> - .gitignore: node_modules, .env, .env.*, dist, build, *.log, .DS_Store, but KEEP .env.example files tracked (use `!.env.example`).
> - .nvmrc containing the major Node version I have (20 preferred).
> - Root package.json (private) with helper scripts: `install:all` (npm install in frontend and backend), `dev:backend`, `dev:frontend`, `migrate`. Optionally add `concurrently` as a root dev dependency and a `dev` script that runs both together.
> - SUBMISSION.md stub (repo URL, live URL, demo credentials per role, note that free tiers sleep when idle).
> - /docs stub files, each with headings for what it must answer:
>   - architecture.md (moving pieces, how they communicate, where each runs, request path for one user action end to end, what I decided not to build)
>   - schema.md (every table/columns/types, 1-to-many vs many-to-many, constraints in DB vs app, deliberate denormalisation, what breaks first at 100x data)
>   - plan.md (sessions, build order and why, estimate vs actual, what was cut)
>   - decisions.md (at least 5 decisions: chosen, rejected, why; at least one reversed)
>   - ai-prompts.md (prompts used, in order, grouped by goal, including at least one bad output and the fix). Put THIS prompt in as the first entry.
>
> /frontend:
> - Create with `npm create vite@latest frontend -- --template react`, run `npm install`, then add `react-router-dom`.
> - Add "engines": { "node": ">=18" } to package.json.
> - Create BOTH `frontend/.env.example` and a real `frontend/.env`, each containing `VITE_API_URL=http://localhost:4000`.
> - Replace the default Vite demo page with a minimal page that calls `${import.meta.env.VITE_API_URL}/api/health` and displays the API and database status.
>
> /backend:
> - `npm init -y`, set "type": "module", add "engines": { "node": ">=18" }.
> - Install dependencies: `express cors dotenv pg bcrypt jsonwebtoken`, dev dependency: `nodemon`.
> - Structure:
>   backend/src/index.js (starts server)
>   backend/src/app.js (express app, cors, json)
>   backend/src/db/pool.js (pg Pool using DATABASE_URL, ssl enabled for Supabase)
>   backend/src/db/migrate.js (runs .sql files from backend/migrations in order, tracks applied ones in a `schema_migrations` table)
>   backend/src/routes/health.js
>   backend/src/middleware/ (empty placeholder with .gitkeep)
>   backend/migrations/001_init.sql (comment-only placeholder; real schema comes later)
> - Scripts: `dev` (nodemon), `start`, `migrate`.
> - Create BOTH `backend/.env.example` and a real `backend/.env` with:
>     PORT=4000
>     DATABASE_URL=
>     JWT_SECRET=
>     CLIENT_ORIGIN=http://localhost:5173
>   In the real backend/.env, generate a long random JWT_SECRET for me (e.g. `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`) but leave DATABASE_URL empty. I will fill it in myself.
> - GET /api/health returns JSON { status: "ok", db: "connected" | "error" } by running `SELECT 1`.
> - CORS must only allow CLIENT_ORIGIN.
> - Fail fast with a clear error message if DATABASE_URL or JWT_SECRET is missing at startup.
>
> STEP 3 — Database connection:
> - Do NOT ask me to paste my database password into the chat. Tell me to open backend/.env and paste my Supabase Session pooler URI into DATABASE_URL, then wait for my confirmation.
> - Once I confirm, run `npm run migrate` in /backend and `npm run dev`, then curl http://localhost:4000/api/health and confirm db is "connected". If it fails, diagnose (SSL, wrong URI, special characters in the password needing URL-encoding, pooler vs direct connection, IPv6 issues) and fix.
> - Then start the frontend with `npm run dev` in /frontend and confirm the page shows API and database as connected.
>
> STEP 4 — Verify and commit incrementally (small, meaningful commits, NOT one big commit):
> 1. "chore: init repo, gitignore, nvmrc, docs stubs"
> 2. "feat(backend): express skeleton with health endpoint"
> 3. "feat(backend): supabase postgres connection and migration runner"
> 4. "feat(frontend): vite react skeleton with API health check"
> 5. "chore: root scripts for installing and running both apps"
> Before each commit, confirm no secrets are staged: run `git status` and `git ls-files | grep "\.env"`. Only the .env.example files should appear. Do not push; I'll add the GitHub remote.
>
> Rules:
> - Keep code simple and readable; add short comments explaining non-obvious choices.
> - Don't add features, auth, or schema beyond what's listed.
> - Commit package-lock.json files for reproducible installs.
> - At the end, print: how to install everything, how to run frontend and backend, what was installed, and any decisions I should record in docs/decisions.md.

### What you got

The workspace had an existing assessment README and documentation stubs but no Git repository. Git is initialized. Node.js 26.14.0 and npm 11.21.3 are installed in `C:\Program Files\nodejs`, although that directory was missing from PATH in the first terminal session.

### What you corrected

The first Vite command could not find `node` because PATH omitted the installed Node.js directory. After adding it to PATH, Vite scaffolded successfully. The first frontend build failed because PowerShell wrote source files as UTF-16; converting the generated text files to UTF-8 fixed the build. Record a later bad-output example and fix during feature work if one occurs.

## Database schema and connection roles

### Prompt 2 (verbatim)

```text
We are rebuilding the database schema for the "Course Delivery & Enrollment" assessment app. Stack: Node/Express in /backend using `pg`, Supabase PostgreSQL. Setup is done (backend/src/db/migrate.js, backend/.env with DATABASE_URL). In this session ONLY do the database layer: schema, connection roles, verification, docs. No API routes, no seed data.

STEP 1 - Reset and replace the schema file
- The project uses ONE schema file: backend/migrations/001_schema.sql (no init file, no 002/003). Overwrite it with EXACTLY the SQL between BEGIN SQL and END SQL below.
- If an older version was already applied, write backend/scripts/reset-db.js that drops ONLY the objects this schema creates (view, tables, functions, types, with CASCADE) and deletes the matching row(s) from schema_migrations. It must refuse to run without a `--yes` argument and refuse if NODE_ENV=production. It must NOT drop extensions or the app_backend role. Add npm script `db:reset`. Run it only if needed, then `npm run migrate`.
- Make sure the migration runner runs each file in ONE transaction (BEGIN/COMMIT, ROLLBACK on error). Fix the runner if not.
- If a statement fails, show me the error, make the smallest fix, and explain it. Never weaken a constraint to make it pass.

STEP 2 - Two database connections (least privilege)
The schema creates a role `app_backend` that has no UPDATE/DELETE/TRUNCATE on the activity log or dismissals.
- backend/.env and .env.example get a new variable APP_DATABASE_URL (leave it empty in .env).
- Migrations, reset, seed and verify use DATABASE_URL (owner). The running API (src/db/pool.js) uses APP_DATABASE_URL. If APP_DATABASE_URL is empty, fall back to DATABASE_URL and print a clear warning.
- Tell me to open the Supabase SQL Editor and run `alter role app_backend with password '<my own strong password>';` MYSELF, then build the URI (Session pooler; the username format is app_backend.<project-ref>) and put it in APP_DATABASE_URL. Do NOT ask me to paste any password into the chat. Wait for my confirmation, then verify the API health endpoint works over the app_backend connection.

STEP 3 - Verification script
Write backend/scripts/verify-schema.js (npm script `verify`). It connects with DATABASE_URL, runs every check inside a transaction (savepoints between checks), prints PASS/FAIL per check, and ALWAYS rolls back. Each illegal action must be rejected BY THE DATABASE:
 1. A learner as course instructor_id is rejected. A new course with status other than draft is rejected.
 2. Publishing with zero lessons is rejected with a readable message; after adding a lesson it works. Restoring (archived -> published) also needs at least one lesson.
 3. Illegal course moves rejected: draft->archived, archived->draft, published->draft. Legal: draft->published->archived->published.
 4. Caller cannot override created_at / published_at on update; updated_at changes on edit.
 5. Enrolling into a draft or archived course is rejected; enrolling an instructor as learner is rejected; enrolling the same learner twice is rejected; a learner cannot enrol someone else (enrolled_by must be the learner or an instructor); a new enrollment must start as not_started.
 6. Direct UPDATE of enrollments.status / started_at / completed_at / last_progress_at is rejected. With the internal flag set manually (select set_config('app.progress_internal','on',true)) skipping not_started->completed and going backwards are still rejected.
 7. Completing the first lesson moves the enrollment to in_progress; completing all lessons moves it to completed (test a one-lesson course too). Out-of-order completed_at values never move last_progress_at backwards.
 8. A lesson from a different course cannot be marked complete for an enrollment.
 9. Deleting the last lesson of a published course is rejected.
10. Lesson policy: a completed enrollment stays completed when a lesson is added; an in_progress learner who finished 2 of 3 lessons becomes completed when the 3rd lesson is deleted; deleting a lesson never moves a status backwards.
11. Reorder: swapping two lesson positions in one transaction works; leaving a duplicate position fails when constraints are made immediate (SET CONSTRAINTS ALL IMMEDIATE).
12. UPDATE, DELETE and TRUNCATE on course_events and alert_dismissals are rejected (as owner, via triggers).
13. As role app_backend (SET LOCAL ROLE app_backend): UPDATE/DELETE/TRUNCATE on course_events and alert_dismissals fail with a permission error, normal reads and writes on other tables work. If `anon` exists: SET LOCAL ROLE anon cannot read users or courses. If SET ROLE is not permitted, print a WARNING instead of failing.
14. Alert logic: in_progress enrollment with last_progress_at 15 days ago appears in active_inactivity_alerts; exactly 14 days ago does NOT; after inserting a dismissal it disappears; after another lesson is completed and last_progress_at is moved back 15 days it REAPPEARS. A dismissal with a wrong progress_marker, by a learner, or for a non-alert enrollment is rejected.
15. Comments: someone who is neither an instructor nor enrolled cannot comment.
16. Actor spoofing: after select set_config('app.user_id', '<learner A>', true), recording progress on learner B's enrollment is rejected, inserting an event with a different actor_id is rejected, and an enrollment with enrolled_by different from the actor is rejected.
17. Creating a course and editing its title writes 'created' and 'edited' events with the diff; lesson add/edit/remove/reorder, publish, archive, restore and enrol each write an event.
18. A user's role cannot be changed after creation.
19. Search: a tsvector query ("compliance") and a partial-word ILIKE ("compl") both find the right course.
20. Timestamp CHECKs reject archived_at < created_at and completed_at < started_at.
Run it, report results, and fix real SQL bugs in 001_schema.sql (then reset and re-migrate), explaining each.

STEP 4 - Docs and commits
- docs/schema.md: every table with columns/types; 1-to-many vs many-to-many (enrollments is the learner x course join and carries per-learner state; lesson_progress is enrollment x lesson); which rules live in the database vs the application; deliberate denormalisation (enrollments status/timestamps, courses published_at/archived_at); what breaks first at 100x (live enrollment_count sort, dashboard aggregates, course_events growth). Document these POLICIES: completed is terminal; adding a lesson later never un-completes anyone; deleting a lesson re-checks in_progress learners and can complete them; an in_progress learner whose only progress was a deleted lesson stays in_progress; positions may have gaps; the deferred unique on (course_id, position) reports duplicates at COMMIT, not at the statement; there is a tiny race between an instructor inserting a lesson and a learner finishing the last lesson (documented, not locked, to avoid deadlocks). Be honest that append-only is enforced by triggers AND revoked privileges for the runtime role, but a database owner/superuser could still drop the triggers.
- docs/decisions.md: add real entries for (1) progress in a DB trigger instead of backend transaction code, (2) composite foreign keys, (3) progress_marker for alert dismissal, (4) deferrable unique for reordering, (5) the app_backend least-privilege role. Leave a clearly marked TODO for the "decision I reversed" entry; I will fill it in honestly later.
- Append this prompt to docs/ai-prompts.md.
- Commits, small and separate:
  1. "feat(db): single schema migration with constraints, triggers, indexes and RLS"
  2. "feat(backend): runtime connection uses least-privilege app_backend role"
  3. "test(db): schema verification and reset scripts"
  4. "docs: schema documentation and decisions"
- Confirm no .env is staged. Do not push.

BEGIN SQL
-- =====================================================================
-- Course Delivery & Enrollment : complete schema (PostgreSQL / Supabase)
-- Principle: anything that must ALWAYS be true is enforced here, in the
-- database. The API only adds convenience and friendly errors.
-- The API sets, inside every write transaction:
--   select set_config('app.user_id', '<signed-in user uuid>', true);
-- so the database can refuse mismatched actors and log who did what.
-- =====================================================================

create extension if not exists citext schema public;
create extension if not exists pg_trgm schema public;

-- ---------- Enum types ----------
create type user_role         as enum ('instructor', 'learner');
create type course_status     as enum ('draft', 'published', 'archived');
create type progress_status   as enum ('not_started', 'in_progress', 'completed');
create type course_event_type as enum (
  'created', 'edited', 'published', 'archived', 'restored',
  'lesson_added', 'lesson_edited', 'lesson_removed', 'lessons_reordered',
  'learner_enrolled', 'comment'
);

-- ---------- Tables ----------

-- Goal 1: accounts and roles
create table users (
  id            uuid primary key default gen_random_uuid(),
  email         citext not null unique check (email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  password_hash text not null,
  full_name     text not null check (length(trim(full_name)) > 0),
  role          user_role not null,
  created_at    timestamptz not null default now()
);

create table categories (
  id   smallint generated always as identity primary key,
  name citext not null unique check (length(trim(name)) > 0)
);

-- Goals 2, 4, 6: courses
create table courses (
  id            uuid primary key default gen_random_uuid(),
  title         text not null check (length(trim(title)) between 1 and 200),
  description   text not null default '',
  category_id   smallint not null references categories(id) on delete restrict,
  instructor_id uuid not null references users(id) on delete restrict,
  status        course_status not null default 'draft',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  published_at  timestamptz,
  archived_at   timestamptz,
  search_vector tsvector generated always as
    (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))) stored,
  check ((status = 'archived') = (archived_at is not null)),
  check (status = 'draft' or published_at is not null),
  check (updated_at >= created_at),
  check (published_at is null or published_at >= created_at),
  check (archived_at  is null or archived_at  >= created_at)
);

-- Goal 3: lessons (each belongs to exactly one course, ordered by position)
create table lessons (
  id         uuid primary key default gen_random_uuid(),
  course_id  uuid not null references courses(id) on delete restrict,
  title      text not null check (length(trim(title)) > 0),
  content    text not null default '',
  position   integer not null check (position > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (updated_at >= created_at),
  unique (id, course_id),                                      -- target of composite FK
  unique (course_id, position) deferrable initially deferred   -- lets a reorder run in one transaction
);

-- Goals 4, 5: enrollment = learner x course, carries that learner's progress state
create table enrollments (
  id               uuid primary key default gen_random_uuid(),
  course_id        uuid not null references courses(id) on delete restrict,
  learner_id       uuid not null references users(id)   on delete restrict,
  enrolled_by      uuid not null references users(id)   on delete restrict,
  enrolled_at      timestamptz not null default now(),
  status           progress_status not null default 'not_started',
  started_at       timestamptz,
  completed_at     timestamptz,
  last_progress_at timestamptz,                                -- drives inactivity alerts
  unique (course_id, learner_id),
  unique (id, course_id),
  check (
    (status = 'not_started' and started_at is null     and completed_at is null     and last_progress_at is null) or
    (status = 'in_progress' and started_at is not null and completed_at is null     and last_progress_at is not null) or
    (status = 'completed'   and started_at is not null and completed_at is not null and last_progress_at is not null)
  ),
  check (completed_at    >= started_at),
  check (last_progress_at >= started_at)
);

-- Goal 4: which lessons each learner has finished (progress is tracked, not self-reported)
create table lesson_progress (
  enrollment_id uuid not null,
  lesson_id     uuid not null,
  course_id     uuid not null,
  completed_at  timestamptz not null default now(),
  primary key (enrollment_id, lesson_id),
  -- both FKs share course_id: a lesson of another course can never be completed
  foreign key (enrollment_id, course_id) references enrollments(id, course_id) on delete restrict,
  foreign key (lesson_id, course_id)     references lessons(id, course_id)     on delete cascade
);

-- Goal 9: append-only activity log + comments
create table course_events (
  id           bigint generated always as identity primary key,
  course_id    uuid not null references courses(id) on delete restrict,
  actor_id     uuid not null references users(id)   on delete restrict,
  event_type   course_event_type not null,
  details      jsonb not null default '{}'::jsonb,
  comment_body text,
  created_at   timestamptz not null default now(),
  check ((event_type = 'comment') = (comment_body is not null)),
  check (comment_body is null or length(trim(comment_body)) > 0)
);

-- Goal 10: dismissals only (alerts themselves are computed in a view, never stored)
create table alert_dismissals (
  id              bigint generated always as identity primary key,
  enrollment_id   uuid not null references enrollments(id) on delete restrict,
  dismissed_by    uuid not null references users(id)       on delete restrict,
  dismissed_at    timestamptz not null default now(),
  progress_marker timestamptz not null,   -- enrollments.last_progress_at at dismissal time
  unique (enrollment_id, progress_marker)
);

-- ---------- Indexes ----------
-- (course_id, position) and (course_id, learner_id) are already indexed by their UNIQUE constraints.
create index courses_status_created_idx on courses (status, created_at desc);
create index courses_category_idx       on courses (category_id);
create index courses_instructor_idx     on courses (instructor_id);
create index courses_created_idx        on courses (created_at);
create index courses_search_idx         on courses using gin (search_vector);          -- whole-word search
create index courses_title_trgm_idx     on courses using gin (title gin_trgm_ops);     -- partial-word search
create index courses_desc_trgm_idx      on courses using gin (description gin_trgm_ops);
create index enrollments_learner_idx    on enrollments (learner_id);
create index enrollments_alert_idx      on enrollments (last_progress_at) where status = 'in_progress';
create index enrollments_done_idx       on enrollments (completed_at)     where status = 'completed';
create index lesson_progress_lesson_idx on lesson_progress (lesson_id);
create index course_events_course_idx   on course_events (course_id, created_at desc);
create index alert_dismissals_enr_idx   on alert_dismissals (enrollment_id);

-- ---------- Helper ----------
-- Who is acting? Taken from app.user_id when the API set it, else the given fallback (seeds, psql).
create function current_actor(fallback uuid) returns uuid
language plpgsql stable as $$
declare v text := nullif(current_setting('app.user_id', true), '');
begin
  if v is null then return fallback; end if;
  return v::uuid;
end $$;

-- ---------- Triggers: users ----------
create function users_before_update() returns trigger
language plpgsql as $$
begin
  if new.role <> old.role then
    raise exception 'A user role cannot be changed after the account is created' using errcode = '23514';
  end if;
  new.created_at := old.created_at;
  return new;
end $$;

create trigger users_before_update
before update on users
for each row execute function users_before_update();

-- ---------- Triggers: courses ----------
create function courses_before_write() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from users where id = new.instructor_id and role = 'instructor') then
    raise exception 'A course owner must be a user with the instructor role' using errcode = '23514';
  end if;

  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'A new course must start as draft' using errcode = '23514';
    end if;
    new.published_at := null;
    new.archived_at  := null;
    return new;
  end if;

  -- UPDATE: timestamps are controlled here, never by the caller
  new.created_at   := old.created_at;
  new.published_at := old.published_at;
  new.archived_at  := old.archived_at;
  new.updated_at   := now();

  if new.status is distinct from old.status then
    if not ((old.status = 'draft'     and new.status = 'published') or
            (old.status = 'published' and new.status = 'archived')  or
            (old.status = 'archived'  and new.status = 'published')) then
      raise exception 'Illegal course status change: % -> %', old.status, new.status using errcode = '23514';
    end if;
    if new.status = 'published' then
      if not exists (select 1 from lessons where course_id = new.id) then
        raise exception 'Cannot publish a course with no lessons. Add at least one lesson first.' using errcode = '23514';
      end if;
      new.published_at := coalesce(old.published_at, now());
      new.archived_at  := null;           -- restore clears the archive marker
    elsif new.status = 'archived' then
      new.archived_at := now();
    end if;
  end if;
  return new;
end $$;

create trigger courses_before_write
before insert or update on courses
for each row execute function courses_before_write();

create function courses_log_events() returns trigger
language plpgsql as $$
declare
  actor   uuid  := current_actor(new.instructor_id);
  changed jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    insert into course_events (course_id, actor_id, event_type, details)
    values (new.id, actor, 'created', jsonb_build_object('title', new.title));
    return null;
  end if;

  if new.title is distinct from old.title then
    changed := changed || jsonb_build_object('title', jsonb_build_array(old.title, new.title)); end if;
  if new.description is distinct from old.description then
    changed := changed || jsonb_build_object('description', jsonb_build_array(old.description, new.description)); end if;
  if new.category_id is distinct from old.category_id then
    changed := changed || jsonb_build_object('category_id', jsonb_build_array(old.category_id, new.category_id)); end if;
  if new.instructor_id is distinct from old.instructor_id then
    changed := changed || jsonb_build_object('instructor_id', jsonb_build_array(old.instructor_id, new.instructor_id)); end if;

  if changed <> '{}'::jsonb then
    insert into course_events (course_id, actor_id, event_type, details)
    values (new.id, actor, 'edited', jsonb_build_object('changed', changed));
  end if;

  if new.status is distinct from old.status then
    insert into course_events (course_id, actor_id, event_type, details)
    values (new.id, actor,
            (case when new.status = 'archived' then 'archived'
                  when old.status = 'archived' then 'restored'
                  else 'published' end)::course_event_type,
            jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  return null;
end $$;

create trigger courses_log_events
after insert or update on courses
for each row execute function courses_log_events();

-- ---------- Triggers: lessons ----------
create function lessons_before_update() returns trigger
language plpgsql as $$
begin
  if new.course_id <> old.course_id then
    raise exception 'A lesson cannot be moved to another course' using errcode = '23514';
  end if;
  new.created_at := old.created_at;
  new.updated_at := now();
  return new;
end $$;

create trigger lessons_before_update
before update on lessons
for each row execute function lessons_before_update();

-- A published course must never end up with zero lessons.
create function lessons_before_delete() returns trigger
language plpgsql as $$
declare c_status course_status;
begin
  select status into c_status from courses where id = old.course_id for update;  -- lock: no publish/delete race
  if c_status = 'published'
     and not exists (select 1 from lessons where course_id = old.course_id and id <> old.id) then
    raise exception 'Cannot remove the last lesson of a published course. Archive the course instead.' using errcode = '23514';
  end if;
  return old;
end $$;

create trigger lessons_before_delete
before delete on lessons
for each row execute function lessons_before_delete();

-- Policy: when a lesson is removed, in-progress learners who have now finished every remaining
-- lesson become completed. Completed stays completed. Nobody moves backwards.
create function lessons_after_delete_recalc() returns trigger
language plpgsql as $$
begin
  perform set_config('app.progress_internal', 'on', true);
  update enrollments e
     set status = 'completed', completed_at = now()
   where e.course_id = old.course_id
     and e.status = 'in_progress'
     and (select count(*) from lessons where course_id = old.course_id) > 0
     and (select count(*) from lesson_progress lp join lessons l on l.id = lp.lesson_id
           where lp.enrollment_id = e.id)
         >= (select count(*) from lessons where course_id = old.course_id);
  perform set_config('app.progress_internal', '', true);
  return null;
end $$;

create trigger lessons_after_delete_recalc
after delete on lessons
for each row execute function lessons_after_delete_recalc();

create function lessons_log_change() returns trigger
language plpgsql as $$
declare
  cid     uuid;
  l_id    uuid;
  l_title text;
  ev      course_event_type;
begin
  if tg_op = 'DELETE' then
    cid := old.course_id; l_id := old.id; l_title := old.title; ev := 'lesson_removed';
  elsif tg_op = 'INSERT' then
    cid := new.course_id; l_id := new.id; l_title := new.title; ev := 'lesson_added';
  else
    cid := new.course_id; l_id := new.id; l_title := new.title; ev := 'lesson_edited';
  end if;
  insert into course_events (course_id, actor_id, event_type, details)
  values (cid, current_actor((select instructor_id from courses where id = cid)), ev,
          jsonb_build_object('lesson_id', l_id, 'title', l_title));
  return null;
end $$;

create trigger lessons_log_insert after insert on lessons
for each row execute function lessons_log_change();
create trigger lessons_log_delete after delete on lessons
for each row execute function lessons_log_change();
create trigger lessons_log_edit after update of title, content on lessons
for each row when (old.title is distinct from new.title or old.content is distinct from new.content)
execute function lessons_log_change();

-- One 'lessons_reordered' event per course per reorder statement.
create function lessons_log_reorder() returns trigger
language plpgsql as $$
begin
  insert into course_events (course_id, actor_id, event_type, details)
  select c.id, current_actor(c.instructor_id), 'lessons_reordered', '{}'::jsonb
  from courses c
  where c.id in (select n.course_id
                 from new_rows n join old_rows o on o.id = n.id
                 where n.position is distinct from o.position);
  return null;
end $$;

create trigger lessons_log_reorder after update on lessons
referencing old table as old_rows new table as new_rows
for each statement execute function lessons_log_reorder();

-- ---------- Triggers: enrollments ----------
create function enrollments_before_insert() returns trigger
language plpgsql as $$
declare actor text := nullif(current_setting('app.user_id', true), '');
begin
  if actor is not null and actor::uuid <> new.enrolled_by then
    raise exception 'enrolled_by must be the signed-in user' using errcode = '23514';
  end if;
  if new.status <> 'not_started' then
    raise exception 'A new enrollment must start as not_started' using errcode = '23514';
  end if;
  if not exists (select 1 from users where id = new.learner_id and role = 'learner') then
    raise exception 'Only users with the learner role can be enrolled' using errcode = '23514';
  end if;
  if not exists (select 1 from courses where id = new.course_id and status = 'published') then
    raise exception 'Learners can only be enrolled in a published course' using errcode = '23514';
  end if;
  if new.enrolled_by <> new.learner_id
     and not exists (select 1 from users where id = new.enrolled_by and role = 'instructor') then
    raise exception 'Only the learner or an instructor can create an enrollment' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger enrollments_before_insert
before insert on enrollments
for each row execute function enrollments_before_insert();

-- Progress fields may only be changed by the progress triggers (flag app.progress_internal),
-- never directly: progress is tracked automatically, not self-reported.
create function enrollments_before_update() returns trigger
language plpgsql as $$
begin
  if new.course_id <> old.course_id or new.learner_id <> old.learner_id
     or new.enrolled_by <> old.enrolled_by or new.enrolled_at <> old.enrolled_at then
    raise exception 'Enrollment identity fields cannot be changed' using errcode = '23514';
  end if;

  if (new.status is distinct from old.status
      or new.started_at is distinct from old.started_at
      or new.completed_at is distinct from old.completed_at
      or new.last_progress_at is distinct from old.last_progress_at)
     and coalesce(current_setting('app.progress_internal', true), '') <> 'on' then
    raise exception 'Progress is recorded only by completing lessons; it cannot be edited directly' using errcode = '23514';
  end if;

  if new.status is distinct from old.status then
    if not ((old.status = 'not_started' and new.status = 'in_progress') or
            (old.status = 'in_progress' and new.status = 'completed')) then
      raise exception 'Illegal progress change: % -> %', old.status, new.status using errcode = '23514';
    end if;
  end if;
  return new;
end $$;

create trigger enrollments_before_update
before update on enrollments
for each row execute function enrollments_before_update();

create function enrollments_log_event() returns trigger
language plpgsql as $$
begin
  insert into course_events (course_id, actor_id, event_type, details)
  values (new.course_id, current_actor(new.enrolled_by), 'learner_enrolled',
          jsonb_build_object('learner_id', new.learner_id, 'enrolled_by', new.enrolled_by));
  return null;
end $$;

create trigger enrollments_log_event after insert on enrollments
for each row execute function enrollments_log_event();

-- ---------- Triggers: lesson_progress ----------
create function lesson_progress_before_insert() returns trigger
language plpgsql as $$
declare actor text := nullif(current_setting('app.user_id', true), '');
begin
  if not exists (select 1 from courses where id = new.course_id and status = 'published') then
    raise exception 'Progress can only be recorded on a published course' using errcode = '23514';
  end if;
  if actor is not null and not exists (
       select 1 from enrollments where id = new.enrollment_id and learner_id = actor::uuid) then
    raise exception 'Only the enrolled learner can record progress on their own enrollment' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger lesson_progress_before_insert
before insert on lesson_progress
for each row execute function lesson_progress_before_insert();

-- Automatic progress: first lesson -> in_progress, every lesson -> completed.
-- last_progress_at never moves backwards, even if rows arrive out of order.
create function lesson_progress_after_insert() returns trigger
language plpgsql as $$
declare
  enr   enrollments%rowtype;
  total integer;
  done  integer;
  ts    timestamptz;
begin
  select * into enr from enrollments where id = new.enrollment_id for update;  -- serialises concurrent completions
  if enr.status = 'completed' then return null; end if;                        -- completed is terminal

  ts := greatest(coalesce(enr.last_progress_at, new.completed_at), new.completed_at);
  perform set_config('app.progress_internal', 'on', true);

  if enr.status = 'not_started' then
    update enrollments
       set status = 'in_progress', started_at = new.completed_at, last_progress_at = ts
     where id = enr.id;
  else
    update enrollments set last_progress_at = ts where id = enr.id;
  end if;

  select count(*) into total from lessons where course_id = new.course_id;
  select count(*) into done
    from lesson_progress lp join lessons l on l.id = lp.lesson_id
   where lp.enrollment_id = new.enrollment_id;
  if total > 0 and done >= total then
    update enrollments set status = 'completed', completed_at = ts where id = enr.id;
  end if;

  perform set_config('app.progress_internal', '', true);
  return null;
end $$;

create trigger lesson_progress_after_insert
after insert on lesson_progress
for each row execute function lesson_progress_after_insert();

-- ---------- Triggers: course_events (comments, actor check) ----------
create function course_events_before_insert() returns trigger
language plpgsql as $$
declare actor text := nullif(current_setting('app.user_id', true), '');
begin
  if actor is not null and actor::uuid <> new.actor_id then
    raise exception 'actor_id must be the signed-in user' using errcode = '23514';
  end if;
  if new.event_type = 'comment' and not (
       exists (select 1 from users where id = new.actor_id and role = 'instructor')
    or exists (select 1 from enrollments where course_id = new.course_id and learner_id = new.actor_id)
  ) then
    raise exception 'Only instructors and enrolled learners can comment on a course' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger course_events_before_insert
before insert on course_events
for each row execute function course_events_before_insert();

-- ---------- Triggers: alert_dismissals ----------
create function alert_dismissals_before_insert() returns trigger
language plpgsql as $$
declare
  marker timestamptz;
  actor  text := nullif(current_setting('app.user_id', true), '');
begin
  if actor is not null and actor::uuid <> new.dismissed_by then
    raise exception 'dismissed_by must be the signed-in user' using errcode = '23514';
  end if;
  if not exists (select 1 from users where id = new.dismissed_by and role = 'instructor') then
    raise exception 'Only an instructor can dismiss an alert' using errcode = '23514';
  end if;
  select last_progress_at into marker
    from active_inactivity_alerts where enrollment_id = new.enrollment_id;
  if not found then
    raise exception 'This enrollment is not currently an inactivity alert' using errcode = '23514';
  end if;
  if new.progress_marker is distinct from marker then
    raise exception 'progress_marker must equal the enrollment last_progress_at' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger alert_dismissals_before_insert
before insert on alert_dismissals
for each row execute function alert_dismissals_before_insert();

-- ---------- Immutability (goal 9): no UPDATE, DELETE or TRUNCATE ----------
create function forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only: % is not allowed', tg_table_name, tg_op using errcode = '55000';
end $$;

create trigger course_events_immutable_row before update or delete on course_events
for each row execute function forbid_mutation();
create trigger course_events_immutable_truncate before truncate on course_events
for each statement execute function forbid_mutation();
create trigger alert_dismissals_immutable_row before update or delete on alert_dismissals
for each row execute function forbid_mutation();
create trigger alert_dismissals_immutable_truncate before truncate on alert_dismissals
for each statement execute function forbid_mutation();

-- ---------- View: active inactivity alerts (goal 10) ----------
-- In progress, no progress for MORE than 14 days, and not dismissed at the current progress marker.
-- New progress changes last_progress_at, so an old dismissal stops matching and the alert can return.
create view active_inactivity_alerts with (security_invoker = true) as
select e.id as enrollment_id, e.course_id, e.learner_id, c.instructor_id,
       e.last_progress_at,
       now() - e.last_progress_at as inactive_for
from enrollments e
join courses c on c.id = e.course_id
where c.status = 'published'
  and e.status = 'in_progress'
  and e.last_progress_at < now() - interval '14 days'
  and not exists (
    select 1 from alert_dismissals d
    where d.enrollment_id = e.id and d.progress_marker = e.last_progress_at
  );

-- ---------- Runtime role: least privilege ----------
-- The API connects as app_backend. It can read/write normal tables but can only
-- SELECT and INSERT on the append-only tables. Set its password yourself in Supabase.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_backend') then
    create role app_backend login;
  end if;
  begin
    execute format('grant app_backend to %I', current_user);   -- lets the owner SET ROLE for tests
  exception when others then
    raise notice 'Could not grant app_backend to current_user: %', sqlerrm;
  end;
end $$;

alter role app_backend set search_path = public, extensions;

grant usage on schema public to app_backend;
grant select, insert, update, delete on users, categories, courses, lessons, enrollments, lesson_progress to app_backend;
grant select, insert on course_events, alert_dismissals to app_backend;
grant select on active_inactivity_alerts to app_backend;

-- Supabase's public API roles must see nothing.
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on all tables in schema public from %I', r);
      execute format('revoke all on all functions in schema public from %I', r);
    end if;
  end loop;
end $$;

-- ---------- Row Level Security ----------
-- RLS on everywhere. The only policy lets app_backend through; the public API roles get nothing.
-- The owner (migrations, seeds) bypasses RLS as usual.
do $$
declare t text;
begin
  foreach t in array array['users','categories','courses','lessons','enrollments',
                           'lesson_progress','course_events','alert_dismissals'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy backend_all on %I for all to app_backend using (true) with check (true)', t);
  end loop;
end $$;
END SQL
```

### What you got

The supplied schema was installed as backend/migrations/001_schema.sql. The verifier and guarded reset script were added. Verification is waiting because DATABASE_URL is currently absent from the local environment file.

### What you corrected

The migration ledger contained only the comment-only 001_init.sql, so no reset was needed before applying the new schema. Record SQL or verifier fixes here after the full suite can run.
