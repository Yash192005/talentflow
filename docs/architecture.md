# Architecture and decisions

## Scope and dependency direction

TalentFlow AI 2.0 is a multi-tenant recruitment SaaS in development. The Phase 4A job module uses the organization-scoped access and roles established in Phase 3.

```mermaid
flowchart LR
  Browser["React application"] -->|HTTP /api/v1| API["Express application"]
  API --> System["System feature service"]
  System --> Probe["Database probe interface"]
  Probe --> Mongo["Mongoose connection / MongoDB"]
  Shared["Shared Zod response contracts"] -.-> Browser
  Shared -.-> API
```

## Decision 1: modular monolith

A single API process and a single database minimize operational overhead at this scope. Feature modules own their HTTP adapters and services. System, authentication and organization modules separate HTTP transport from service decisions.

Application construction in `apps/api/src/app.ts` accepts configuration, logger, a database probe and a shutdown predicate. It never reads process environment or starts connections. `server.ts` is the composition root responsible for loading environment, opening HTTP, starting MongoDB and registering process lifecycle handlers.

Trade-off: modules share deployment and process resources. Future boundaries must be enforced in code reviews; folders alone do not provide isolation. There is no reason yet to introduce distributed transactions, queues, cache infrastructure or independently deployed services.

## Decision 2: npm workspaces and ordered builds

One lockfile and three private packages keep dependency installation and local development simple. Package imports use `@talentflow/shared` with normal package exports, not aliases into another package's source. Shared builds emit JavaScript and declaration files; API uses NodeNext ESM and web uses Vite's bundler resolution.

Root commands build shared output before typecheck, tests, development and dependent builds. The API's emitted imports are executable by Node without a TypeScript runtime. Shared contains only implemented wire contracts and their inferred types, with no Mongoose imports.

Trade-off: explicit build ordering is necessary, and small contract changes rebuild the shared package. A dedicated monorepo build system would add complexity without meaningful benefit at this size.

## Decision 3: API and browser boundary

The browser uses a small fetch client with injected fetch support, runtime Zod validation, a bounded eight-second timeout, cancellation and normalized user-facing failures. Liveness and readiness are requested independently with all-settled semantics: one failure does not erase the other result. Unmount cancels requests; aborted results cannot update the view.

Vite's development proxy forwards `/api` to the explicitly configured target. A production reverse proxy must implement equivalent routing or the web build must use a public absolute API prefix with a matching CORS origin. The system routes allow GET/HEAD/OPTIONS. Auth routes allow credentialed requests from the configured exact origins. Writes require Origin and a custom CSRF header.

Only the overview is a real frontend route. Unknown paths show the not-found page. System status is an in-page anchor, not an empty future feature. Native navigation avoids adding a routing library before there is a need. The production host needs an index.html fallback for frontend paths; API paths must retain API 404 behavior.

Trade-off: manual status checks can become stale. A timestamp and explicit refresh make that behavior visible. A data fetching library or polling may become justified as actual features grow.

## Decision 4: configuration and observability

The server validates configuration once at startup. MongoDB URI and browser origins are required; safe defaults exist for environment, port and log level. Configuration errors report field names only. The API-specific environment file is resolved relative to the module, so it works from both source and compiled startup.

The web's environment is public and build-time; the API environment remains server-only. Proxy target is a Vite server setting. Neither side reads the other's credentials. The sample files contain only local examples.

Every HTTP response gets a server-generated request UUID. Client-supplied IDs are ignored to avoid trusting unverified log correlation input. Pino writes structured JSON events containing method, status, duration and correlation ID. HTTP logs omit raw URLs, queries, headers and bodies. Database lifecycle logs use fixed event names without driver error messages or connection strings. Unknown errors are logged by safe classification, and returned as generic 500 responses. In production, resolving a failure may require an operational investigation beyond these deliberately restricted logs.

Trade-off: reduced diagnostics are intentional until a reviewed redaction and telemetry policy exists. The process uptime exposed by liveness is not a database uptime metric.

## Decision 5: availability and shutdown

The HTTP listener starts even when MongoDB is unavailable. Initial connection attempts are bounded and retried; the MongoDB driver handles subsequent recovery after an established connection. Mongoose buffering and automatic index creation are disabled. The API explicitly initializes user, session, organization and job indexes. Initialization failures hold readiness at 503 and retry after five seconds.

