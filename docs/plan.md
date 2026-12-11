# Development Plan — Course Delivery & Enrollment

## 1. How the work was divided into sessions

I divided the work into six sessions. Each session built on the database structure, permissions, and workflows established in the previous one. This kept the implementation dependency-driven rather than attempting to build all features at once.

### Session 1 — Database foundation and authentication

I started by setting up the PostgreSQL schema, database connection pool, and backend entry point. I then implemented the identity and authorization layer because every protected workflow depends on knowing who the current user is and what they are allowed to do.

The work included:

- User registration, login, logout, and the current-user (who am I) flow.
- JWT verification through `requireAuth`, which reloads the active user from PostgreSQL instead of relying only on information stored in the token.
- Role-based authorization for instructor and learner operations.
- A registration policy in which public signup creates learner accounts only; instructor creation is handled through a separate protected flow.

I chose raw SQL with `pg` instead of an ORM (explained further in `decisions.md`). This made the queries and database behaviour explicit and easier for me to inspect and explain.

### Session 2 — Course and lesson APIs

Once authentication and roles were in place, I implemented the instructor workflows for managing course content.

The work included:

- Creating and editing courses.
- Publishing, archiving, and restoring courses.
- Adding, editing, reordering, and removing lessons.
- Preserving lesson history when a lesson is removed rather than physically deleting the record.
- Enforcing important lifecycle and ordering rules through database constraints and triggers.

This session established the content model used by enrollment and progress tracking. In particular, it introduced soft removal for lessons, a deferred unique constraint for lesson positions, and a trigger that prevents a course from being published when it has no active lessons.

### Session 3 — Enrollment and learner progress

After courses and lessons were available, I implemented the learner workflows and the relationship between learners and courses.

The work included:

- Learner self-enrollment in published courses.
- Instructor-led enrollment.
- A learner view listing all courses in which that learner is enrolled, together with progress.
- Lesson completion and progress updates for the relevant learner-course enrollment.

I used database triggers to control progress transitions rather than accepting an arbitrary progress status from the client. This helps prevent invalid state changes from being introduced through a direct or incorrectly formed API request.

### Session 4 — Course discovery and instructor tools

With the core course, lesson, enrollment, and progress data available, I moved on to the features that query and operate on that data.

The work included:

- Server-side course search.
- Category, status, and instructor filters.
- Sorting and pagination, including a total match count.
- Bulk enrollment from pasted or uploaded email addresses, with a separate result for each address.
- CSV export of course enrollment and learner progress.
- Lookup and dashboard endpoints.
- Activity-log and inactivity-alert routes.

I kept filtering, sorting, and pagination on the server so the application does not need to load the complete course catalogue into the browser before applying those operations.

### Session 5 — Frontend application workflows

Once the backend API contracts had taken shape, I connected the React application to the API using a configurable API base URL.

The frontend work included:

- Role-aware navigation.
- Course discovery and course detail pages.
- Learner enrollment and progress workflows.
- People and instructor-facing management screens.
- Dashboard, activity, and inactivity-alert screens.
- Shared components, page-level components, and API helper functions.

I built the frontend against the actual API workflows rather than relying on mock data for every screen. This reduced the risk of designing screens around behaviour that the backend did not support. However, the final audit showed that some frontend workflows still need further coverage.

### Session 6 — Deployment, documentation, and final audit

The final session focused on preparing the application for review and identifying gaps between the implementation and the assignment requirements.

The work included:

- Checking the backend start command and port handling for the hosting environment.
- Configuring the frontend API URL through environment variables.
- Preparing the architecture, schema, decision, plan, and AI-prompt documentation.
- Reviewing the ten required goals against the implemented backend and frontend.
- Recording incomplete workflows and deployment items that still need end-to-end verification.

The audit was important because an endpoint existing in the backend does not necessarily mean that a reviewer can complete the corresponding workflow through the user interface.

---

## 2. Build order and why I chose it

The overall implementation order was:

