# Decisions

## 1. Progress transitions live in database triggers
- Chose: Completing a lesson updates enrollment progress in a trigger.
- Rejected: Requiring every API handler to repeat a multi-step progress transaction.
- Why: The database protects the invariant even if another code path writes progress. The trigger locks the enrollment while counting completed lessons.

## 2. Composite foreign keys bind progress to one course
- Chose: Carry course_id in lesson_progress and reference (id, course_id) on both enrollment and lesson.
- Rejected: Trusting application code to check that a lesson belongs to the enrollment's course.
- Why: A mismatched course/lesson pair is rejected by PostgreSQL itself.

## 3. Alert dismissals use a progress marker
- Chose: Store the enrollment's last_progress_at when an instructor dismisses an alert.
- Rejected: A permanent dismissed flag on the enrollment.
- Why: New progress changes the marker, so the same learner/course can alert again after becoming inactive.

## 4. Lesson order uses a deferred unique constraint
- Chose: A deferrable unique constraint on (course_id, position).
- Rejected: Immediate uniqueness that prevents swapping two positions with ordinary updates.
- Why: A transaction can perform the swap and PostgreSQL checks for duplicate positions at commit or when constraints are made immediate.

## 5. The API has an app_backend role
- Chose: Give the runtime role ordinary table access but only SELECT/INSERT on append-only tables; use a separate owner URL for administration.
- Rejected: Running the API as the database owner.
- Why: A compromised or buggy API cannot update, delete, or truncate activity records or alert dismissals. Triggers add a second layer for owner-level accidental writes.

## Decision I reversed — TODO
- Chose: <Fill in the original decision honestly.>
- Rejected: <What was rejected at the time.>
- Why: <Why the first choice made sense.>
- Later reversed: <What changed your mind and what replaced it.>