# Phase 2 implementation and verification

## Outcome and scope

The development API and frontend now support authentication and account management. The Phase 1 overview sits inside the authenticated workspace. Phase 3 requires separate review.

## Verification

| Command or check                             | Observed result                                                |
| -------------------------------------------- | -------------------------------------------------------------- |
| `npm run typecheck`                          | Passed across API, web and shared                              |
| `npm run lint`                               | Passed ESLint and Prettier                                     |
| `npm run test`                               | Passed 72 tests in five files, including the 41 existing tests |
| `npm run build`                              | Passed shared, API and Vite builds                             |
| `npm start`                                  | Compiled API connected to Atlas and enabled readiness          |
| `GET /api/v1/health` and `GET /api/v1/ready` | Both HTTP 200, alive and ready                                 |
| Anonymous `GET /api/v1/auth/me`              | HTTP 401, AUTH_REQUIRED and no-store                           |
| `git check-ignore -v apps/api/.env`          | Ignored by project .gitignore                                  |

The supplied local URI contained a literal host placeholder. After validating the previous Cluster0 hostname with the configured account, the local file was corrected and an optional API DNS resolver was configured for the SRV failure identified in Phase 1.1. Atlas accepted a ping. The authenticated connection reported only readWrite on talentflow_dev. Effective privileges allowed collection and index creation, document reads, inserts, updates, deletes and collection removal. A randomly named disposable collection passed unique-index creation and CRUD and was removed. The separate Atlas control-plane restriction to Cluster0 was reported by the project owner. The connection check verifies privileges on this cluster only.

Atlas index inspection confirmed unique users.email and sessions.tokenHash, a zero-second TTL on sessions.expiresAt and the compound userId, credentialVersion, revokedAt, descending lastActivityAt index. Startup holds readiness and auth until indexes are initialized. A mocked failure verified retry and recovery.

The account flows ran on a separate ephemeral mongod. Coverage includes concurrent and repeated registration, Argon2id parameters, Unicode length, injected privileges, disabled users, cookie flags, token hashing, invalid and rotated sessions, expiry, activity coalescing, profile editing, ownership, logout, password-change races, session invalidation, CSRF, preflight, spoofed forwarding headers, rate limits, malformed input and storage unavailability. The separately authorized live Atlas account run is documented below.

## Live Atlas authentication

An explicitly authorized smoke test used one randomly named synthetic account in `talentflow_dev` on Cluster0. It started the compiled API on a temporary port with a fresh rate limiter. Health and readiness both returned HTTP 200 and the Atlas connection reported `readWrite` scoped to `talentflow_dev`.

| Flow                              | Observed result                                                                                                                                          |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration                      | HTTP 202. One user persisted with an Argon2id password hash.                                                                                             |
| Duplicate registration            | HTTP 202 with identical response data after case and whitespace normalization. The original account and hash stayed unchanged.                           |
| Successful and unsuccessful login | HTTP 200 with an HttpOnly session cookie for valid credentials. HTTP 401 with no cookie for a wrong password.                                            |
| Profile retrieval                 | HTTP 200 with the expected public user fields and current session ID.                                                                                    |
| Profile update                    | HTTP 200. A subsequent profile request and direct Atlas read confirmed the name.                                                                         |
| Session listing                   | HTTP 200. Both active sessions appeared and the current session was marked.                                                                              |
| Session revocation                | HTTP 200. The revoked cookie subsequently returned HTTP 401 while the current session still worked.                                                      |
| Password change                   | HTTP 200 and cookie cleared. Both previously active sessions and the old password returned HTTP 401. Login succeeded with the replacement password.      |
| Logout                            | HTTP 200 and cookie cleared. Replaying the old cookie returned HTTP 401.                                                                                 |
| CSRF                              | HTTP 403 for login and authenticated profile writes with a missing CSRF header, missing Origin, or foreign Origin. The saved profile remained unchanged. |

Direct Atlas reads verified the original and replacement Argon2id hashes against their synthetic passwords. Each of the four issued tokens matched exactly one stored SHA-256 digest. The inspected user and session records, JSON bodies, ordinary response headers, and captured API stdout and stderr contained no plaintext credentials or session tokens. Login delivered tokens in the intended HttpOnly `Set-Cookie` header. The JSON bodies and captured logs also contained no password hashes or token digests.

Cleanup deleted the four sessions by their synthetic owner's ID, then deleted the one exact synthetic user by ID and email. Follow-up queries found zero matching records. No unrelated records or collections were targeted.

This run verified API behavior in development over loopback HTTP against Atlas. The backend smoke run excluded browser and production HTTPS checks. Production cookie attributes remain covered by the isolated integration suite. The log check covered the API process for these requests and excluded downstream infrastructure.

## Authentication frontend

