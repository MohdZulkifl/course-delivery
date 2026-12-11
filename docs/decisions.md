# Decisions

These are the main engineering decisions that shaped the Course Delivery & Enrollment app: places
where there was a real alternative and I had to pick one approach over another. They describe the
implementation in this repository. Where a planned safeguard is not configured yet, that is called
out explicitly instead of being presented as done.

## Core goal decisions

## Decision 1 — Keep data rules in PostgreSQL, not only in Express (Goals 4, 9)

- **Chose:** Use PostgreSQL constraints and triggers for course-state transitions, "publish needs at
  least one lesson", lesson completion, enrollment progress, and the append-only activity log.
- **Rejected:** Relying only on Express route checks for rules that protect stored data.
- **Why:** Route checks only protect the code path that contains them. If a second route, a script or a
  manual query writes to the same tables, an application-only rule is silently skipped. Putting the rule
  in the database means it applies to every writer. The split I settled on: the API identifies and
  authorizes the user, and PostgreSQL protects the data invariants. To let triggers still record _who_
  acted, routes run inside a `withActor()` transaction that sets a transaction-local `app.actor_id`.

## Decision 2 — Bind progress rows to the same course with composite foreign keys (Goal 4)

- **Chose:** Store `course_id` on `lesson_progress` and use composite foreign keys to both the
  enrollment and the lesson.
- **Rejected:** Checking in application code alone that a learner's enrollment and the completed lesson
  belong to the same course.
- **Why:** Progress is tracked per learner per course, so a row that pairs an enrollment from course A
  with a lesson from course B would silently corrupt completion counts. With composite keys, PostgreSQL
  rejects the mismatched pair at insert time, whichever API path attempted it, so I do not have to
  remember to re-check it in every route.

## Decision 3 — Soft-remove lessons instead of deleting them (Goal 3)

- **Chose:** Mark a lesson as removed with `removed_at` and leave its row and progress history in place.
- **Rejected:** Physically deleting the lesson and its historical references.
- **Why:** A removed lesson should leave the active course order and stop counting toward completion,
  but learners' past progress should not vanish. The same thinking comes from the brief's rule that
  archiving must not delete lessons or enrollment history. Active-lesson queries filter on
  `removed_at IS NULL`; history stays intact.

## Decision 4 — Make lesson reordering safe with a deferred unique constraint (Goal 3)

- **Chose:** A deferred unique constraint on `(course_id, position)`.
- **Rejected:** An immediate uniqueness check on position.
- **Why:** Swapping two lessons means one row temporarily takes a position the other still holds. An
  immediate constraint can reject that valid swap halfway through its updates. A deferred constraint
  lets one transaction update several positions and is checked only when the transaction finishes, so a
  reorder is either fully applied or not at all, while duplicate positions are still impossible.

## Decision 5 — Tie alert dismissals to the learner's progress timestamp (Goal 10)

- **Chose:** Store the enrollment's `last_progress_at` value as the dismissal marker.
- **Rejected:** A permanent "dismissed" flag on the learner/course pair.
- **Why:** The brief requires a dismissed alert to reappear if the learner engages again and later goes
  quiet. I worked backwards from that: with a permanent flag I would need extra code to clear it every
  time the learner makes progress. With the timestamp as the marker, new progress changes the
  timestamp, so the old dismissal no longer matches and a fresh quiet period can raise a fresh alert,
  without any clean-up logic. Note: I inspected this path but have not run the full dismiss/reappear
  scenario against a test database.

## Decision 6 — Filter, search and paginate on the server (Goal 6)

- **Chose:** Apply search, category/status/instructor filters, sorting and pagination in the
  course-list SQL query, and return the total match count with each page.
- **Rejected:** Loading the whole catalogue into React and filtering it in the browser.
- **Why:** The brief requires server-side handling. It also matters for security: if every course were
  sent to the browser and filtered there, instructor-only drafts and archives would be exposed to
  learner clients. Doing it in SQL means the verified role decides which statuses a caller can ever
  receive, the browser gets only one page, and the total is accurate.

## Decision 7 — Keep public signup learner-only (Goal 1)

- **Chose:** Public signup always creates a learner. Instructor accounts are created through a separate
  instructor-protected flow.
- **Rejected:** Letting an unauthenticated signup request choose its own role.
- **Why:** If the request body could say `role: instructor`, anyone could become an instructor. The
  server must control who gets elevated access, because hiding an option in the UI enforces nothing. I
  originally noticed the signup screen still showed an instructor dropdown even though the server
  ignored it, so I removed the dropdown and the role field from the request as well, to make the UI
  match the real rule.

## Decision 8 — Any instructor can manage any course (Goal 1)

- **Chose:** Treat "instructor" as a role that applies to all courses; course ownership is not an
  authorization boundary.
- **Rejected:** Restricting edit/publish/archive/enrol to the instructor who created the course.
- **Why:** The brief describes the two roles in terms of what an instructor can do, not which course,
  and the training team is small ("a couple of instructors"). Per-course ownership would add rules and
  edge cases (reassigning a course, covering for a colleague) that the brief does not ask for. The
  trade-off is that one instructor can change another's course, which is why every change is recorded
  in the append-only activity log with the actor's identity.

## A decision I later reversed

## Decision 9 — JWT transport: HTTP-only cookie, then bearer token (Goal 1)

- **First chose:** Put the JWT in an HTTP-only cookie and let the browser send it automatically.
- **Rejected at first:** Storing the JWT in browser storage and attaching it to requests as a bearer
  token.
- **Why the first choice made sense:** JavaScript cannot read an HTTP-only cookie, which lowers the
  chance that injected script can steal the token.
- **Later reversed:** The frontend's Axios setup was already built around reading a stored token and
  setting `Authorization: Bearer ...` on each request. Keeping cookies would have meant reworking the
  client and dealing with cross-origin cookie settings between the separately hosted frontend and API.
  I changed the auth flow to match the client: the token is stored in `localStorage` and `requireAuth`
  verifies it, then reloads the active user from PostgreSQL.
- **Trade-off:** The client and API contract are simpler, but any script running on the page can read a
  `localStorage` token, so protection against cross-site scripting becomes especially important. Also,
  logout only clears the browser's copy; a copied token stays valid until its eight-hour expiry. A
  refresh/session system was left out of scope.

## Known implementation gap

The schema installs triggers that reject updates and deletes on `course_activity` and
`lesson_progress`, and an append-only guard against truncating `course_activity`. A dedicated
restricted runtime database role and its grants are **not** created by the current schema: the
`REVOKE` examples in it are comments only. A least-privilege database role should be configured in
deployment before database-role permissions are counted as an additional protection layer. Until then,
the triggers are the protection, not the permissions.
