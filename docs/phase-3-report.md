# Phase 3 implementation report

## Outcome

TalentFlow now supports explicit organization-scoped authorization, atomic organization and initial owner creation, team management, development invitations, and tenant audit history. The API reuses Phase 2 session binding, cookie, transport, Origin and CSRF protections. Organization pages, ownership transfer, deletion, email delivery and recruitment workflows remain outside Phase 3A.

## Design and models

Organization names may repeat and route identity uses ObjectIds. Four collections share the existing database. Memberships are unique per organization and user. A partial unique index prevents a second owner, and the API protects the initial owner from removal, role changes, and leaving. A transaction commits or rolls back initial ownership together with the organization and first audit event.

The central role policy limits ADMIN to managing and inviting the three lower roles, and protects peers and owners. Lower roles can view the organization and limited team information, and can leave. OWNER alone can assign and manage ADMIN. OWNER and ADMIN can read tenant audit events. See the [authorization matrix](authorization-matrix.md).

Every write to an existing tenant first updates its internal revision inside a snapshot transaction, then checks membership and role again before modifying scoped data. This orders concurrent membership changes against writes they authorize. An invitation claim rechecks recipient email, pending status, expiry and inviter authority, and creates or restores membership in the same transaction as consumption and auditing. No external delivery happens inside these transactions.

The [multi-tenancy API contract](multi-tenancy.md) lists all 13 endpoints, response projections, models and indexes, error semantics, session context and pagination. The [threat model](tenant-threat-model.md) describes the authorization boundary and remaining limitations.

## Verification and Atlas scope

The existing Atlas user reported only the development database readWrite role. Atlas advertised replica-set topology and logical sessions and completed a read-only snapshot transaction with majority commit settings. No grant was broadened. The previously running development watcher initialized the four empty Phase 3A collections and indexes during the source update. It was stopped and a subsequent read-only check confirmed the collections were empty. That initial verification used read-only Atlas queries after the watcher stopped. The later live run is recorded below.

The isolated suite used a one-node wiredTiger replica set with the pinned MongoDB 8.3.16 binary. Actual MongoDB validation failures proved rollback of organization creation when the owner write fails, and rollback of invitation consumption and membership creation when the acceptance audit write fails. Tests also verified concurrent writes around role removal, duplicate pending invitations, one-winner acceptance, foreign resource rejection, role boundaries, stale session context, CSRF, and the production invitation gate.

| Command             | Result                                                                                     |
| ------------------- | ------------------------------------------------------------------------------------------ |
| `npm run typecheck` | Passed all workspaces                                                                      |
| `npm run lint`      | Passed ESLint and Prettier                                                                 |
| `npm run test`      | 125 passed across seven files, including all 110 prior cases and 15 new organization cases |
| `npm run build`     | Passed shared, API and web builds                                                          |

A compiled API smoke test on a separate isolated replica set returned 200 for health and readiness, 401 for anonymous requests to both auth/me and organizations, and exited cleanly after shutdown.

Docker was unavailable on this machine. The Compose replica-set bootstrap was reviewed but not executed. The real transaction and rollback checks ran on the isolated replica set instead.

## Targeted live Atlas integration on December 20, 2026

The compiled Express API ran on a temporary loopback port against Atlas `talentflow_dev`. Five synthetic accounts registered and authenticated through the HTTP API. Tenant requests used the existing session cookie, session context header, and CSRF header. MongoDB was inspected separately from HTTP responses. The only direct fixture change before cleanup set an expiration time in the past on one invitation created for this run.

