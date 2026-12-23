# Phase 3A multi-tenancy

TalentFlow uses one MongoDB database and shared collections. An organization ID in a path or an invitation flow is a selector. The server derives the actor from the Phase 2 HttpOnly session cookie and verifies the expected public session ID via `X-TalentFlow-Session`. The SPA should obtain this identifier from `GET /api/v1/auth/me`. It never acts as an authentication secret.

All organization requests require the public session context. Writes also require the existing exact Origin and `X-TalentFlow-CSRF: 1` checks. The same HTTPS, CORS, and no-store policies as the auth API apply. The tenant middleware loads an active membership for the actor and selected organization. It stores the verified role and membership ID on that request. There is no global or session-level active organization. The same account can open two organizations in different tabs.

## Storage and guarantees

| Collection              | Fields                                                                                      | Indexes                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| organizations           | ObjectId, name, internal revision, createdAt, updatedAt                                     | MongoDB default unique _id                                                                                                              |
| memberships             | ObjectId, organizationId, userId, role, status, joinedAt, updatedAt                         | Unique organizationId + userId, partial unique organizationId where role is OWNER, userId + status + _id, organizationId + status + _id |
| organizationinvitations | ObjectId, organizationId, email, role, invitedBy, tokenDigest, createdAt, expiresAt, status | Unique organizationId + tokenDigest, partial unique organizationId + email for PENDING, organizationId + _id                            |
| organizationauditevents | ObjectId, organizationId, actorId, action, targetId, timestamp, requestId                   | organizationId + descending _id                                                                                                         |

Names may repeat. Public routing uses ObjectIds, so a globally unique slug is unnecessary. Membership removal is logical. A later valid invitation can reactivate a removed membership with a new role and join timestamp. Ownership has no reassignment, removal, or leave route. The partial index enforces at most one owner. Atomic creation of the organization and OWNER membership, together with the mutation rules, gives exactly one owner for organizations created through the API.

Every tenant write uses a snapshot transaction with majority write concern. It first writes the organization's internal revision to serialize tenant mutations. The service rechecks active membership and permission inside that transaction before writing scoped records. A retry gets a new snapshot. Audit writes are in the same transaction as the events they describe. Organization creation includes the initial membership and audit event. Invitation acceptance includes consumption, membership creation or reactivation, and the audit event. No live transaction contains mail, external calls, or notifications. A failed transaction rolls back all these database writes.

Management actions scope membership and invitation lookups by both organization and resource ID. Roster account lookups use IDs obtained from the authorized membership page and expose only a display name, role, member record ID, and join time. Inaccessible organizations and foreign record IDs return 404. Membership changes affect later requests. Reads already authorized can finish. Account session revocation and organization authorization do not share a single cross-feature transaction, so a write already authorized by the session guard can finish during logout.

## API inventory

All paths are under `/api/v1/organizations`. Mutations take JSON unless DELETE. Leave takes `{}`. A success uses the existing envelope with `success`, `data`, and `meta.requestId`. Paginated endpoints return `data.items` and `data.nextCursor`. Send optional `limit` (default 20, maximum 50) and the previous `nextCursor` as `cursor`. Cursors are local to the selected endpoint and organization and do not authorize access. Lists use stable ObjectId ordering. The organization list cursor is a membership record ID and audit pages use newest first.

| Method | Relative path                              | Body and result                                                                               |
| ------ | ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| POST   | /                                          | `{name}`. 201 with organization and OWNER role                                                |
| GET    | /                                          | Paginated organizations for this actor, including the actor's role                            |
| GET    | /:organizationId                           | Organization and actor's role                                                                 |
| PATCH  | /:organizationId                           | `{name}`. Updated organization                                                                |
| GET    | /:organizationId/members                   | Paginated team summaries                                                                      |
| PATCH  | /:organizationId/members/:memberId         | `{role}`. Membership ID and new role                                                          |
| DELETE | /:organizationId/members/:memberId         | Remove the active membership                                                                  |
| POST   | /:organizationId/leave                     | Leave as the current non-owner member                                                         |
| POST   | /:organizationId/invitations               | `{email,role}`. 201 with invitation summary, one-time token disclosure and relative copy link |
| GET    | /:organizationId/invitations               | Paginated summaries without secrets                                                           |
| DELETE | /:organizationId/invitations/:invitationId | Revoke a still-pending, unexpired invitation                                                  |
| POST   | /:organizationId/invitations/accept        | `{token}`. Returns organization ID and accepted role                                          |
| GET    | /:organizationId/audit-events              | Paginated audit events for OWNER and ADMIN                                                    |

The header is required even on reads. A mismatched public session context returns 409 SESSION_CONTEXT_CHANGED. Invalid fields or identifiers return 400. Insufficient permissions on an accessible tenant return 403. Unavailable invitations, including recipient mismatch and consumed or expired credentials, return 404. An existing active membership or pending duplicate returns 409. A database that cannot transact returns 503 on organization writes. The current system health and readiness endpoints remain separate. Readiness checks connectivity and startup indexes. It does not attest to topology or grant drift at every probe.

## Development invitations

An owner or administrator can create an invitation for a normalized email and a role they may assign. Tokens use 32 random bytes encoded as base64url and the database stores only a SHA-256 digest. Validity ends after 24 hours. PENDING invitations enforce uniqueness per tenant and email. An expired pending row is reported as expired and marked EXPIRED on replacement. Invitation acceptance consumes it once, checks the current authenticated account email, and rechecks that the original inviter is an active account and tenant member who may still assign the role. An active member cannot be invited again and concurrent acceptance cannot create duplicate memberships.

Creation returns a relative development copy link with its secrets in the fragment. Phase 3B can implement that landing route, read the fragment, immediately replace it in browser history, and submit the token in a JSON body. Until then, use the POST endpoint with the provided token and organization ID. Do not send tokens in query strings, path segments, analytics, or application logs. The link is not an email delivery receipt. All invitation routes are disabled in production. Public delivery and acceptance need verified email ownership, controlled token delivery and abuse review.

## Audit events

Successful creation, settings changes, invitations created/revoked/accepted, role changes, removal, and leaving each persist a tenant record with request correlation. Repeating the current role is a no-op and emits no role-change event. Invalid and rejected attempts do not create success events. The API exposes no audit data mutation route. A privileged database operator can still alter the collection. This does not provide tamper-proof retention.

See [the permission matrix](authorization-matrix.md), [tenant threat model](tenant-threat-model.md), and [OWASP multi-tenant guidance](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html).
