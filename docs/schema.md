# Schema Design

The schema lives in [`backend/src/db/schema.sql`](../backend/src/db/schema.sql). It uses PostgreSQL enums,
foreign keys, checks, indexes and triggers, so the database protects data relationships and lifecycle
rules by itself. The API still authenticates each request and decides which records the current user may
see. Every foreign key uses `ON DELETE RESTRICT`: nothing in this schema cascades, so history can never
disappear because a parent row was removed. Accounts are deactivated with `users.is_active` rather than
deleted, and lessons are soft-removed.

## Tables and columns

### `users`

| Column          | Type          | Notes                                                                     |
| --------------- | ------------- | ------------------------------------------------------------------------- |
| `id`            | `uuid`        | Primary key, `gen_random_uuid()`                                          |
| `email`         | `citext`      | Required, unique, case-insensitive; must match a basic email-format check |
| `password_hash` | `text`        | Required                                                                  |
| `name`          | `text`        | Required, not blank                                                       |
| `role`          | `user_role`   | Required: `instructor` or `learner`                                       |
| `is_active`     | `boolean`     | Required, default `true`                                                  |
| `created_at`    | `timestamptz` | Required, default `now()`                                                 |

`(id, role)` is also unique so other tables can use a composite foreign key that pins the referenced
user's role.

### `categories`

| Column | Type                | Notes                                          |
| ------ | ------------------- | ---------------------------------------------- |
| `id`   | `smallint` identity | Primary key                                    |
| `name` | `citext`            | Required, case-insensitively unique, not blank |

### `courses`

| Column                        | Type            | Notes                                                                              |
| ----------------------------- | --------------- | ---------------------------------------------------------------------------------- |
| `id`                          | `uuid`          | Primary key                                                                        |
| `title`                       | `text`          | Required, trimmed length 1–200                                                     |
| `description`                 | `text`          | Required, default empty string                                                     |
| `category_id`                 | `smallint`      | Required FK to `categories`                                                        |
| `instructor_id`               | `uuid`          | Required; the instructor who created the course                                    |
| `instructor_role`             | `user_role`     | Default `instructor`; a check allows only that value                               |
| `status`                      | `course_status` | Required, default `draft`                                                          |
| `created_at`, `updated_at`    | `timestamptz`   | Default `now()`; `updated_at` maintained by a trigger                              |
| `published_at`, `archived_at` | `timestamptz`   | Set and protected by the status trigger                                            |
| `search_tsv`                  | `tsvector`      | Stored generated vector: title weighted A, description weighted B (English config) |

`(instructor_id, instructor_role)` references `(users.id, users.role)`, so a learner can never be a
course's instructor. A check ties the timestamps to the status: drafts have neither, published has
`published_at`, archived has both.

### `lessons`

| Column                     | Type          | Notes                                                    |
| -------------------------- | ------------- | -------------------------------------------------------- |
| `id`                       | `uuid`        | Primary key                                              |
| `course_id`                | `uuid`        | Required FK to `courses`                                 |
| `title`                    | `text`        | Required, not blank                                      |
| `content`                  | `text`        | Required, default empty string                           |
| `position`                 | `integer`     | Positive while active; `NULL` once removed               |
| `created_at`, `updated_at` | `timestamptz` | Default `now()`; `updated_at` maintained by a trigger    |
| `removed_at`               | `timestamptz` | `NULL` while active; timestamp of soft removal otherwise |

Constraints: unique `(id, course_id)` for composite references; unique `(course_id, position)`
**deferred** until transaction end so a reorder can swap positions; a check that active lessons have a
positive position and removed lessons have none.

### `enrollments`

| Column                       | Type              | Notes                                                                   |
| ---------------------------- | ----------------- | ----------------------------------------------------------------------- |
| `id`                         | `uuid`            | Primary key                                                             |
| `course_id`                  | `uuid`            | Required FK to `courses`                                                |
| `learner_id`                 | `uuid`            | Required; composite FK forces the user to have the learner role         |
| `learner_role`               | `user_role`       | Default `learner`; a check allows only that value                       |
| `enrolled_by`                | `uuid`            | Required FK to the user who made the enrollment (learner or instructor) |
| `enrolled_at`                | `timestamptz`     | Default `now()`                                                         |
| `status`                     | `progress_status` | Required, default `not_started`                                         |
| `started_at`, `completed_at` | `timestamptz`     | Set as progress advances                                                |
| `last_progress_at`           | `timestamptz`     | Default `now()`; updated whenever a lesson is completed                 |

Unique `(course_id, learner_id)` stops duplicate enrollment. Unique `(id, course_id)` supports the
composite FK from `lesson_progress`. A check keeps `status` consistent with `started_at` / `completed_at`.