Readiness requires a connected driver and a successful admin ping with a 1.5-second client operation timeout. It returns 503 on disconnected state, failed ping, probe rejection or shutdown. Liveness does not query MongoDB. Expected dependency failures become explicit unavailable states, never false success.

The inspection response has `success: true` even for HTTP 503: the dependency inspection completed, and `data.status` expresses the observed state. Shared validation enforces agreement between that state and the MongoDB field. Request failures instead use the shared error envelope.

SIGINT/SIGTERM mark shutdown, reject readiness, stop accepting requests, drain active HTTP work, close MongoDB and set a process exit code. A ten-second deadline force-closes connections and exits with failure. Fatal process events use the same bounded cleanup path. Request/body limits, HTTP timeouts and Helmet are configured centrally.

Trade-off: a ping verifies connectivity, not future collection permissions or business invariants. A production ingress should configure compatible probe, drain and shutdown timeouts. Authentication, rate limiting, deployment hardening and operational SLOs are not established by Phase 1.

## Decision 6: database sessions and owner authorization

The browser receives a random opaque cookie. Each protected request checks MongoDB for an active session and an active account at the same credential version. This supports immediate logout, selective revocation and password changes across devices. Self-contained JWT access tokens could avoid a lookup, but immediate revocation would require additional shared state or acceptance of stale permissions until expiry. A refresh-token system would also add rotation and reuse handling. The trade-off here is database latency and dependence on MongoDB availability.

Authentication identifies the account. Authorization limits profile and session operations to that identity. Login grants no global hiring privileges. See [the API contract](authentication.md) and [threat model](auth-threat-model.md).

## Decision 7: browser session restoration and route gating

The authentication client accepts only a same-origin API URL and uses the browser-managed cookie. It validates response envelopes and sends the literal CSRF header on writes. The Phase 1 health client keeps its anonymous request behavior. On load and back-forward cache restoration, the browser waits for GET /auth/me before rendering protected routes. A validated HTTP 401 with `AUTH_REQUIRED` resolves to a guest session. Unexpected 401 responses and temporary service failures show a retry state. Protection for confidential data remains at the API.

The browser keeps identity in React state and form values in their mounted forms. Logout, password change, and revocation of the current session return to sign-in after the API succeeds. Redirect destinations come from an allowlist of local route patterns. Registration uses the server's generic successful response and sends users to sign-in.

## Decision 8: shared collections, scoped authorization and transaction ordering

Tenant routes carry explicit organization IDs. The server verifies the Phase 2 cookie and expected public session ID, then derives an active membership and role for that organization. Routes do not mutate the user's session to select a tenant. Compound tenant lookup indexes and owner uniqueness support the scoped service. Transactions group tenant changes and audit events, and a per-organization revision write orders concurrent mutations before authorization is rechecked. See [the organization contracts and guarantees](multi-tenancy.md).

## Decision 9: explicit workspace routes and in-memory browser state

The authenticated browser opens a workspace at `/organizations/:organizationId/:section` after fetching authorized organization details. An organization switch changes the URL. The organization detail, role, pagination, drafts, and pending operations are scoped to the session and route. Leaving that scope aborts local requests and discards late results. Server work that committed before cancellation may still take effect. No rejected write is replayed. Focus and cross-tab identity restoration use the Phase 2 session checks. A membership 404 clears the tenant view, and a 403 can trigger access revalidation before privileged content is shown again.

Workspace requests reuse the same-origin credentialed transport, session context, CSRF headers, and response-envelope validation. Organization responses use the shared schemas. The UI role matrix controls what is presented. The API independently enforces every permission.

The invitation landing route reads the same-origin fragment and removes it from the browser address. The credential stays in memory through sign-in or registration and is submitted in JSON only after explicit confirmation. Reloading after the fragment is removed requires reopening the original link. Copy links are available only from the create response. Invitations still require verified identity and delivery infrastructure for production.

## Decision 10: tenant-owned jobs and public projections

Jobs live in a shared collection keyed by organization. Internal routes mount under the verified organization router and reuse the central job read and write permissions. Updates compare the caller's version with the stored version, then increment it in the same transaction as the job change and audit event. Publishing, pausing, resuming and closing are explicit operations. A closed job remains stored for historical use.