| Verification                                       | Observed API and Atlas results                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two independent organizations and initial owners   | Both creates returned HTTP 201. A committed Atlas snapshot for each contained its organization, exactly one active OWNER linked to its creator, and the initial creation audit event.                                                                                                                                                                                              |
| Development invitations and per-organization roles | Four invitations returned HTTP 201 and were accepted with HTTP 200. Atlas stored matching token digests and no raw tokens. Each acceptance moved the invitation to ACCEPTED and created one active membership with the intended role. The same account was RECRUITER in A and VIEWER in B in the list, detail responses, and stored memberships.                                   |
| Admin boundaries                                   | Peer demotion and removal both returned HTTP 403 `ROLE_FORBIDDEN`. Promotion of a lower-role member to ADMIN returned HTTP 403 `ROLE_FORBIDDEN`, and OWNER was rejected with HTTP 400 `INVALID_INPUT`.                                                                                                                                                                             |
| Cross-tenant isolation                             | A's owner received HTTP 404 for B's detail, roster, invitation and audit lists, and for a settings write to B. A foreign membership ID and a foreign invitation ID also returned HTTP 404 on tenant-authorized routes.                                                                                                                                                             |
| Membership revocation                              | An admin's settings update, role change, and subsequent removal all returned HTTP 200. Atlas stored the new name, new role, and then REMOVED membership status. The removed member's existing session received HTTP 404 for reads and writes in A, A disappeared from its organization list, and the session retained VIEWER access in B.                                          |
| Expired and replayed invitations                   | The recipient retried an already accepted invitation after removal, and another recipient tried a pending invitation whose expiration was set in the past. Both returned HTTP 404 `INVITATION_UNAVAILABLE`. Neither created or restored a membership.                                                                                                                              |
| Audit scope and integrity of rejected operations   | The scoped audit endpoints returned exactly the 10 events for A and 4 events for B found in Atlas. Tenant, actor, action, target and request ID matched each expected success, and stored events had timestamps. Scoped before-and-after comparisons of all four tenant collections showed no changes from denied requests, including no revision increments or additional events. |
| Health and readiness                               | Both endpoints returned HTTP 200 before and after the tenant operations. Readiness reported MongoDB connected.                                                                                                                                                                                                                                                                     |

Cleanup committed in a separate Atlas transaction and a follow-up count found zero scoped records. It removed 5 synthetic users, 5 sessions, 2 organizations, 6 memberships, 5 invitations, and 14 audit events. Cleanup matched the generated identities, organization IDs, and related records. The run used the existing development grant.

This run verified the successful transaction outcome in Atlas. Forced rollback and concurrent acceptance remain covered by the isolated replica-set suite. The live expiry check used an explicitly backdated disposable invitation. Production invitation delivery and verified email identity remain prerequisites for enabling invitations in production.

## File inventory

| Path                                                                                                                                           | Responsibility                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `apps/api/src/modules/organizations/models.ts`                                                                                                 | Four Mongoose models and index initialization                                                  |
| `apps/api/src/modules/organizations/scope.ts`, `policy.ts`                                                                                     | Active membership lookup, scoped transaction ordering, permission policy and audit persistence |
| `apps/api/src/modules/organizations/service.ts`, `invitations.ts`                                                                              | Organization, team, invitation and audit workflows                                             |
| `apps/api/src/modules/organizations/routes.ts`, `validation.ts`                                                                                | Route-local tenant context and strict request validation                                       |
| `apps/api/src/modules/auth/session-context.ts`, `routes.ts`, `apps/api/src/lib/api-response.ts`                                                | Reusable Phase 2 session binding and common success envelope                                   |
| `apps/api/src/app.ts`, `server.ts`                                                                                                             | HTTP security policies, route registration and startup indexes                                 |
| `packages/shared/src/organizations.ts`, `index.ts`                                                                                             | Public organization response schemas and role vocabulary                                       |
| `apps/api/test/organizations.test.ts`                                                                                                          | Isolated replica-set integration tests                                                         |
| `compose.yaml`, `.env.example`                                                                                                                 | Single-node local replica-set setup                                                            |
| `README.md`, `docs/architecture.md`, `docs/roadmap.md`, `docs/multi-tenancy.md`, `docs/authorization-matrix.md`, `docs/tenant-threat-model.md` | Setup, contracts, decisions and security boundaries                                            |

## Phase 3A handoff and limits

After approval, use the existing same-origin API client conventions and send the public session ID header from /auth/me. Navigate by organization ID and keep route and cache state scoped to that ID. Render controls from the returned role with the server retaining authorization. Handle 404 without revealing whether a resource exists, 409 stale session by restoring identity without replaying a write, and 503 with recovery feedback. Follow nextCursor without sharing it across tenants or lists. The invitation landing page can move the fragment token into the POST body and clear it from the address bar before sending analytics or navigating. Display the copy link only on creation and do not imply email was sent.

The per-organization revision serializes writes and may become a contention point. A request already authorized by the session or read middleware may finish during a concurrent revocation. This release does not add verified email identity, a production invitation feature, tamper-proof audit storage, or tenant-specific deployment quotas. Production rollout needs the existing Phase 2 ingress controls, replica-set operational validation and authorization review.

## Phase 3B workspace frontend

