# Phase 4 job management report

## Phase 4A backend implementation

Added a Job model, shared runtime contracts, and five tenant-protected job endpoints. Owners, admins and recruiters can create drafts and edit, publish, pause, resume or close a job. Hiring managers and viewers can read jobs. The backend validates publication separately from draft save and requires an explicit version for edits and transitions. Each accepted mutation shares its transaction with the audit event. The existing workspace audit view recognizes the new event labels.

The read-only development careers API uses independent stable public UUIDs and an explicit allowlist. Only published jobs are selected. Pausing or closing a job removes it from subsequent public reads. The API blocks public career requests in production.

See [job management](job-management.md) for the full model, index inventory, route contracts, lifecycle table, validation rules, listing semantics, and public projections. The [authorization matrix](authorization-matrix.md) records the role boundaries.

## Files and decisions

| Files                                                                                                  | Responsibility                                                                     |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `apps/api/src/modules/jobs/models.ts`, `pagination.ts`                                                 | Job model, scoped indexes, stable cursor pagination                                |
| `apps/api/src/modules/jobs/service.ts`, `routes.ts`, `careers.ts`                                      | Tenant operations, lifecycle and version rules, public read projections            |
| `apps/api/src/modules/organizations/{models,policy,routes,service}.ts`, `apps/api/src/{app,server}.ts` | Organization public UUIDs, permissions, route composition and index initialization |
| `packages/shared/src/{jobs,organizations,index}.ts`                                                    | API contracts, public UUID validation and job audit events                         |
| `apps/web/src/features/workspace/workspace-pages.tsx`                                                  | Labels for job events in the existing audit history                                |
| `apps/api/test/jobs.test.ts`                                                                           | Isolated replica-set and HTTP integration tests                                    |
| `README.md`, `docs/{architecture,roadmap,authorization-matrix,job-management}.md`                      | Setup, API and architecture documentation                                          |

Jobs are retained after closure and are immutable once closed. Job content uses strict plain-text fields and bounded lists. Index-backed creation and title ordering were chosen for the existing app scale. Other filters and data-volume behavior should be measured before a public rollout.

## Verification

Initial Phase 4A verification used an isolated wiredTiger replica set. The integration suite verified draft validation, filtering, cursor ordering, lifecycle and terminal state, all five roles, unauthorized and cross-tenant access, revoked membership, stale version conflicts, old-organization public ID assignment, audit rollback, uncertain commit handling, public visibility, safe response projection, the production gate and rate limiting. The subsequent live run is recorded below.