Public career URLs use separate stable UUIDs for organizations and jobs. The development-only router independently scopes each query to an organization and PUBLISHED status, reads from the primary, and returns a public field allowlist. It applies a bounded list query and a per-process rate limit. The portal has no write credential.

Title search uses a normalized literal prefix with bounded cursor pagination. Indexes support tenant creation-time and title sorts, status-filtered creation-time order, and public publication order. See the [job model and indexes](job-management.md).

## Decision 11 — separate job and career clients

The workspace mounts Jobs under a verified membership. A change of session or route remounts the tenant view. The existing request client accepts a dedicated query object only on a canonical organization job list GET. The shared schema validates and normalizes values before URL encoding. Private details must match both selected organization and job. Aborted reads and writes cannot update another view. An aborted request may still commit on the server.

The editor keeps one in-memory snapshot scoped to the session and full path during focus-driven reauthentication. A fresh membership check gates rendering. Different sessions and paths cannot restore the snapshot. Writes lock while pending. An uncertain result triggers a new authorized read and requires explicit review. No job mutation is replayed automatically.

Career routes mount outside the authentication bootstrap. The browser fetches the public API with credentials omitted, no custom headers, no caching and redirects rejected. Runtime schemas validate public IDs and project allowed data. Content components render text nodes. Direct links need SPA fallback on the web origin, with /api routed to Express.

## Future recruitment data considerations

Before introducing recruitment data, decide and record tenant identity, membership and authorization rules. All tenant-owned queries and mutations will need server-enforced tenant scope, with tenant IDs derived from authenticated context rather than trusting client input.

Consider shared collections with compound tenant-scoped indexes versus database-per-tenant isolation based on scale and isolation requirements. Unique constraints must include tenant scope where appropriate. Background work, future integrations, logging and audit events must carry validated tenant context without disclosing applicant data. Tests must prove cross-tenant reads and writes are denied. Retention, deletion and consent policies must be decided before real candidate records are stored.

Future recruitment records will require their own organization scope, permission checks and retention policy.

## Decision 12 — Tenant-scoped recruitment records

Phase 5A introduces separate Candidate, Application and Resume metadata models. Tenant and job relationships are checked at the API and protected with compound unique indexes. The application stores the submitted contact snapshot independently from the current candidate profile. Private writes reuse the existing organization lock, permission check, session recheck and atomic audit event. Public submission uses the same write lock and rechecks published status inside the transaction, ordering submission against job closure.

A replaceable adapter stores PDF bytes outside the web root. File staging and cleanup run separately from database transactions. The transaction links the application, metadata and audit events after staging succeeds. Known rollback permits cleanup, while uncertain acknowledgement requires retaining the staged file until offline reconciliation verifies it is unreferenced. Production submissions and local resume uploads remain disabled. See [candidate management](candidate-management.md) and the [candidate threat model](candidate-threat-model.md).

## Phase 5B recruitment frontend

Recruitment routes reuse the workspace identity-and-path boundary. The authenticated client allows recruitment filters only on the canonical candidate and application listing endpoints and accepts PDF responses only on a canonical authenticated resume endpoint. Candidate and application responses are checked against the selected organization and resource. Application lists resolve job titles and candidate names with scoped detail reads for the visible page. Identity and workspace changes cancel reads and unmount forms without persisting applicant data.

The careers notice endpoint controls whether Apply is offered. The application route reuses the public job and notice contracts, then submits without cookies or private headers. The frontend clears files and input after receipt or a terminal error in the current view. Browsers download resumes through a temporary object URL, which is revoked shortly after use. No API or schema change was required.

## Phase 6A application pipeline

Recruitment pipeline routes use the existing tenant and bound-session boundary, with the candidate-management permission and a development-only gate. The application status and version remain authoritative. An application transition, its append-only history event and the corresponding organization audit event are one transaction. The existing organization write lock orders pipeline writes against job closure.

Recruiter notes use their own versions, preserve original author attribution and allow edits only by that author. A job pipeline read uses one MongoDB snapshot to return a bounded page and exact per-stage counts. Internal free text stays within the protected history and notes APIs. See [pipeline contracts and policy](recruitment-pipeline.md).
