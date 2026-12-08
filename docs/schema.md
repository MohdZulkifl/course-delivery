# Schema

001_schema.sql is the only application schema migration. The migration runner records applied filenames in schema_migrations.

## Tables and types

Enums: user_role (instructor, learner); course_status (draft, published, archived); progress_status (not_started, in_progress, completed); and course_event_type (created, edited, published, archived, restored, lesson_added, lesson_edited, lesson_removed, lessons_reordered, learner_enrolled, comment).

| Table | Columns |
|---|---|
| users | id uuid PK; email citext unique; password_hash text; full_name text; role user_role; created_at timestamptz |
| categories | id smallint identity PK; name citext unique |
| courses | id uuid PK; title text; description text; category_id smallint FK; instructor_id uuid FK; status course_status; created_at, updated_at, published_at, archived_at timestamptz; generated search_vector tsvector |
| lessons | id uuid PK; course_id uuid FK; title text; content text; position integer; created_at, updated_at timestamptz; unique (id, course_id) and deferrable unique (course_id, position) |
| enrollments | id uuid PK; course_id, learner_id, enrolled_by uuid FKs; enrolled_at timestamptz; status progress_status; started_at, completed_at, last_progress_at timestamptz; unique (course_id, learner_id) and (id, course_id) |
| lesson_progress | enrollment_id, lesson_id, course_id uuid; completed_at timestamptz; PK (enrollment_id, lesson_id); composite FKs bind the enrollment and lesson to the same course |
| course_events | id bigint identity PK; course_id, actor_id uuid FKs; event_type course_event_type; details jsonb; nullable comment_body text; created_at timestamptz |
| alert_dismissals | id bigint identity PK; enrollment_id, dismissed_by uuid FKs; dismissed_at, progress_marker timestamptz; unique (enrollment_id, progress_marker) |

active_inactivity_alerts is a view with enrollment_id, course_id, learner_id, instructor_id (uuid), last_progress_at (timestamptz), and inactive_for (interval). schema_migrations has filename (text primary key) and applied_at (timestamptz, default now()).

## Relationships

An instructor has many courses; a category has many courses; a course has many lessons, enrollments, and events. A learner has many enrollments. Learners and courses are many-to-many through enrollments, which carries enrollment and progress state. Enrollments and lessons are many-to-many through lesson_progress, which records each completed lesson. An enrollment can have multiple alert dismissals at different progress markers.

## Database rules and application responsibilities

The database enforces role and state transitions, course publishing only with lessons, valid enrollment actors and course state, one enrollment per learner/course, lesson/course consistency, automatic progress transitions, timestamp ordering, append-only event and dismissal records, comment eligibility, alert dismissal eligibility, and role immutability. It also owns search indexes, RLS, and app_backend grants. The API still must authenticate users, set app.user_id within each write transaction, authorize which records a user may access, and present friendly validation errors. RLS grants app_backend table access; it is not a substitute for the API's per-user authorization checks.

## Deliberate denormalisation and policies

enrollments.status, started_at, completed_at, and last_progress_at summarize lesson_progress rows so dashboards and alerts can query current progress without recomputing it. courses.published_at and archived_at preserve lifecycle timestamps alongside current status.

- Completed is terminal. Adding a lesson later never un-completes a learner.
- Deleting a lesson rechecks in-progress learners and can complete them if they have completed every remaining lesson.
- If an in-progress learner's only progress was for a deleted lesson, the learner stays in progress.
- Lesson positions may have gaps; order is represented by positive integer positions, not a gapless sequence.
- The deferred unique constraint on (course_id, position) permits swaps in one transaction and reports duplicates when constraints are checked, usually at COMMIT (or earlier when set to IMMEDIATE).
- There is a small race between an instructor adding a lesson and a learner finishing the last lesson. It is documented rather than locked across both operations to avoid deadlocks.
- Events and alert dismissals are append-only through triggers and the runtime role's revoked UPDATE/DELETE/TRUNCATE privileges. A database owner or superuser can still disable or drop those protections.

## At 100x the data

Sorting by live enrollment count and dashboard aggregates will need measured query plans, summary tables or cached aggregates. course_events grows without bound and will need retention/partitioning decisions that preserve its audit purpose. The inactivity view scans eligible in-progress enrollments, so the partial index on last_progress_at and supporting dismissal index will need monitoring. Trigram and full-text indexes improve search reads but increase write and storage costs.