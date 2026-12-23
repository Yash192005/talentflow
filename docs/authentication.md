# Authentication API · Phase 2B

This development API uses the same origin as the web workspace. Mount the API behind the web host at `/api/v1`. In development, Vite proxies that prefix. Use the exact browser origin configured in `WEB_ORIGIN`, including the port. A browser opened at 127.0.0.1 and one at localhost have different origins and cookie jars.

## HTTP contract

All routes below use the prefix `/api/v1/auth`. Send JSON with exactly the listed keys. Browser requests use same-origin credentials. Every POST, PATCH and DELETE requires an exact allowed Origin and the literal header `X-TalentFlow-CSRF: 1`, including login, registration and logout. Browsers send Origin automatically on these writes. Use HTTPS in production. Logout and DELETE accept an empty body. Profile update, password change, logout, session listing, and session revocation also require `X-TalentFlow-Session` set to the public `sessionId` from GET /me or login. The server checks it against the cookie-authenticated session before running the operation. This ID cannot authenticate a request. A missing or mismatched value on an otherwise authenticated request returns 409 SESSION_CONTEXT_CHANGED. Refresh the identity and let the user review the form before submitting again.

| Method | Path                 | Input                               | Success data                                            |
| ------ | -------------------- | ----------------------------------- | ------------------------------------------------------- |
| POST   | /register            | fullName, email, password           | 202 message, identical on duplicate. Sign in separately |
| POST   | /login               | email, password                     | 200 user, sessionId and Set-Cookie                      |
| GET    | /me                  | session cookie                      | 200 user, sessionId                                     |
| PATCH  | /me                  | fullName                            | 200 user                                                |
| POST   | /change-password     | currentPassword, newPassword        | 200 reauthenticate true, cookie cleared                 |
| POST   | /logout              | empty                               | 200 revoked true, cookie cleared                        |
| GET    | /sessions            | session cookie                      | 200 sessions array                                      |
| DELETE | /sessions/:sessionId | 24 lowercase hexadecimal characters | 200 revoked true, current cookie cleared if applicable  |

Registration and login are anonymous. Production registration is disabled and returns 403 REGISTRATION_DISABLED. Development retains the register-then-sign-in workflow. Success responses contain `success: true`, `data` and `meta.requestId`. A public user contains id, fullName and email. A session summary contains id, current, createdAt, lastActivityAt and expiresAt. Dates are UTC ISO strings. All auth responses set Cache-Control to no-store. The current session ID identifies a record. Only the cookie authenticates requests.

Failures use the Phase 1 error envelope with a stable code, message and request ID. Invalid fields, malformed JSON, invalid IDs and password reuse return 400. Invalid credentials or a missing, disabled, revoked or expired identity return 401. A wrong current password, forbidden origin or failed CSRF check returns 403. A missing, foreign or inactive revocation target returns 404. Body size and content type failures return 413 and 415. Rate limits return 429. Unavailable storage returns 503. Treat a protected-route 401 as a signed-out state only when the validated API envelope has AUTH_REQUIRED. An ambiguous 401 requires revalidation and a service error if identity cannot be confirmed. A 503 calls for retry. Never log a request body or the Cookie and Set-Cookie headers.

## Identity and password storage

The users collection uses ObjectId, trimmed fullName (1–120 UTF-16 units, control characters excluded), lowercased and trimmed email (up to 254 characters), passwordHash, active/disabled status, credentialVersion and creation/update timestamps. The unique email index resolves concurrent registrations. A duplicate leaves the original account intact. Strict validation rejects extra fields including privileges. Account edits currently allow fullName only. Changing an email requires a future verification flow.

New passwords accept 15–128 Unicode code points including spaces, with no trimming, normalization or silent truncation. Malformed surrogate sequences are rejected. Argon2id uses a per-password random salt, 19 MiB of memory, two iterations and parallelism one. The encoded digest records parameters. Unknown users incur a dummy Argon2 verification. Disabled accounts and invalid credentials share a response. Password changes verify the current secret and atomically replace the hash and increment credentialVersion, conditional on the old version. A session with an earlier version immediately fails authentication even when a simultaneous login finishes later.

## Session lifecycle

Login revokes any presented session and creates a new ObjectId plus 32 random bytes encoded as base64url. MongoDB stores the SHA-256 digest under a unique tokenHash index. The sessions collection also stores userId, credentialVersion, createdAt, lastActivityAt, expiresAt and nullable revokedAt. A compound index on userId, credentialVersion, revokedAt and descending lastActivityAt supports listing. No device identifiers are collected.

Every authenticated request checks the token digest, revocation, absolute deadline, idle cutoff, active account and matching credential version. Session management filters by the caller's user ID and version. Logout and explicit revocation timestamp the selected record. The expiresAt TTL index removes records asynchronously at absolute expiry. Idle and invalidated sessions may remain stored until then. Authentication rejects them immediately on the next check. Profile changes, password changes and revocation of a different session recheck the actor immediately before their persistence step. Logout and self-revocation condition their write on the session still being valid. There is a remaining interval between a final session check and a write to a different record.

`SESSION_IDLE_MINUTES` defaults to 30 (1–1440). `SESSION_ABSOLUTE_HOURS` defaults to 12 (1–720). Activity updates use a monotonic maximum after the shorter of one minute or 10% of the idle interval. This can expire a session up to one update interval early. The absolute expiry is stored at creation.

The development cookie is `tf_session`. Production uses `__Host-tf_session` with Secure. Both are host-only, HttpOnly, SameSite=Lax, Path=/ and expire at the absolute deadline. Use a dedicated host with HTTPS. The UI restores identity via GET /me, keeps the cookie browser-managed, and supports password managers and pasting.

## Production edge contract

Set NODE_ENV to production, WEB_ORIGIN to one exact HTTPS origin and PRODUCTION_TLS_PROXY_IP to 127.0.0.1. Development and test modes accept loopback web origins only. The API binds loopback, so the same-host reverse proxy must preserve the public Host and overwrite X-Forwarded-Proto with the actual TLS scheme. Production auth requires the configured socket peer, matching Host and a single HTTPS assertion. Do not permit untrusted clients or services to reach the loopback listener, and do not forward unauthenticated public HTTP to it. Express trust proxy remains disabled. The deployment operator must verify TLS, header rewriting and cookie issue and removal at the actual edge. Continue serving API and web through the same public origin.

The browser keeps the cookie HttpOnly. An origin-scoped BroadcastChannel sends a notification without identity or token data after login, logout and session-ending changes. The tab rechecks the backend on those notifications and when the authenticated window regains focus. Session-context checks remain mandatory even when the browser cannot deliver notifications. The application does not automatically repeat a rejected write.

## Security guidance

- [OWASP Authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [OWASP Password Storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [OWASP Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
- [OWASP CSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)