**Schema → Authentication and roles → Courses → Lessons → Enrollment and progress → Course search → Bulk enrollment and CSV export → Dashboard, activity, and alerts → Frontend workflows → Deployment and documentation**

I chose this order because the features have clear dependencies:

1. **Schema before application workflows:** The database structure defines the relationships and constraints used by the rest of the application.
2. **Authentication before protected features:** Course management and enrollment require a reliable user identity and role checks.
3. **Courses before lessons:** A lesson must belong to an existing course.
4. **Lessons before progress tracking:** Learner progress depends on the lessons available in an enrolled course.
5. **Enrollment and progress before reporting:** Search-related enrollment counts, dashboard breakdowns, CSV exports, and inactivity alerts depend on those records.
6. **Core backend workflows before frontend integration:** Building the UI against established API contracts reduced dependence on mock behaviour.
7. **Deployment and documentation after the main workflows:** This provided an opportunity to check the integrated application and record the actual implementation trade-offs.

I deliberately kept optional stretch features out of scope. The priority was to implement the required workflows and their important rules before adding features such as quizzes or certificates.

---

## 3. Estimates versus what actually happened

I did not maintain reliable hour-by-hour development records, so I cannot provide a defensible numerical comparison between estimated and actual hours. The comparison below is qualitative and focuses on where the work required more iteration than expected.

### Authentication and database setup required more iteration than expected

The authentication routes, role behaviour, and existing database structure had to remain consistent. A concrete issue appeared when Supabase reported missing `search_tsv` and `removed_at` columns because the live database tables were older than the schema definition.

This exposed an important database deployment detail: `CREATE TABLE IF NOT EXISTS` creates a table when it does not exist, but it does not automatically add new columns to an already existing table. The schema definition and the live database therefore needed to be reconciled.

### Course and lesson lifecycle rules needed careful handling

Course publishing, archiving, lesson ordering, soft removal, and progress history interact with one another. Implementing these as isolated route-level checks would have left room for inconsistent states.

This required additional attention to database constraints and triggers, especially for lesson ordering and the rule that a course must contain at least one active lesson before it can be published.

### Frontend integration required more work than initially expected

The backend could expose a workflow through an endpoint, but the frontend still needed the appropriate page, controls, loading and error states, and role-specific behaviour. Supporting instructor and learner experiences also meant that one application had to present different workflows without weakening server-side authorization.

### The final audit exposed gaps that endpoint-level checks would miss

The final review showed that a route being implemented is not the same as a complete user-facing feature. Some workflows were available through the API but were not fully represented or covered in the UI. This is why the remaining work is documented separately instead of treating every implemented endpoint as a completed goal.

---

## 4. What I cut or left incomplete

I did not implement optional stretch features because the required goals took priority. The final audit also identified the following limitations:

### Frontend coverage

- The dashboard course breakdown currently displays only six courses.
- The activity screen does not load older pages of activity records.
- The alerts screen loads at most 100 rows.
- The UI can still display a completion button for an archived course, even though the progress endpoint rejects completion in that state.

### Testing

- There is no comprehensive automated test suite covering every required goal, concurrency scenario, and role boundary.
- Code review and manual checks helped identify issues, but they are not a substitute for repeatable automated tests.
- Important cases such as unauthorized access, duplicate enrollment, invalid state transitions, bulk-enrollment outcomes, and concurrent lesson updates need broader automated coverage.

### Database operations

- A dedicated least-privilege runtime database role has not been configured. The grants described in the schema are comments rather than an applied and verified permission setup.
- `backend/migrations/` is missing, so a fresh migration run has not been verified.
- The live database schema and the schema definition need a repeatable migration process to prevent drift between environments.

### Deployment verification

- Deployment configuration has been prepared, but the complete production flow has not been verified end to end.
- The live frontend URL, allowed CORS origin, hosted backend, and hosted database connection need a final integrated check.
- A successful local run or an individual service starting successfully does not by itself prove that the complete deployed application works.

### Measurement and estimation

- Development hours were not tracked consistently, so the estimate-versus-actual comparison is qualitative rather than numerical.