- `apps/web/src/app/app.tsx` restores the session and gates guest and protected routes. `features/auth/client.ts` validates the existing API envelopes, keeps requests same-origin and sends the existing CSRF header. It distinguishes a 401 from an unavailable service.
- `features/auth/guest.tsx` implements login and registration. `features/auth/settings.tsx` implements profile editing, password change, and session listing and revocation. `features/auth/validation.ts` mirrors existing field rules. Confirmation passwords stay local to the forms.
- `layouts/auth-layout.tsx`, `layouts/app-layout.tsx`, `components/auth-controls.tsx`, `auth.css` and `main.tsx` provide the reusable form system, brand panel, identity controls and responsive settings shell. See [the design system](DESIGN.md).
- `apps/web/test/auth.test.tsx` adds integration tests with mocked HTTP responses. `apps/web/test/app.test.tsx` retains the Phase 1 overview assertions against the overview and layout directly, since the root app now requires authentication.

### Live browser verification

The browser used the real development API and Atlas with one synthetic account. Verified protected-route redirect, registration, login, authenticated refresh, mobile navigation, persisted profile update, listing two real sessions, revocation confirmation and cancellation, password change, rejection of the old password, reauthentication, logout and blocked protected access after logout. The second session was issued by a direct API request so it would use a separate cookie. The browser performed its listing and revocation. Afterward, Atlas cleanup removed exactly one synthetic user and its three sessions. A second synthetic account was used to recheck sign-in, account settings and sign-out after the final layout changes. Cleanup removed that user and its one revoked session. Follow-up queries found zero remaining test records for either account. Both health and readiness returned HTTP 200 through Vite.

Captured login, registration and account settings at 1440 × 1000 and 320 × 820. The final settings check verified that the long read-only email wrapped and the desktop password inputs aligned. No horizontal overflow was observed at the narrow viewport. Account settings had a 305 px content viewport after the scrollbar. The browser log query returned no entries at warning or error level. Expected authentication rejections were handled by the interface. Production HTTPS, cross-browser coverage and the independent Phase 2C audit remain pending. An already-open idle view learns that the server ended its session on its next authenticated operation or session restoration. The client does not poll the server to keep sessions alive.

### Final frontend verification

| Command             | Result                                                                                |
| ------------------- | ------------------------------------------------------------------------------------- |
| `npm run typecheck` | Passed                                                                                |
| `npm run lint`      | Passed                                                                                |
| `npm run test`      | 85 passed across six files, including all 72 existing tests and 13 new frontend cases |
| `npm run build`     | Passed                                                                                |

## Backend file inventory

| Paths                                                                                                                                   | Responsibility                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `apps/api/src/modules/auth/models.ts`, `service.ts`, `routes.ts`, `validation.ts`                                                       | Persistence, credential handling, owner checks, HTTP routes, strict schemas |
| `apps/api/src/app.ts`, `server.ts`, `config/env.ts`, `database/mongo.ts`, `middleware/error-handler.ts`                                 | Composition, CORS, availability, configuration, error handling              |
| `apps/api/test/auth.test.ts`, `env.test.ts`, `mongo.test.ts`                                                                            | Isolated integration and startup regression tests                           |
| `apps/api/package.json`, `package-lock.json`, `.env.example`                                                                            | Pinned dependencies and safe configuration                                  |
| `README.md`, `docs/architecture.md`, `docs/roadmap.md`, `docs/authentication.md`, `docs/auth-threat-model.md`, `docs/phase-2-report.md` | Setup, design, API, evidence and review gates                               |

## Design and handoff

Registration accepts normalized email, full name and password. Login issues a fresh opaque cookie. MongoDB stores the session digest and account credential version. Each protected request checks both records. The extra database reads enable immediate server-side revocation without a JWT refresh protocol. Full name is editable. Email changes require a verification flow. Password changes force reauthentication across sessions. Detailed schemas, endpoint payloads, cookie flags, limits and ownership checks are in the [authentication contract](authentication.md).

Use the [setup instructions](../README.md) with Node 22.23.x or a supported 24.x version, npm ci, the API and Vite environment files, and a scoped development URI. Start with npm run dev, or use npm run build followed by npm start for the API alone. Keep credentials in the ignored API environment file. The initial isolated test run needs binary download access.

Per-process rate limiting can group proxied clients and resets on restart. Public registration remains gated on recovery, email verification, MFA, provider review, deployment hardening and abuse controls. See the [threat model](auth-threat-model.md) and [architecture](architecture.md) for deployment and future authorization decisions.

## Phase 2D security remediation

Phase 2D hardened authentication destinations, introduced server-verified session binding, classified infrastructure 401 responses separately, blocked registration in production and added a fail-closed loopback TLS proxy contract. Cross-tab notifications carry no identity or token and prompt a fresh backend check. The session cookie remains HttpOnly. Session validity is rechecked before writes to separate records and password work has a bounded in-process budget.

| Command             | Result                                                   |
| ------------------- | -------------------------------------------------------- |
| `npm run typecheck` | Passed                                                   |
| `npm run lint`      | Passed                                                   |
| `npm run test`      | 110 passed in six files, including the 85 previous tests |
| `npm run build`     | Passed                                                   |

Key implementation paths are `apps/api/src/modules/auth/routes.ts`, `service.ts`, `transport.ts` and `password-work.ts`, `apps/api/src/config/env.ts`, `apps/api/src/app.ts` and `server.ts`. Browser changes are in `apps/web/src/features/auth/client.ts` and `settings.tsx` and `apps/web/src/app/app.tsx`. Tests are in the API auth and environment suites and the web auth suite. The approved visual styling was retained.

