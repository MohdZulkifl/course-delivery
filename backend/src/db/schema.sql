-- Course Delivery & Enrollment
-- Updated PostgreSQL schema
-- PostgreSQL 13+ recommended.
--
-- IMPORTANT APPLICATION CONTRACT
-- Before each authenticated write transaction, the backend must execute:
--   SET LOCAL app.actor_id = '<authenticated-user-uuid>';
-- This supplies the actor for audit triggers. It is transaction-scoped.
-- The application must still enforce authorization using its authenticated
-- principal. A custom GUC is context, not cryptographic identity verification.
--
-- Lesson removal is implemented as soft removal (removed_at) so historical
-- lesson_progress rows remain available. Removed lessons are excluded from
-- ordering and completion requirements.

BEGIN;

CREATE EXTENSION IF NOT EXISTS citext;

-- gen_random_uuid() is built into PostgreSQL 13+.
-- On older PostgreSQL versions, install pgcrypto.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'user_role') THEN
    CREATE TYPE user_role AS ENUM ('instructor', 'learner');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'course_status') THEN
    CREATE TYPE course_status AS ENUM ('draft', 'published', 'archived');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'progress_status') THEN
    CREATE TYPE progress_status AS ENUM ('not_started', 'in_progress', 'completed');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'activity_type') THEN
    CREATE TYPE activity_type AS ENUM (
      'course_created', 'course_edited', 'course_published', 'course_archived',
      'course_restored', 'lesson_added', 'lesson_edited', 'lesson_reordered',
      'lesson_removed', 'learner_enrolled', 'comment'
    );
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name          text NOT NULL CHECK (length(btrim(name)) > 0),
  role          user_role NOT NULL,
  is_active     boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_format
    CHECK (email::text ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  CONSTRAINT users_id_role_uk UNIQUE (id, role)
);

CREATE TABLE IF NOT EXISTS categories (
  id   smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name citext NOT NULL UNIQUE CHECK (length(btrim(name::text)) > 0)
);