### `lesson_progress`

| Column          | Type          | Notes                                                         |
| --------------- | ------------- | ------------------------------------------------------------- |
| `enrollment_id` | `uuid`        | Part of the primary key; composite FK to an enrollment        |
| `lesson_id`     | `uuid`        | Part of the primary key; composite FK to a lesson             |
| `course_id`     | `uuid`        | Forces the enrollment and lesson to belong to the same course |
| `completed_at`  | `timestamptz` | Default `now()`                                               |

Primary key `(enrollment_id, lesson_id)` allows one completion per lesson per enrollment. The FKs
reference `(enrollment_id, course_id)` and `(lesson_id, course_id)`, so progress can never join records
from different courses.

### `course_activity`

| Column       | Type              | Notes                                                    |
| ------------ | ----------------- | -------------------------------------------------------- |
| `id`         | `bigint` identity | Primary key; increasing, so it also gives a stable order |
| `course_id`  | `uuid`            | Required FK to `courses`                                 |
| `actor_id`   | `uuid`            | Required FK to the user who acted                        |
| `type`       | `activity_type`   | Required event type                                      |
| `body`       | `text`            | Optional, but required (non-blank) for comments          |
| `details`    | `jsonb`           | Required, default `{}`; event-specific facts             |
| `created_at` | `timestamptz`     | Default `now()`                                          |

### `alert_dismissals`

| Column            | Type              | Notes                                                          |
| ----------------- | ----------------- | -------------------------------------------------------------- |
| `id`              | `bigint` identity | Primary key                                                    |
| `enrollment_id`   | `uuid`            | Required FK to `enrollments`                                   |
| `dismissed_by`    | `uuid`            | Required FK to the dismissing user                             |
| `dismissed_at`    | `timestamptz`     | Default `now()`                                                |
| `progress_marker` | `timestamptz`     | The enrollment's `last_progress_at` at the moment of dismissal |

Unique `(enrollment_id, progress_marker)`: one dismissal per quiet period. When the learner makes
progress the marker changes, so a later quiet period is not hidden by the old dismissal.

## Types, indexes and the alert view

Enums:

- `user_role`: `instructor`, `learner`
- `course_status`: `draft`, `published`, `archived`
- `progress_status`: `not_started`, `in_progress`, `completed`
- `activity_type`: `course_created`, `course_edited`, `course_published`, `course_archived`,
  `course_restored`, `lesson_added`, `lesson_edited`, `lesson_reordered`, `lesson_removed`,
  `learner_enrolled`, `comment`

Indexes:

- **Course list:** GIN on `search_tsv`; B-tree on `status`, `category_id`, `instructor_id`,
  `created_at DESC` and `lower(title)` for the filters and sorts.
- **Lessons:** partial index on `(course_id, position)` where `removed_at IS NULL`, so active-lesson
  order stays fast as removed rows pile up.
- **Enrollments:** by learner; by `(course_id, status)`; partial index on `completed_at` for completed
  rows; partial index on `last_progress_at` for in-progress rows (the inactivity check).
- **Progress, activity, dismissals:** by course, `(course_id, id)`, and `(enrollment_id, progress_marker)`.

`inactivity_alerts` is a view over `enrollments` joined to `courses`: it returns in-progress enrollments
whose `last_progress_at` is more than 14 days old, excludes archived courses, and hides a row while a
dismissal exists for its **current** progress marker.

## Triggers (what the database does by itself)

| Trigger area        | What it enforces                                                                                                                                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Course status guard | Only legal moves: draft→published, published→archived, archived→published. Publishing needs at least one active lesson. Lifecycle timestamps cannot be edited by hand.                                                                                                                                                        |
| Course activity     | Logs creation, edits and publish/archive/restore automatically.                                                                                                                                                                                                                                                               |
| Lesson guard        | No lessons added to an archived course; no moving a lesson between courses; a removed lesson cannot be restored; the last active lesson of a published course cannot be removed; removal clears `position`; hard `DELETE` is blocked. Logs add / edit / reorder / remove.                                                     |
| Enrollment guard    | Actor must be active. Enrolment only in a published course, starting as `not_started`. A learner may enrol only themselves; an instructor may enrol anyone. Identity fields are immutable. Status can only go `not_started`→`in_progress`→`completed`, and `completed` needs every active lesson done.                        |
| Lesson progress     | Only the enrolled learner can record progress, and not on a removed lesson. After each insert the enrollment moves to `in_progress`, `last_progress_at` updates, and the enrollment becomes `completed` when all active lessons are done. A completed enrollment accepts no more progress. Rows cannot be updated or deleted. |
| Activity log        | `UPDATE`, `DELETE` and `TRUNCATE` are rejected. A comment's actor must match the transaction's actor.                                                                                                                                                                                                                         |
| Alert dismissal     | Only an active instructor, as themselves, and only with the enrollment's current marker (a stale marker is rejected).                                                                                                                                                                                                         |