These limitations are recorded explicitly because they affect how confidently the application can be considered complete and production-ready.

---

## 5. Final prioritization

After the implementation audit, I would prioritize the remaining work by correctness, security, and the ability of a reviewer to complete the required workflows. I would not spend the remaining time on optional features while these gaps remain.

### Priority 1 — Verify the complete deployed application

First, I would verify the live application from the browser through to the database:

- Confirm that the frontend uses the correct deployed backend URL.
- Confirm that the backend allows requests from the deployed frontend origin.
- Verify the hosted database connection and required schema.
- Test registration, login, course discovery, enrollment, lesson completion, and instructor workflows using the deployed application.
- Confirm that demo accounts and seed data are available for both roles.

**Why first:** A feature that works locally but fails in the hosted environment cannot be reliably reviewed. Deployment verification also helps distinguish application bugs from environment configuration problems.

### Priority 2 — Fix incomplete required user workflows

Next, I would address the known frontend and backend mismatches:

- Hide or disable the lesson-completion action when the course is archived.
- Make the dashboard course breakdown handle the complete result set rather than showing only six courses.
- Add pagination or another complete loading mechanism to the activity screen.
- Ensure the alerts screen can retrieve all matching records rather than stopping at 100.

**Why second:** These issues directly affect whether the required features can be used and inspected through the application, even when some backend routes already exist.

### Priority 3 — Add automated tests for critical rules and permissions

I would then add focused tests for the highest-risk behaviour:

- Learners cannot access instructor-only course-management or enrollment operations.
- Learners cannot view another learner's progress.
- Public registration cannot create an instructor account.
- Publishing a course without active lessons is rejected.
- Invalid course and learner-progress state transitions are rejected.
- Duplicate enrollment is handled safely.
- Bulk enrollment reports unknown, already-enrolled, and newly enrolled addresses separately.
- Concurrent lesson reordering does not produce duplicate positions or inconsistent ordering.
- Activity records cannot be edited or deleted through normal application operations.

**Why third:** These tests provide repeatable evidence that the rules are enforced, particularly at server and database boundaries. They are more valuable than relying only on a successful manual walkthrough.

### Priority 4 — Make database setup reproducible and safer

After the critical application paths are verified, I would:

- Add and verify the missing database migration workflow.
- Reconcile the schema definition with the deployed database.
- Configure a dedicated runtime database role with only the permissions the application needs.
- Verify the database constraints and triggers against a fresh database setup.

**Why fourth:** Reproducible setup reduces environment-specific failures and makes the project easier for another developer to run and maintain. Least-privilege access also reduces the impact of a compromised application credential.

### Priority 5 — Improve observability and polish

Finally, I would improve:

- Consistent API error responses and useful frontend error messages.
- Loading, empty, and failure states on the main pages.
- Dashboard and activity presentation.
- Documentation of deployment configuration and known limitations.

**Why fifth:** These improvements make the application easier to use and maintain, but they should follow correctness, access control, and deployment verification.

### Scope decision

I would continue to defer optional stretch features such as quizzes, certificates, discussion threads, prerequisites, video lessons, ratings, and learning paths until the required workflows are complete and verified.

The guiding principle is to make the ten required goals dependable before expanding the product. A smaller set of fully verified workflows is more valuable than additional features built on top of incomplete or untested foundations.

---

## 6. Overall reflection

The main lesson from this project was that building an application is not just a matter of implementing endpoints and screens. The data model, authorization rules, lifecycle transitions, frontend workflows, and deployment environment all have to agree.

The dependency-based build order helped establish the core system before adding reporting and instructor tools. The final audit also changed how I judged progress: I now distinguish between a feature that has a backend implementation, one that is accessible through the UI, and one that has been tested end to end.

If I continued the project, I would focus first on deployment verification, closing the known workflow gaps, and adding automated tests around authorization and state transitions. I would keep optional features deferred until those fundamentals were reliable.


This keeps the remaining effort on finishing and verifying required behaviour before anything optional.