No live database verification was run for this remediation. The [audit outcomes](phase-2-security-audit.md#phase-2d-remediation-outcomes) record all nine original severities, corrections, evidence, statuses and remaining limits. The [production edge contract](authentication.md#production-edge-contract) gives the new setup requirements. Production ingress and real browser TLS validation, distributed abuse controls, and onboarding before public registration remain review items. Phase 3 remains paused.

## Final Phase 2 browser and Atlas verification

Verified the current Phase 2D development app through the existing local API and Vite proxy. Atlas reported a single readWrite grant scoped to talentflow_dev. Both randomly named synthetic identities were absent before the run. Verification used two same-origin Chromium tabs and one additional Account B session created through the development API to give the browser a separate session to revoke.

| Check                               | Observed result                                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Registration and login              | Both synthetic accounts registered and signed in through the browser.                                                                                                                                                                                                                                                 |
| Session restoration                 | Reload restored Account A and its settings from the existing session. A second tab independently restored the same identity.                                                                                                                                                                                          |
| Account switch and stale form       | Tab 1 held an unsaved Account A name edit. Signing out and signing in as B in tab 2 caused tab 1 to discard A's form and reconcile without a manual refresh. Returning to settings displayed B's stored profile.                                                                                                      |
| Server-side stale session rejection | A separate live HTTP check paired B's authenticated cookie with A's old public session context. Profile edit, session listing, password change, revocation and logout each returned HTTP 409 with SESSION_CONTEXT_CHANGED and no Set-Cookie. This checked the server guard independently of the browser notification. |
| Database effects                    | Full user and session documents for both synthetic accounts matched before and after the rejected requests. After valid browser actions, A's name and both credential versions were unchanged. Only the intended B profile edit was persisted.                                                                        |
| Settings and revocation             | Saved B's name, listed both active B sessions, revoked the additional B session, and confirmed the current browser session remained active. Atlas later confirmed both B sessions and A's earlier session had revocation timestamps.                                                                                  |
| Logout and route protection         | Signing out of B returned both tabs to sign-in. A fresh request to account settings redirected to sign-in.                                                                                                                                                                                                            |
| Health and readiness                | Direct API and Vite proxy each returned HTTP 200 for health and readiness. Readiness reported MongoDB connected.                                                                                                                                                                                                      |
| Cleanup                             | Deleted exactly two synthetic users and three identified sessions. Follow-up Atlas reads found no matching records.                                                                                                                                                                                                   |

The browser test verified that the stale form was removed. The deliberately stale requests were made separately to the same live API, so they do not depend on winning a browser notification race. This was a development HTTP run. It did not verify production TLS, real ingress policies or other browser engines. No application code or features changed.

### Final disposition of the nine audit findings

| Finding                                   | Original severity | Status    | Final evidence and remaining work                                                                                                                                                                                               |
| ----------------------------------------- | ----------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1 · Email ownership                      | High              | Resolved  | Production registration remains blocked by the tested API gate. Development signup passed live. Email ownership verification and recovery are still required before enabling public registration.                               |
| F2 · HTTPS and ingress                    | High              | Mitigated | Isolated checks cover the loopback proxy contract and secure cookies. Real production HTTPS, trusted header rewriting, private listener reachability and cookie issuance and removal through the edge remain deployment checks. |
| F3 · Authentication destination           | Medium            | Resolved  | The client checks canonical same-origin destinations before Fetch. Isolated rejection tests passed. The default same-origin route worked in the live browser.                                                                   |
| F4 · Stale account context                | Medium            | Resolved  | Real tabs reconciled after the account switch and cleared the old draft. The separate live API check rejected five stale requests and direct Atlas comparison showed no changes.                                                |
| F5 · In-flight revocation                 | Medium            | Mitigated | Browser revocation and persisted revoked state passed. A final session validity check narrows the separate-write window. Strict transactional cancellation of already-authorized work remains deferred.                         |
| F6 · Abuse controls at ingress            | Medium            | Mitigated | Local IP throttling and bounded concurrent password work remain covered by isolated tests. Shared, account-aware controls and representative load validation remain prerequisites for public production.                        |
| F7 · Ambiguous HTTP 401                   | Low               | Resolved  | Isolated tests distinguish unexpected infrastructure responses from confirmed session expiry. The live browser exercised normal logout and protected-route restoration. An infrastructure 401 was not induced on the live run.  |
| F8 · Account discovery by timing          | Low               | Mitigated | Isolated tests verify equal one-time dummy initialization and generic errors. Residual storage timing and registration followed by login remain. No timing study was performed.                                                 |
| F9 · Deployment guidance and verification | Low               | Mitigated | Live scoped Atlas access and both probe paths succeeded. Same-origin setup and index requirements are documented. Production ingress verification and index and permission drift monitoring remain operational work.            |

The previous Phase 2D verification of 110 isolated tests, typecheck, lint and build remains recorded above. This final run adds browser, API and Atlas evidence within the authorized development scope. Phase 3 remains paused.