Most triggers read the actor from `app.actor_id`, which the backend sets with `SET LOCAL` inside each
write transaction (the `withActor()` helper). `course_created` and `learner_enrolled` events use the
row's own instructor/enroller instead.

## Relationships

| Relationship                                       | Type                                  |
| -------------------------------------------------- | ------------------------------------- |
| `users` to `courses` (as instructor)               | One to many                           |
| `categories` to `courses`                          | One to many                           |
| `courses` to `lessons`                             | One to many                           |
| `courses` to `enrollments`                         | One to many                           |
| `users` to `enrollments` (as learner)              | One to many                           |
| Learners and courses, through `enrollments`        | Many to many                          |
| Enrollments and lessons, through `lesson_progress` | Many to many (completed lessons)      |
| `courses` to `course_activity`                     | One to many                           |
| `enrollments` to `alert_dismissals`                | One to many (one per progress marker) |

## What the database enforces versus the API

### Database

- Primary keys, foreign keys, unique constraints and required values; enum values for role, course
  status, progress status and activity type.
- Instructor/learner role consistency through composite FKs and role checks.
- One enrollment per learner/course; one completion per lesson/enrollment.
- Legal course and progress transitions; publishing only with an active lesson.
- Lesson ordering, soft removal and the "last lesson" protection.
- Progress ownership, same-course consistency and automatic enrollment progress updates.
- Append-only protection for `course_activity` and immutability of `lesson_progress`.
- Alert dismissal actor, role and current-marker checks.

### API / application

- JWT authentication and per-request authorization: which role may call which endpoint, and limiting
  learners to their own enrollments and progress.
- **Course ownership is _not_ enforced.** Any authenticated instructor can manage any course; the
  database stores `instructor_id` but nothing checks that the actor is that instructor. The activity log
  records who did what.
- Friendly HTTP status codes and messages for database constraint failures.
- Visibility rules, server-side filters, sorting and pagination of the course list.
- The runtime connection's privileges. The schema contains commented `REVOKE` examples only; it does not
  create a restricted application role.

`app.actor_id` is supplied by the application and is not proof of identity. The API must authenticate
and authorize the request before setting it.

## Deliberate denormalisation and policies

- `enrollments.status`, `started_at`, `completed_at` and `last_progress_at` summarize progress, so the
  dashboard and alert queries do not recompute state from every lesson completion on each read.
- `courses.published_at` and `archived_at` keep lifecycle timestamps next to the current status.
- `lesson_progress.course_id` is redundant with the lesson's course on purpose: it is what lets the
  composite foreign keys reject cross-course rows.
- `courses.search_tsv` is a stored generated column, trading some write cost and storage for indexed
  search.
- Lessons are soft-removed so completion history survives; removed lessons stop counting as content.
- Activity and progress are protected by triggers. A database owner can still alter the schema or
  disable triggers, and the schema does not yet configure a least-privilege runtime role.

## Known limitations

- **Completion is only re-evaluated when a lesson is completed.** If an instructor removes a lesson, a
  learner who had finished all the remaining lessons is not automatically moved to `completed` until
  something else triggers the check. Adding a lesson later does not reopen a `completed` enrollment.
- **No database block on progress for archived courses.** The API rejects it; the trigger does not.
- **Activity details are partial.** Course edits log old/new title and category but not the description;
  lesson edits log only the new title.
- **`lesson_progress` has no `TRUNCATE` guard**, unlike `course_activity`.
- A dismissal is per enrollment, not per instructor: when one instructor dismisses an alert it is hidden
  for all instructors.

## What would need attention at 100x the data?

1. **Enrollment-count sorting and dashboard aggregates.** They count live rows on every request. Check
   query plans first; summary tables or cached counts may be needed.
2. **`course_activity` grows forever.** Its index serves per-course reads, but very large volumes may
   need partitioning and an archival policy that still meets audit needs.
3. **The inactivity view** scans in-progress enrollments and checks dismissals on each read. It leans on
   the partial `last_progress_at` index; watch the plan as enrollments grow.
4. **Full-text search** speeds reads but adds index size and write work as course content grows.
5. **Lesson completion takes a row lock** on the enrollment (`FOR UPDATE`) to serialize progress. That is
   correct per learner, but it counts all lessons on each insert, so very long courses make each
   completion slower.