| Screen                        | Route                                        | API integration                                                                                                                                       |
| ----------------------------- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry and workspace directory | `/`, `/organizations`                        | List authorized organizations and follow the membership cursor. Entry routes zero memberships to setup and a single membership to its overview.       |
| Workspace setup               | `/onboarding`                                | Create an organization and open its verified overview. An invitation link can also be entered here.                                                   |
| Overview and switcher         | `/organizations/:organizationId/overview`    | Retrieve organization details and the caller's role. The switcher loads the authorized workspace list and changes the URL.                            |
| Team                          | `/organizations/:organizationId/team`        | List roster, change a permitted member role, remove a permitted member, and leave as a non-owner.                                                     |
| Invitations                   | `/organizations/:organizationId/invitations` | List, generate and copy, and revoke invitations under the development policy.                                                                         |
| Accept invitation             | `/invitations/accept`                        | Remove the fragment from the address, retain it in memory through authentication, and POST the token to the selected organization after confirmation. |
| Organization settings         | `/organizations/:organizationId/settings`    | Read organization name, save a rename, and leave if eligible.                                                                                         |
| Audit history                 | `/organizations/:organizationId/audit`       | List scoped audit events and follow the event cursor. Display recorded actor and target identifiers and the request ID.                               |
| Account and system            | `/settings/account`, `/system`               | Existing account management and session actions, health and readiness probes.                                                                         |

Workspace requests carry the Phase 2 public session context and use the canonical same-origin transport, HttpOnly cookie, and CSRF header on writes. Successful responses are validated against shared contracts. Routes remount organization-scoped state when the session or selected workspace changes. Pending reads and write responses from a previous scope are discarded and rejected writes are never replayed. An inaccessible membership clears the tenant view. The server authorizes each operation.

### Files and design

- `apps/web/src/features/workspace/` contains the contract client, route and invitation parser, workspace navigation, state helpers, entry and tenant screens, and reusable controls.
- `apps/web/src/app/app.tsx`, `layouts/app-layout.tsx` and `features/auth/{client.ts,guest.tsx}` integrate the workspace shell, safe deep links, and invitation sign-in flow.
- `apps/web/src/workspace.css` and `main.tsx` extend the established navy, blue, teal and neutral palette with setup panels, a compact workspace switcher, responsive tables, and account-style settings.
- `apps/web/test/workspace.test.tsx` adds behavior tests. `auth.test.tsx` reflects the new authenticated entry screen, and `setup.ts` supplies a native-dialog test shim for jsdom.

### Automated and browser verification

| Check               | Result                                                                                  |
| ------------------- | --------------------------------------------------------------------------------------- |
| `npm run typecheck` | Passed all workspaces                                                                   |
| `npm run lint`      | Passed ESLint and Prettier                                                              |
| `npm run test`      | 138 passed across eight files, including all 125 prior tests and 13 new workspace tests |
| `npm run build`     | Passed shared, API and web builds                                                       |

The final Chrome run served the compiled frontend and API from one loopback origin connected to development Atlas `talentflow_dev`. It registered and signed in two synthetic users, created two organizations, switched between them, copied and accepted real invitations on mobile, and exercised registration through a guest invitation. A recipient had different organization roles. The browser hid privileged navigation and presented access denied on a restricted deep link.

A role change and rename appeared in the browser and in persisted tenant state and audit records. A delayed response from the previous workspace did not repopulate the selected workspace after a switch. Removing the test member blocked subsequent access to that organization without changing access to the other organization. The member then left the other workspace through the UI. Logout protected subsequent deep links. Health and readiness both returned HTTP 200, and readiness reported an active MongoDB connection.

Chrome at 1440 × 960 and 320 × 800 was used for the final screenshots. The run checked horizontal overflow on every capture and used Enter to open the workspace switcher. Browser checks found no uncaught page exceptions or unexpected HTTP error responses. Cleanup deleted 2 users, 2 sessions, 2 organizations, 4 memberships, 2 invitations, and 10 audit events in a scoped Atlas transaction. Follow-up checks found zero matching records. Screenshots omit invitation credentials.

### Screenshots

| Screen                | Desktop                                                 | Mobile                                                |
| --------------------- | ------------------------------------------------------- | ----------------------------------------------------- |
| Workspace setup       | [Desktop](screenshots/phase-3b/desktop-onboarding.png)  | [Mobile](screenshots/phase-3b/mobile-onboarding.png)  |
| Workspace overview    | [Desktop](screenshots/phase-3b/desktop-overview.png)    | [Mobile](screenshots/phase-3b/mobile-overview.png)    |
| Workspace switcher    | [Desktop](screenshots/phase-3b/desktop-switcher.png)    | [Mobile](screenshots/phase-3b/mobile-switcher.png)    |
| Team management       | [Desktop](screenshots/phase-3b/desktop-team.png)        | [Mobile](screenshots/phase-3b/mobile-team.png)        |
| Invitations           | [Desktop](screenshots/phase-3b/desktop-invitations.png) | [Mobile](screenshots/phase-3b/mobile-invitations.png) |
| Organization settings | [Desktop](screenshots/phase-3b/desktop-settings.png)    | [Mobile](screenshots/phase-3b/mobile-settings.png)    |
| Audit history         | [Desktop](screenshots/phase-3b/desktop-audit.png)       | [Mobile](screenshots/phase-3b/mobile-audit.png)       |

