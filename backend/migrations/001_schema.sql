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
