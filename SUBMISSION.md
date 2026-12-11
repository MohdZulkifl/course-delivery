# Submission — Assignment 05: Course Delivery & Enrollment

## Links

- **GitHub repository:** https://github.com/MohdZulkifl/course-delivery
- **Live application:** https://course-delivery-tau.vercel.app/login

## Demo credentials

| Role       | Email                      | Password        |
| ---------- | -------------------------- | --------------- |
| Instructor | instructor@trainco.example | Instructor#2026 |
| Learner    | learner@trainco.example    | Learner#2026    |

The login page also has "Use instructor account" / "Use learner account" buttons that fill these in.

## Stack

| Layer    | What I used                                                | Why                                                                             |
| -------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Frontend | React + Vite + React Router, Axios                         | Fast to build, component-based, one shared API client                           |
| Backend  | Node.js + Express (ES modules)                             | Simple REST API; server enforces roles and ownership                            |
| Database | PostgreSQL (Supabase), raw SQL via `pg`, no ORM            | Constraints, triggers and views stay visible and enforce rules for every writer |
| Hosting  | Vercel (frontend) + Render (backend) + Supabase (database) | Free tiers, clean separation of client, API and data                            |

## Goal checklist

| #   | Goal                       | Status              | Notes                                                                                                                                                                                                                                                                                                                                                                            |
| --- | -------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Accounts and roles         | Done                | Email/password auth, instructor and learner roles. JWT verified in `requireAuth`, which reloads the user from PostgreSQL and rejects inactive accounts. Public signup always creates a learner; instructors are created only by an authenticated instructor. Roles are enforced on the server, not just hidden in the UI.                                                        |
| 2   | Courses                    | Done                | Create and edit with title, description and category. Archive and restore without deleting lessons or enrollment history.                                                                                                                                                                                                                                                        |
| 3   | Lessons inside courses     | Done                | Add, edit, reorder and soft-remove lessons (`removed_at`), so learner history is preserved. Reordering uses a deferred unique constraint on `(course_id, position)` so swaps are atomic.                                                                                                                                                                                         |
| 4   | Course and progress states | Done                | Draft → Published → Archived, and Not Started → In Progress → Completed. Publishing an empty course is rejected with an explanatory message. Transitions are guarded by database triggers; the client never sends a status.                                                                                                                                                      |
| 5   | Enrollment                 | Done                | Learner self-enrollment in published courses and instructor enrollment. Many-to-many, with one list of enrolled courses and progress per learner.                                                                                                                                                                                                                                |
| 6   | Finding courses            | Done                | Server-side SQL search, category/status/instructor filters, sorting (title, created date, enrollment count) and pagination with a total count. Visible statuses are decided by the verified role.                                                                                                                                                                                |
| 7   | Bulk enrollment            | Done                | Paste or upload emails; per-address result (unknown address, already enrolled, newly enrolled). CSV export of every enrolled learner's progress.                                                                                                                                                                                                                                 |
| 8   | Dashboard                  | Done, with a UI gap | Headline numbers, enrollment breakdown by course and by progress state, and an 8-week completions chart. The course breakdown currently shows only the first six courses.                                                                                                                                                                                                        |
| 9   | History you cannot rewrite | Done                | Append-only `course_activity` log written by triggers, with the actor recorded via `withActor()`. Update, delete and truncate are rejected by triggers. The activity screen does not yet load older pages.                                                                                                                                                                       |
| 10  | Inactivity alerts          | Done, with a UI gap | In Progress learners with no progress for more than 14 days appear in alerts, with a nav badge count (polled). Dismissal is tied to the enrollment's `last_progress_at`, so new progress invalidates it and a later quiet period raises a fresh alert. Alerts load at most 100 rows. The dismiss and reappear scenario was reviewed in code but not run against a test database. |

## Stretch features built

None. I put all the time into the ten required goals and their documentation, so no optional feature could take time from a required one.

## How much time did you actually spend?

<!-- FILL IN YOUR REAL NUMBER before submitting, e.g. "Approximately X hours". -->

I did not track time per session, so I will not give a made-up figure. `docs/plan.md` explains where the effort went beyond what I expected (authentication and schema iteration, the course and lesson lifecycle, and the frontend). My overall estimate is: **\_\_\_ hours**.

## What would you do next, with another 12 hours?

1. **Automated backend tests** for lifecycle rules, access control (including learner-to-learner isolation) and concurrent writes. This is the biggest gap; everything so far is code review and manual checking.
2. **Least-privilege runtime database role.** The schema's `REVOKE` examples are comments only; today the triggers are the protection, not database permissions.
3. **Fix the archived-course mismatch:** the UI can still show a "complete" button for an archived course although the progress endpoint rejects it.
4. **Finish the UI coverage:** the full dashboard breakdown, pagination for the activity log, and alerts beyond 100 rows.
5. **Add `backend/migrations/`** and verify a fresh migration run, so existing databases don't drift from `schema.sql` (this already caused a missing `search_tsv` / `removed_at` problem on Supabase).
6. **Verify deployment end to end:** hosted CORS origin, hosted database and the full dismiss/reappear alert scenario.

## What are you least happy with in this codebase, and why?

The authentication transport. I first built it with an HTTP-only cookie, which is the safer choice because injected script cannot read it. I then reversed that and moved to a bearer token in `localStorage`, because the Axios client was already built around it and cross-origin cookies between a separately hosted frontend and API would have meant rework. The result works and is simple, but any script on the page can read the token, and logout only clears the browser's copy, so a copied token stays valid for its eight-hour lifetime. Without a refresh or session system I cannot revoke it. I documented this trade-off in `docs/decisions.md` (Decision 9) rather than presenting it as a clean solution, and the first thing I would revisit is a cookie-based or session-backed flow, together with the automated tests that would catch regressions while changing it.