Production invitations still require verified email identity, delivery, and abuse review. Reloading the scrubbed invitation page requires reopening the original link. Cancellation prevents obsolete browser updates, while a request already accepted by the server can still commit. Revocations are reflected on subsequent requests or session revalidation. Desktop and mobile-sized evidence came from Chromium. Human visual and functional review is next.

## Phase 3D security remediation

The installed versions are Mongoose **9.13.6** and MongoDB Node.js driver **7.9.1**. Starting with driver 7.8, the previous client timeout option became a no-op. The 7.9.1 session constructor does not use the old default session timeout to bound the convenient transaction helper. The replacement uses the installed driver's Core API and documented per-stage limits. No dependency change was needed. [Mongoose 9.13.6 release](https://github.com/Automattic/mongoose/releases/tag/9.13.6) · [Mongoose transaction guide](https://mongoosejs.com/docs/transactions.html) · [MongoDB driver releases](https://www.mongodb.com/docs/drivers/node/current/reference/release-notes/) · [MongoDB execution timeout guidance](https://www.mongodb.com/docs/drivers/node/current/connect/connection-options/csot/) · [MongoDB Core API](https://www.mongodb.com/docs/drivers/node/current/crud/transactions/)

| Transaction or transport stage     | Behavior                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work before commit                 | An eight-second monotonic budget includes a reserved 1.5-second commit window. Each tenant transaction command uses the smaller of two seconds and the remaining work time. A work deadline stops further work and commit admission. The application explicitly aborts before returning HTTP 503 `TENANT_TRANSACTION_DEADLINE`. Earlier writes remain uncommitted.                 |
| Transient operations before commit | Retry no more than three attempts, including the first, within the same budget. Retry only errors labeled `TransientTransactionError` before commit. Each attempt re-enters tenant authorization and writes from a fresh snapshot. Exhaustion returns HTTP 503 `TENANT_TRANSACTION_RETRIES_EXHAUSTED` with a known no-commit outcome.                                              |
| Commit                             | Start commit only after the fresh account/session check and within the admission budget. The server gets a 1.5-second execution limit and majority acknowledgement wait limit. If the driver confirms success, return it. A rejected commit call returns HTTP 503 `TENANT_COMMIT_UNKNOWN`. The application performs no transaction-body replay or commit retry after that handoff. |
| Network and readiness              | The driver uses five-second server selection, connect and socket limits and a 1.5-second pool wait. The readiness ping has a real 1.5-second abort signal. Transport stages and transaction cleanup can extend elapsed response time beyond the commit-admission budget.                                                                                                           |
| Workspace frontend                 | Tenant writes allow up to 25 seconds for the HTTP response. Unknown server outcomes, gateway errors, and missing or unreadable write responses prompt the user to check current workspace state before submitting again. No mutation is replayed automatically.                                                                                                                    |

The browser obtains identity from the current HttpOnly cookie via `/auth/me` after login completion. A generation guard discards obsolete identity reads. This covers both a late login response that leaves the newer cookie intact and one that changes the cookie again. A confirmed session loss clears previously authenticated invitation state. First-time guest invite acceptance still works.

Tenant writes now check the actor account and session on the primary immediately before commit. In the controlled pre-admission case, logout led to HTTP 401 and the workspace change and audit event rolled back. An already admitted commit could complete after logout. The old session then received HTTP 401 and a replacement cookie paired with the old public context received HTTP 409. The application does not promise cancellation after commit admission.

| Check               | Phase 3D result                                              |
| ------------------- | ------------------------------------------------------------ |
| `npm run typecheck` | Passed across workspaces                                     |
| `npm run lint`      | Passed ESLint and Prettier                                   |
| `npm run test`      | 150 passed across eight files, retaining all 138 prior tests |
| `npm run build`     | Passed shared, API and web builds                            |
| `npm audit`         | Zero known vulnerabilities reported                          |

The new tests use the installed driver and an isolated replica set for delayed writes, explicit rollback, timeout propagation, retry limits, a committed transaction with uncertain acknowledgement, and controlled revocation orderings. Frontend tests use deterministic response and cookie fixtures. No live Atlas records were modified. See the [finding-by-finding status](phase-3-security-audit.md#phase-3d-remediation-and-gate-status) and [tenant threat model](tenant-threat-model.md#phase-3d-write-and-identity-boundaries). The remediation is ready for human review before Phase 4 development.