CREATE TABLE IF NOT EXISTS courses (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title           text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 200),
  description     text NOT NULL DEFAULT '',
  category_id     smallint NOT NULL REFERENCES categories(id) ON DELETE RESTRICT,
  instructor_id   uuid NOT NULL,
  instructor_role user_role NOT NULL DEFAULT 'instructor'
                  CHECK (instructor_role = 'instructor'),
  status          course_status NOT NULL DEFAULT 'draft',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  published_at    timestamptz,
  archived_at     timestamptz,
  search_tsv      tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english'::regconfig, coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english'::regconfig, coalesce(description, '')), 'B')
  ) STORED,
  FOREIGN KEY (instructor_id, instructor_role)
    REFERENCES users (id, role) ON DELETE RESTRICT,
  CONSTRAINT courses_status_timestamps CHECK (
       (status = 'draft'     AND published_at IS NULL AND archived_at IS NULL)
    OR (status = 'published' AND published_at IS NOT NULL AND archived_at IS NULL)
    OR (status = 'archived'  AND published_at IS NOT NULL AND archived_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS lessons (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id  uuid NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  title      text NOT NULL CHECK (length(btrim(title)) > 0),
  content    text NOT NULL DEFAULT '',
  -- NULL position means logically removed. Active lessons require a position.
  position   integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CONSTRAINT lessons_position_valid CHECK (
    (removed_at IS NULL AND position IS NOT NULL AND position > 0)
    OR
    (removed_at IS NOT NULL AND position IS NULL)
  ),
  CONSTRAINT lessons_course_position_uk
    UNIQUE (course_id, position) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT lessons_id_course_uk UNIQUE (id, course_id)
);

CREATE TABLE IF NOT EXISTS enrollments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id        uuid NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  learner_id       uuid NOT NULL,
  learner_role     user_role NOT NULL DEFAULT 'learner'
                   CHECK (learner_role = 'learner'),
  enrolled_by      uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  enrolled_at      timestamptz NOT NULL DEFAULT now(),
  status           progress_status NOT NULL DEFAULT 'not_started',
  started_at       timestamptz,
  completed_at     timestamptz,
  last_progress_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (learner_id, learner_role)
    REFERENCES users (id, role) ON DELETE RESTRICT,
  CONSTRAINT enrollments_course_learner_uk UNIQUE (course_id, learner_id),
  CONSTRAINT enrollments_id_course_uk UNIQUE (id, course_id),
  CONSTRAINT enrollments_status_timestamps CHECK (
       (status = 'not_started' AND started_at IS NULL AND completed_at IS NULL)
    OR (status = 'in_progress' AND started_at IS NOT NULL AND completed_at IS NULL)
    OR (status = 'completed'   AND started_at IS NOT NULL AND completed_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS lesson_progress (
  enrollment_id uuid NOT NULL,
  lesson_id     uuid NOT NULL,
  course_id     uuid NOT NULL,
  completed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (enrollment_id, lesson_id),
  FOREIGN KEY (enrollment_id, course_id)
    REFERENCES enrollments (id, course_id) ON DELETE RESTRICT,
  -- RESTRICT preserves progress history; lessons are soft-removed instead.
  FOREIGN KEY (lesson_id, course_id)
    REFERENCES lessons (id, course_id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS course_activity (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  course_id  uuid NOT NULL REFERENCES courses(id) ON DELETE RESTRICT,
  actor_id   uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  type       activity_type NOT NULL,
  body       text,
  details    jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT activity_comment_has_body CHECK (
    type <> 'comment' OR (body IS NOT NULL AND length(btrim(body)) > 0)
  )
);

CREATE TABLE IF NOT EXISTS alert_dismissals (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  enrollment_id   uuid NOT NULL REFERENCES enrollments(id) ON DELETE RESTRICT,
  dismissed_by    uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  dismissed_at    timestamptz NOT NULL DEFAULT now(),
  progress_marker timestamptz NOT NULL,
  CONSTRAINT alert_dismissal_uk UNIQUE (enrollment_id, progress_marker)
);

-- Indexes
CREATE INDEX IF NOT EXISTS courses_search_idx
  ON courses USING gin (search_tsv);
CREATE INDEX IF NOT EXISTS courses_status_idx ON courses (status);
CREATE INDEX IF NOT EXISTS courses_category_idx ON courses (category_id);
CREATE INDEX IF NOT EXISTS courses_instructor_idx ON courses (instructor_id);
CREATE INDEX IF NOT EXISTS courses_created_idx ON courses (created_at DESC);
CREATE INDEX IF NOT EXISTS courses_title_idx ON courses (lower(title));

CREATE INDEX IF NOT EXISTS lessons_course_active_position_idx
  ON lessons (course_id, position) WHERE removed_at IS NULL;

CREATE INDEX IF NOT EXISTS enrollments_learner_idx ON enrollments (learner_id);
CREATE INDEX IF NOT EXISTS enrollments_course_status_idx
  ON enrollments (course_id, status);
CREATE INDEX IF NOT EXISTS enrollments_completed_idx
  ON enrollments (completed_at) WHERE status = 'completed';
CREATE INDEX IF NOT EXISTS enrollments_stale_idx
  ON enrollments (last_progress_at) WHERE status = 'in_progress';

CREATE INDEX IF NOT EXISTS lesson_progress_course_idx
  ON lesson_progress (course_id, lesson_id);
CREATE INDEX IF NOT EXISTS course_activity_course_idx
  ON course_activity (course_id, id);
CREATE INDEX IF NOT EXISTS alert_dismissals_enrollment_idx
  ON alert_dismissals (enrollment_id, progress_marker);

-- Returns the authenticated actor supplied by the backend for this transaction.
CREATE OR REPLACE FUNCTION app_actor_id()
RETURNS uuid
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_actor text;
BEGIN
  v_actor := current_setting('app.actor_id', true);
  IF v_actor IS NULL OR btrim(v_actor) = '' THEN
    RAISE EXCEPTION 'Missing app.actor_id transaction context'
      USING ERRCODE = '28000';
  END IF;
  RETURN v_actor::uuid;
END;
$$;

-- Shared updated_at trigger.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS courses_set_updated_at ON courses;
CREATE TRIGGER courses_set_updated_at
BEFORE UPDATE ON courses
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS lessons_set_updated_at ON lessons;
CREATE TRIGGER lessons_set_updated_at
BEFORE UPDATE ON lessons
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Course state validation and timestamp management.
CREATE OR REPLACE FUNCTION courses_guard_status()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
         (OLD.status = 'draft' AND NEW.status = 'published')
      OR (OLD.status = 'published' AND NEW.status = 'archived')
      OR (OLD.status = 'archived' AND NEW.status = 'published')
    ) THEN
      RAISE EXCEPTION 'Illegal course transition: % -> %', OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'published' THEN
      IF NOT EXISTS (
        SELECT 1 FROM lessons
        WHERE course_id = NEW.id AND removed_at IS NULL
      ) THEN
        RAISE EXCEPTION
          'Cannot publish a course with no active lessons. Add at least one lesson first.'
          USING ERRCODE = '23514';
      END IF;
      NEW.published_at := COALESCE(OLD.published_at, now());
      NEW.archived_at := NULL;
    ELSIF NEW.status = 'archived' THEN
      NEW.published_at := OLD.published_at;
      NEW.archived_at := now();
    END IF;
  ELSE
    -- Prevent callers from manually changing lifecycle timestamps.
    NEW.published_at := OLD.published_at;
    NEW.archived_at := OLD.archived_at;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS courses_status_guard ON courses;
CREATE TRIGGER courses_status_guard
BEFORE UPDATE OF status, published_at, archived_at ON courses
FOR EACH ROW EXECUTE FUNCTION courses_guard_status();

-- Activity helper. Actor identity must be set by the backend in the transaction.
CREATE OR REPLACE FUNCTION write_course_activity(
  p_course_id uuid,
  p_type activity_type,
  p_details jsonb DEFAULT '{}'::jsonb,
  p_body text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_actor uuid;
BEGIN
  v_actor := COALESCE(p_actor_id, app_actor_id());

  INSERT INTO course_activity (course_id, actor_id, type, body, details)
  VALUES (p_course_id, v_actor, p_type, p_body, COALESCE(p_details, '{}'::jsonb));
END;
$$;

-- Automatically log course creation.
CREATE OR REPLACE FUNCTION courses_log_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM write_course_activity(
    NEW.id, 'course_created',
    jsonb_build_object('title', NEW.title, 'category_id', NEW.category_id),
    NULL,
    NEW.instructor_id
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS courses_activity_insert ON courses;
CREATE TRIGGER courses_activity_insert
AFTER INSERT ON courses
FOR EACH ROW EXECUTE FUNCTION courses_log_insert();

-- Automatically log course edits and lifecycle transitions.
CREATE OR REPLACE FUNCTION courses_log_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_type activity_type;
  v_details jsonb := '{}'::jsonb;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'published' AND OLD.status = 'draft' THEN
      v_type := 'course_published';
    ELSIF NEW.status = 'archived' THEN
      v_type := 'course_archived';
    ELSE
      v_type := 'course_restored';
    END IF;

    v_details := jsonb_build_object('from_status', OLD.status, 'to_status', NEW.status);
  ELSIF ROW(NEW.title, NEW.description, NEW.category_id)
        IS DISTINCT FROM ROW(OLD.title, OLD.description, OLD.category_id) THEN
    v_type := 'course_edited';
    v_details := jsonb_build_object(
      'old_title', OLD.title,
      'new_title', NEW.title,
      'old_category_id', OLD.category_id,
      'new_category_id', NEW.category_id
    );
  ELSE
    RETURN NEW;
  END IF;

  PERFORM write_course_activity(NEW.id, v_type, v_details);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS courses_activity_update ON courses;
CREATE TRIGGER courses_activity_update
AFTER UPDATE ON courses
FOR EACH ROW EXECUTE FUNCTION courses_log_update();

-- Lesson lifecycle: logical removal preserves lesson_progress history.
CREATE OR REPLACE FUNCTION lessons_guard_and_log()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_course_status course_status;
  v_type activity_type;
  v_details jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT status INTO v_course_status FROM courses WHERE id = NEW.course_id;
    IF v_course_status = 'archived' THEN
      RAISE EXCEPTION 'Cannot add lessons to an archived course'
        USING ERRCODE = '23514';
    END IF;

    PERFORM write_course_activity(
      NEW.course_id, 'lesson_added',
      jsonb_build_object('lesson_id', NEW.id, 'title', NEW.title, 'position', NEW.position)
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.course_id IS DISTINCT FROM OLD.course_id THEN
      RAISE EXCEPTION 'Moving a lesson between courses is not supported'
        USING ERRCODE = '23514';
    END IF;

    IF OLD.removed_at IS NOT NULL AND NEW.removed_at IS DISTINCT FROM OLD.removed_at THEN
      RAISE EXCEPTION 'A removed lesson cannot be restored by this operation'
        USING ERRCODE = '23514';
    END IF;

    IF OLD.removed_at IS NULL AND NEW.removed_at IS NOT NULL THEN
      SELECT status INTO v_course_status FROM courses WHERE id = OLD.course_id;
      IF v_course_status = 'published'
         AND (SELECT count(*) FROM lessons
              WHERE course_id = OLD.course_id AND removed_at IS NULL) <= 1 THEN
        RAISE EXCEPTION
          'Cannot remove the last active lesson of a published course. Archive the course first.'
          USING ERRCODE = '23514';
      END IF;

      NEW.position := NULL;
      PERFORM write_course_activity(
        OLD.course_id, 'lesson_removed',
        jsonb_build_object('lesson_id', OLD.id, 'title', OLD.title)
      );
      RETURN NEW;
    END IF;

    IF NEW.position IS DISTINCT FROM OLD.position THEN
      v_type := 'lesson_reordered';
      v_details := jsonb_build_object(
        'lesson_id', NEW.id, 'old_position', OLD.position, 'new_position', NEW.position
      );
    ELSIF ROW(NEW.title, NEW.content) IS DISTINCT FROM ROW(OLD.title, OLD.content) THEN
      v_type := 'lesson_edited';
      v_details := jsonb_build_object('lesson_id', NEW.id, 'title', NEW.title);
    ELSE
      RETURN NEW;
    END IF;

    PERFORM write_course_activity(NEW.course_id, v_type, v_details);
    RETURN NEW;
  END IF;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS lessons_activity_and_guard ON lessons;
CREATE TRIGGER lessons_activity_and_guard
BEFORE INSERT OR UPDATE ON lessons
FOR EACH ROW EXECUTE FUNCTION lessons_guard_and_log();

-- Prevent physical deletion of lessons. Use removed_at for logical removal.
CREATE OR REPLACE FUNCTION lessons_prevent_hard_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Lessons must be logically removed by setting removed_at'
    USING ERRCODE = '23514';
END;
$$;

DROP TRIGGER IF EXISTS lessons_no_hard_delete ON lessons;
CREATE TRIGGER lessons_no_hard_delete
BEFORE DELETE ON lessons
FOR EACH ROW EXECUTE FUNCTION lessons_prevent_hard_delete();

-- Enrollment authorization and state validation.
-- The backend must set app.actor_id for every write transaction.
CREATE OR REPLACE FUNCTION enrollments_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_actor uuid;
  v_actor_role user_role;
  v_course_status course_status;
  v_active_lessons bigint;
  v_completed_lessons bigint;
BEGIN
  v_actor := app_actor_id();

  SELECT role INTO v_actor_role
  FROM users
  WHERE id = v_actor AND is_active = true;

  IF v_actor_role IS NULL THEN
    RAISE EXCEPTION 'Actor is missing, inactive, or invalid'
      USING ERRCODE = '28000';
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT status INTO v_course_status
    FROM courses WHERE id = NEW.course_id;

    IF v_course_status IS DISTINCT FROM 'published' THEN
      RAISE EXCEPTION 'Enrolment is only possible in a published course'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status <> 'not_started' THEN
      RAISE EXCEPTION 'A new enrolment must start as not_started'
        USING ERRCODE = '23514';
    END IF;

    IF NEW.learner_role <> 'learner' THEN
      RAISE EXCEPTION 'Only learner accounts can be enrolled'
        USING ERRCODE = '23514';
    END IF;

    IF NOT (
      (v_actor_role = 'learner' AND v_actor = NEW.learner_id AND NEW.enrolled_by = v_actor)
      OR
      (v_actor_role = 'instructor' AND NEW.enrolled_by = v_actor)
    ) THEN
      RAISE EXCEPTION 'Actor is not authorized to create this enrollment'
        USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.course_id IS DISTINCT FROM OLD.course_id
     OR NEW.learner_id IS DISTINCT FROM OLD.learner_id
     OR NEW.enrolled_by IS DISTINCT FROM OLD.enrolled_by
     OR NEW.enrolled_at IS DISTINCT FROM OLD.enrolled_at THEN
    RAISE EXCEPTION 'Enrollment identity fields are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'not_started' AND NEW.status = 'in_progress')
      OR
      (OLD.status = 'in_progress' AND NEW.status = 'completed')
    ) THEN
      RAISE EXCEPTION 'Illegal progress transition: % -> %', OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;

    IF NEW.status = 'completed' THEN
      SELECT count(*) INTO v_active_lessons
      FROM lessons
      WHERE course_id = OLD.course_id AND removed_at IS NULL;

      SELECT count(*) INTO v_completed_lessons
      FROM lesson_progress lp
      JOIN lessons l ON l.id = lp.lesson_id AND l.course_id = lp.course_id
      WHERE lp.course_id = OLD.course_id
        AND lp.enrollment_id = OLD.id
        AND l.removed_at IS NULL;

      IF v_active_lessons = 0 OR v_completed_lessons <> v_active_lessons THEN
        RAISE EXCEPTION 'Cannot complete course until all active lessons are completed'
          USING ERRCODE = '23514';
      END IF;

      NEW.completed_at := COALESCE(NEW.completed_at, now());
    ELSIF NEW.status = 'in_progress' THEN
      NEW.started_at := COALESCE(NEW.started_at, now());
      NEW.completed_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enrollments_guard_trg ON enrollments;
CREATE TRIGGER enrollments_guard_trg
BEFORE INSERT OR UPDATE ON enrollments
FOR EACH ROW EXECUTE FUNCTION enrollments_guard();

-- Enrollment activity is written in the same transaction as the enrollment.
CREATE OR REPLACE FUNCTION enrollments_log_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM write_course_activity(
    NEW.course_id,
    'learner_enrolled',
    jsonb_build_object('enrollment_id', NEW.id, 'learner_id', NEW.learner_id),
    NULL,
    NEW.enrolled_by
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enrollments_activity_insert ON enrollments;
CREATE TRIGGER enrollments_activity_insert
AFTER INSERT ON enrollments
FOR EACH ROW EXECUTE FUNCTION enrollments_log_insert();

-- Lesson completion drives enrollment progress automatically.
CREATE OR REPLACE FUNCTION lesson_progress_after_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_status progress_status;
  v_active_lessons bigint;
  v_completed_lessons bigint;
BEGIN
  -- Serialize progress changes for this enrollment.
  SELECT status INTO v_status
  FROM enrollments
  WHERE id = NEW.enrollment_id
  FOR UPDATE;

  IF v_status = 'completed' THEN
    RAISE EXCEPTION 'A completed enrollment cannot receive additional progress'
      USING ERRCODE = '23514';
  END IF;

  UPDATE enrollments
  SET status = CASE WHEN status = 'not_started' THEN 'in_progress'::progress_status ELSE status END,
      started_at = COALESCE(started_at, now()),
      last_progress_at = now()
  WHERE id = NEW.enrollment_id;

  SELECT count(*) INTO v_active_lessons
  FROM lessons
  WHERE course_id = NEW.course_id AND removed_at IS NULL;

  SELECT count(*) INTO v_completed_lessons
  FROM lesson_progress lp
  JOIN lessons l ON l.id = lp.lesson_id AND l.course_id = lp.course_id
  WHERE lp.enrollment_id = NEW.enrollment_id
    AND lp.course_id = NEW.course_id
    AND l.removed_at IS NULL;

  IF v_active_lessons > 0 AND v_completed_lessons = v_active_lessons THEN
    UPDATE enrollments
    SET status = 'completed',
        completed_at = now(),
        last_progress_at = now()
    WHERE id = NEW.enrollment_id AND status = 'in_progress';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lesson_progress_after_insert_trg ON lesson_progress;
CREATE TRIGGER lesson_progress_after_insert_trg
AFTER INSERT ON lesson_progress
FOR EACH ROW EXECUTE FUNCTION lesson_progress_after_insert();

-- Progress rows are completion facts and cannot be edited or deleted by the app.
CREATE OR REPLACE FUNCTION lesson_progress_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'lesson_progress records are immutable'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS lesson_progress_no_update_delete ON lesson_progress;
CREATE TRIGGER lesson_progress_no_update_delete
BEFORE UPDATE OR DELETE ON lesson_progress
FOR EACH ROW EXECUTE FUNCTION lesson_progress_immutable();

-- Ownership guard: only the enrolled learner can record progress, and only
-- on lessons that are not logically removed.
CREATE OR REPLACE FUNCTION lesson_progress_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_actor uuid := app_actor_id();
  v_learner uuid;
  v_removed timestamptz;
BEGIN
  SELECT learner_id INTO v_learner FROM enrollments WHERE id = NEW.enrollment_id;
  IF v_learner IS DISTINCT FROM v_actor THEN
    RAISE EXCEPTION 'Progress can only be recorded by the enrolled learner'
      USING ERRCODE = '42501';
  END IF;

  SELECT removed_at INTO v_removed FROM lessons WHERE id = NEW.lesson_id;
  IF v_removed IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot complete a removed lesson'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lesson_progress_guard_trg ON lesson_progress;
CREATE TRIGGER lesson_progress_guard_trg
BEFORE INSERT ON lesson_progress
FOR EACH ROW EXECUTE FUNCTION lesson_progress_guard();

-- Append-only activity log protection.
CREATE OR REPLACE FUNCTION activity_log_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'course_activity is append-only'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS activity_no_update_delete ON course_activity;
CREATE TRIGGER activity_no_update_delete
BEFORE UPDATE OR DELETE ON course_activity
FOR EACH ROW EXECUTE FUNCTION activity_log_immutable();

DROP TRIGGER IF EXISTS activity_no_truncate ON course_activity;
CREATE TRIGGER activity_no_truncate
BEFORE TRUNCATE ON course_activity
FOR EACH STATEMENT EXECUTE FUNCTION activity_log_immutable();

-- Comment actor and course membership must be checked by backend authorization
-- before calling this insert. The trigger validates actor context.
CREATE OR REPLACE FUNCTION course_activity_comment_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_actor uuid;
BEGIN
  IF NEW.type = 'comment' THEN
    v_actor := app_actor_id();
    IF NEW.actor_id <> v_actor THEN
      RAISE EXCEPTION 'Comment actor must match authenticated transaction actor'
        USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS course_activity_comment_guard_trg ON course_activity;
CREATE TRIGGER course_activity_comment_guard_trg
BEFORE INSERT ON course_activity
FOR EACH ROW EXECUTE FUNCTION course_activity_comment_guard();

-- Alert dismissals must be performed by an active instructor.
CREATE OR REPLACE FUNCTION alert_dismissals_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_actor uuid;
  v_role user_role;
  v_current_marker timestamptz;
BEGIN
  v_actor := app_actor_id();

  SELECT role INTO v_role FROM users
  WHERE id = v_actor AND is_active = true;

  IF v_role <> 'instructor' OR NEW.dismissed_by <> v_actor THEN
    RAISE EXCEPTION 'Only the authenticated instructor can dismiss an alert'
      USING ERRCODE = '42501';
  END IF;

  SELECT last_progress_at INTO v_current_marker
  FROM enrollments WHERE id = NEW.enrollment_id;

  IF v_current_marker IS DISTINCT FROM NEW.progress_marker THEN
    RAISE EXCEPTION 'Alert progress marker is stale; refresh the alert before dismissing'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS alert_dismissals_guard_trg ON alert_dismissals;
CREATE TRIGGER alert_dismissals_guard_trg
BEFORE INSERT ON alert_dismissals
FOR EACH ROW EXECUTE FUNCTION alert_dismissals_guard();

CREATE OR REPLACE VIEW inactivity_alerts AS
SELECT
  e.id AS enrollment_id,
  e.course_id,
  e.learner_id,
  e.last_progress_at
FROM enrollments e
JOIN courses c ON c.id = e.course_id
WHERE e.status = 'in_progress'
  AND c.status <> 'archived'
  AND e.last_progress_at < now() - interval '14 days'
  AND NOT EXISTS (
    SELECT 1
    FROM alert_dismissals d
    WHERE d.enrollment_id = e.id
      AND d.progress_marker = e.last_progress_at
  );

-- Application database-role permissions should additionally deny direct
-- UPDATE/DELETE/TRUNCATE on course_activity and lesson_progress.
-- Do not run the following GRANT/REVOKE statements until you have created
-- and substituted your actual application database role.
--
-- REVOKE UPDATE, DELETE, TRUNCATE ON course_activity FROM app_role;
-- REVOKE UPDATE, DELETE ON lesson_progress FROM app_role;
--
-- Backend transaction examples:
--   BEGIN;
--   SET LOCAL app.actor_id = 'authenticated-user-uuid';
--   ... perform authenticated write ...
--   COMMIT;

COMMIT;