| Verification                                       | Observed result                                                                                                                             |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`                                | Passed across all workspaces                                                                                                                |
| `npm run lint`                                     | Passed ESLint and Prettier                                                                                                                  |
| `npm run test`                                     | 168 passed across nine files, including all 150 prior tests and 18 new job integration tests                                                |
| `npm run build`                                    | Shared, API and web builds passed                                                                                                           |
| Compiled API smoke on a fresh isolated replica set | Health and readiness HTTP 200. Registration, login, organization creation, draft creation, publication and anonymous career listing passed. |

## Live development Atlas integration on December 20, 2026

The compiled API ran on a temporary loopback port against Atlas `talentflow_dev`. It registered and signed in four synthetic users, created two organizations, and added a hiring manager and viewer through the development invitation flow. Preflight found and initialized the missing Jobs collection with its five Phase 4A indexes and the organization public-ID index. Those schema changes remain in the development database. No grants were changed.

| Check                                 | Observed result                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draft creation and edit               | Create returned HTTP 201 with DRAFT and version 1. Edit returned HTTP 200 with version 2. Atlas held the normalized skills and updated content.                                                                                                                                                                                                                                                                |
| Incomplete draft and stale version    | Publishing the incomplete draft returned HTTP 422 `JOB_PUBLICATION_REQUIREMENTS`. Editing with version 1 after the successful edit returned HTTP 409 `JOB_VERSION_CONFLICT`.                                                                                                                                                                                                                                   |
| Publish, pause, resume, and close     | Each valid transition returned HTTP 200 and advanced the stored version, reaching version 6 on closure. Resuming preserved the original publication timestamp. Closure stored `closedAt`.                                                                                                                                                                                                                      |
| Anonymous career reads                | The listing included the published job without credentials. Anonymous detail returned the public field projection. Draft and paused jobs were absent, resumption restored visibility, and closure removed it again. Detail for each hidden state returned HTTP 404.                                                                                                                                            |
| Closed jobs                           | All four lifecycle actions returned HTTP 409 `INVALID_JOB_TRANSITION` after closure. A closed-job edit returned HTTP 409 `JOB_CLOSED`.                                                                                                                                                                                                                                                                         |
| Cross-tenant access                   | Owner A received HTTP 404 for reads, edits, and transitions against B's job, both through B's organization URL and when using B's job ID under A's organization. B's published job was visible under B's public URL and returned HTTP 404 under A's public URL.                                                                                                                                                |
| Hiring manager and viewer permissions | Both roles could list jobs and read a draft. Both received HTTP 403 `ORGANIZATION_FORBIDDEN` for creation, editing, and attempting to publish an otherwise valid draft.                                                                                                                                                                                                                                        |
| Filters and pagination                | Literal title prefix, normalized department, status, employment type, and workplace filters returned the expected items. Equal titles paginated with the ObjectId tie-breaker. Anonymous pages followed publication order and public-ID tie-breaker. Changed sort order and cross-organization cursor reuse returned HTTP 400 `INVALID_JOB_CURSOR`. A page size of 51 returned HTTP 400.                       |
| Auditing and rejection consistency    | Both audit endpoints matched their Atlas records and the expected tenant, actor, action, target, and request ID. Organization A recorded 15 events, including 10 job events. Organization B recorded 3 events, including 2 job events. Direct before-and-after Atlas comparisons of organizations, jobs, memberships, invitations, and audit records showed no changes around any of the 26 rejected requests. |
| Health and readiness                  | Both returned HTTP 200 before and after the mutations. Readiness reported MongoDB connected.                                                                                                                                                                                                                                                                                                                   |

Scoped cleanup committed in a separate Atlas transaction. It removed **38 disposable records** comprising 4 users, 4 sessions, 2 organizations, 4 memberships, 2 invitations, 4 jobs, and 18 audit events. Follow-up queries found zero matching records. Cleanup used the generated identities and organization IDs, checked related records against those identities before deletion, and left the initialized schema in place.

The live run exercised sequential requests in the development deployment. Delayed operations, competing transactions, injected audit failures, and uncertain commit outcomes remain covered by isolated tests. This run did not assess production ingress, workload capacity, or production public access.

## Phase 4B frontend

The workspace now exposes Jobs for each active membership. Owners, admins and recruiters can create, edit and transition postings. Hiring managers and viewers see read-only pages. The server still checks membership and permissions for each request. The backend, database schema and shared contracts were unchanged. See [browser routes and API mapping](job-management.md#phase-4b-browser-routes).

- The directory requests ten records per page. Prefix search, exact department, employment, workplace, status, sort field and direction go to the API. Search and Reset discard the previous cursor chain.
- A title alone saves a draft. The editor covers all authored fields. Saving returns to detail. A separate confirmed action publishes the saved version. Confirmation dialogs focus Cancel and explain the effect of each transition.
- Edits retain the version loaded with the form. Conflicts preserve unsaved values, block resubmission and offer current saved content and a deliberate reload. During a same-session focus check a path-bound in-memory copy protects local edits. Changing tenant, session or route prevents reuse.
- An unknown result locks further writes in that view. Detail and edit request the latest record. Creation checks the five newest postings and links to the directory. The client never automatically replays the write or infers that matching titles prove success.
- The portal uses public UUIDs and an anonymous, schema-validated API request without cookies or auth headers. It bypasses session restoration. Only public content is displayed.

### File inventory

| Paths                                                                                              | Changes                                                                              |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| apps/web/src/app/app.tsx, main.tsx, auth.css, jobs.css                                             | Public entry, editor snapshot lifecycle, brand selectors and responsive styles       |
| apps/web/src/features/auth/client.ts                                                               | Validated list queries for the canonical organization jobs GET                       |
| apps/web/src/features/workspace/{routes.ts,tenant.tsx}                                             | Allowlisted nested routes, navigation, role and session context                      |
| apps/web/src/features/jobs/{client.ts,read.tsx,labels.ts}                                          | Scoped API, cancellable reads, cursor navigation and presentation helpers            |
| apps/web/src/features/jobs/{jobs.tsx,directory.tsx,editor.tsx,values.ts,content.tsx,careers.tsx}   | Lifecycle, listings, form conversion and validation, job detail and anonymous portal |
| apps/web/test/jobs.test.tsx                                                                        | Frontend regression tests with isolated HTTP fixtures                                |
| README.md, docs/{DESIGN,architecture,job-management,phase-4-report}.md, docs/screenshots/phase-4b/ | Setup, decisions, contracts, verification and twelve captures                        |

### Phase 4B quality checks

The workspace typecheck, lint (ESLint and Prettier) and build passed. The test run passed 185 tests across ten files, including all 168 existing tests and 17 new frontend cases. These cover directory state, filters, cursors, partial drafts, validation, versioned saves, focus restoration, lifecycle confirmation, conflicts, unknown outcomes, role boundaries, stale loads, revoked membership, response scope and anonymous career pages.

### Chrome and development Atlas verification

On December 20, 2026, headless Chrome ran the compiled frontend and API on one temporary loopback origin connected to Atlas talentflow_dev. The harness used the API for synthetic registration, organization creation, viewer invitation and acceptance, ten supporting postings and a competing publication. Both users signed in via the UI. Anonymous reads used a separate browser context.

| Checks                                                    | Evidence from the completed run                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–3. Create, edit and publish                             | A draft saved at version 1. Editing the posting, skills, experience and salary produced version 2. Explicit publication set PUBLISHED.                                                                                                                                                                   |
| 4–5. Anonymous portal                                     | The published title appeared under the correct public organization. Its link opened the public job URL and description.                                                                                                                                                                                  |
| 6–10. Pause, visibility, resume, close and terminal state | Pause hid the listing and returned HTTP 404 for the public detail. Resume restored detail. Close returned the public detail to 404. The closed private view had no edit, public job or transition actions. The harness checked stored status after each transition and Cancel focus in all four dialogs. |
| 11. Filter and pagination                                 | The second page contained the eleventh record. Searching by title prefix and CLOSED from that page returned the expected single job.                                                                                                                                                                     |
| 12. Read-only user                                        | The viewer could open the directory and draft. No create, edit or lifecycle action appeared. Hiring manager coverage is automated.                                                                                                                                                                       |
| 13. Stale version                                         | A separate authenticated publication advanced the draft while the browser was editing. PATCH returned HTTP 409. The browser retained the local revision, fetched the latest job and Atlas retained the original title.                                                                                   |
| 14. Tenant switch                                         | Switching to the second organization showed an empty Jobs directory. The prior draft was absent and Atlas had zero jobs for the new scope.                                                                                                                                                               |
| 15. Authentication                                        | Sign-out returned to login. A direct attempt to revisit the job required login. Health and readiness both returned HTTP 200.                                                                                                                                                                             |

The final run had zero uncaught page errors. All six pages measured zero document-width overflow at 1440×960, 390×844 and 320×720. Mobile-width interactions included form submission, lifecycle controls and pagination. Earlier harness runs stopped on a selector matching a metadata tag and a wrong competing-write setup path. Each run performed scoped transactional cleanup and checked for zero remaining matches. The final run removed 2 users, 2 sessions, 2 organizations, 3 memberships, 1 invitation, 11 jobs and 24 audit records (45 total).

### Phase 4B screenshots

| Page            | Desktop                                                | Mobile                                               |
| --------------- | ------------------------------------------------------ | ---------------------------------------------------- |
| Job directory   | [Desktop](screenshots/phase-4b/directory-desktop.png)  | [Mobile](screenshots/phase-4b/directory-mobile.png)  |
| Create job      | [Desktop](screenshots/phase-4b/create-desktop.png)     | [Mobile](screenshots/phase-4b/create-mobile.png)     |
| Private details | [Desktop](screenshots/phase-4b/details-desktop.png)    | [Mobile](screenshots/phase-4b/details-mobile.png)    |
| Edit job        | [Desktop](screenshots/phase-4b/edit-desktop.png)       | [Mobile](screenshots/phase-4b/edit-mobile.png)       |
| Career listing  | [Desktop](screenshots/phase-4b/careers-desktop.png)    | [Mobile](screenshots/phase-4b/careers-mobile.png)    |
| Public details  | [Desktop](screenshots/phase-4b/public-job-desktop.png) | [Mobile](screenshots/phase-4b/public-job-mobile.png) |

### Limitations

Production careers remain disabled. The live run covered development Chrome viewport emulation, without physical devices, other browser engines, a screen-reader audit or a load test. The public page did not have enough live postings for a second page. Public pagination, interrupted writes and uncertain outcomes use automated fixtures. Cursor pages can change across edits. A delayed commit can land after a read-back. Unsaved edits are memory-only and can be lost on navigation or a full reload. Live postings already open in other tabs require a fresh read to reflect changes. No application, upload, pipeline, interview or AI feature was added.

## Phase 4D remediation and readiness

Phase 4D addresses the three actionable findings in the [Phase 4 security audit](phase-4-security-audit.md#phase-4d-remediation). The editor preserves incomplete numeric text for validation and sends null only for intentional clears. The uncertain-create flag is scoped by account and workspace and persists through authenticated navigation and same-tab reloads. A successful read-back and explicit confirmation are required before another create. Accessible names come from the visible brand and workspace labels.

The audit addendum records root causes, changed files, regression evidence and remaining limits. Reconciliation remains advisory because the API does not provide an operation identifier or idempotent retry contract. Production public careers remain gated. The readiness decision applies to development and is subject to human approval before Phase 5.

**Development readiness: APPROVED, pending human approval to start Phase 5.** Typecheck, lint, the production build and all 197 automated tests passed, including 12 new regressions. npm audit found zero known advisories. Chrome reproduced the Phase 4C failures and verified the corrections against synthetic responses. The production careers gate remains in effect.
