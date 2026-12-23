# Job management

## Tenancy and roles

Internal endpoints use the same organization router, bound session and Origin/CSRF write checks as workspace APIs. The server verifies active membership in the selected organization. OWNER, ADMIN, and RECRUITER have job read and write permissions. HIRING_MANAGER and VIEWER have job read permission, including drafts. All job lookups include the authorized organization. Accessible roles and version checks apply independently. See the [authorization matrix](authorization-matrix.md).

The careers API is a separate read-only development surface. The server selects the organization by its public UUID and selects a job by that organization, its public UUID, and PUBLISHED status. Public routes do not depend on membership or cookies. In development, existing application Origin checks still apply to clients sending an Origin header.

## Stored fields and indexes

The shared `jobs` collection stores an internal ObjectId, organization reference, server-assigned UUID v4, lifecycle status, version, actor references, timestamps, normalized lookup keys, and authored content. The author references are `createdBy` and `updatedBy`. `createdAt` and `updatedAt` are automatic. `publishedAt` records the first publication and stays stable through pauses, resumes and edits. `closedAt` records closure. Both lifecycle timestamps start at null.

New organizations receive a separate public UUID. For an existing organization without one, the first successful job creation assigns it inside the same transaction. An organization ID and job ID can be obtained from the authenticated organization and job responses as `publicId`. Public IDs are stable through renames and state changes.

| Collection and index keys                                        | Purpose                                                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `jobs` default `_id`                                             | Internal point lookup with the authorized organization in the predicate        |
| `jobs` `organizationId, createdAt DESC, _id DESC`                | Tenant list by creation time, with stable tie-break and reverse traversal      |
| `jobs` `organizationId, status, createdAt DESC, _id DESC`        | Creation-time traversal within a lifecycle status                              |
| `jobs` `organizationId, titleKey, _id`                           | Normalized title order and tenant title-prefix queries                         |
| `jobs` unique `organizationId, publicId`                         | Organization-qualified public job lookup and UUID uniqueness within the tenant |
| `jobs` `organizationId, status, publishedAt DESC, publicId DESC` | Published career list in stable publication order                              |
| `organizations` partial unique `publicId` for strings            | Resolve public organization URLs and support older documents without the field |

MongoDB may select one index and apply other filters to the remaining documents. Phase 4A adds no search cluster or index-per-filter strategy. The case-sensitive anchored prefix on the stored normalized title lets MongoDB apply a prefix range where the planner can use that index. [MongoDB prefix expressions](https://www.mongodb.com/docs/manual/reference/operator/query/regex/)

## Authored content

Create requires a nonempty title of up to 120 characters. Everything else is optional for a draft. Missing scalar values return null and missing lists return empty arrays. Use null to clear optional scalar or range objects and an empty array to clear lists.

| Fields                               | Validation and bounds                                                                                                                                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `title`, `department`, `location`    | Trimmed single-line text, up to 120, 100, and 160 characters respectively                                                                                                                              |
| `summary`, `description`             | Plain text, up to 500 and 6,000 characters                                                                                                                                                             |
| `responsibilities`, `qualifications` | Up to 15 plain-text strings per list, with at most 320 characters per item                                                                                                                             |
| `requiredSkills`, `preferredSkills`  | Up to 24 entries per list, with at most 64 characters per entry. Entries are normalized for spacing and deduplicated case-insensitively within each list, preserving the first spelling and order.     |
| `employmentType`                     | `FULL_TIME`, `PART_TIME`, `CONTRACT`, `INTERNSHIP`, `TEMPORARY`                                                                                                                                        |
| `workplaceArrangement`               | `ONSITE`, `HYBRID`, `REMOTE`                                                                                                                                                                           |
| `experience`                         | At least one of `minYears` or `maxYears`, from 0 to 80 years. Both are numeric and the minimum cannot exceed the maximum.                                                                              |
| `salary`                             | Requires integer `min` and `max` from 0 to 100,000,000 in whole currency units, a recognized three-letter currency code, and period `HOUR`, `MONTH`, or `YEAR`. The minimum cannot exceed the maximum. |
| `openings`                           | Integer from 1 to 1,000                                                                                                                                                                                |

Text is stored and rendered as plain text. Angle brackets and control characters are rejected. Multiline fields permit line breaks and tabs. Clients should render these fields as text nodes. The API also enforces the existing 32 KB JSON body limit. Unknown fields, including protected identifiers, actor references, timestamps and status, are rejected on create and edit.

Publication requires a valid title, employment type, workplace arrangement, and description with at least 40 characters and 20 letters or digits. Onsite and hybrid jobs require a location. Remote jobs can omit the location. Edits to published and paused jobs must also pass publication validation. Salary and experience remain optional at publication.

## Internal API and lifecycle

All paths below are under `/api/v1/organizations/:organizationId/jobs`. Responses use the shared success envelope. Internal list items contain job identifiers, title, summary, department, arrangement, employment type, location, status, version and dates. Create, detail, edit and transition return full internal detail. The shared package exports input, detail, list and career response schemas and inferred types.

| Method | Relative path        | Purpose                                                          |
| ------ | -------------------- | ---------------------------------------------------------------- |
| POST   | `/`                  | Create a DRAFT at version 1. Returns HTTP 201.                   |
| GET    | `/`                  | List jobs in the organization. Returns `items` and `nextCursor`. |
| GET    | `/:jobId`            | Return one job within the organization.                          |
| PATCH  | `/:jobId`            | Send `version` plus at least one editable field.                 |
| POST   | `/:jobId/transition` | Send `{version, action}` for an explicit lifecycle transition.   |

| Action    | From                | To        |
| --------- | ------------------- | --------- |
| `PUBLISH` | DRAFT               | PUBLISHED |
| `PAUSE`   | PUBLISHED           | PAUSED    |
| `RESUME`  | PAUSED              | PUBLISHED |
| `CLOSE`   | PUBLISHED or PAUSED | CLOSED    |

A closed job remains available to authorized members and is immutable. An invalid lifecycle action returns HTTP 409 `INVALID_JOB_TRANSITION`. Closed edits return HTTP 409 `JOB_CLOSED`. HTTP 422 `JOB_PUBLICATION_REQUIREMENTS` identifies missing publication content. Invalid inputs or identifiers return HTTP 400. Insufficient job permissions return HTTP 403. Missing or foreign job IDs return the same tenant-safe HTTP 404.

Internal lists accept `q` for a literal title prefix, exact case-insensitive `department`, `status`, `employmentType`, and `workplaceArrangement`. Use `sort=createdAt|title` and `order=asc|desc`. Default order is creation time descending. Internal ObjectId is the tie-breaker. Both list surfaces accept `limit` between 1 and 50, default 20, and a cursor returned by the preceding page. A cursor is scoped to the list, organization, order, and filters. Restart from the first page after changing those inputs. Lists do not pin a database snapshot across requests.

Each edit and transition compares the submitted version with the stored version and conditionally increments it. A stale version returns HTTP 409 `JOB_VERSION_CONFLICT`. Reload before deciding whether to submit a new mutation. Writes reuse organization-level transaction ordering, a final session check and the Phase 3D uncertainty contract. The stored change and its audit record commit together. If the API reports `TENANT_COMMIT_UNKNOWN`, read back current state because the original mutation may have committed. Do not replay an uncertain write automatically.

Audit actions are `JOB_CREATED`, `JOB_UPDATED`, `JOB_PUBLISHED`, `JOB_PAUSED`, `JOB_RESUMED`, and `JOB_CLOSED`. Records contain the authenticated actor, organization, internal job target, event timestamp, and request ID. Rejected operations do not generate successful-action events.

## Public career API

| Method | Path                                                             | Projection                                                                                                                                                                                               |
| ------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/v1/public/careers/:organizationPublicId/jobs`              | Organization `publicId` and name, plus `items` with public job UUID, title, department, summary, employment type, workplace arrangement, location and first publication time. Also returns `nextCursor`. |
| GET    | `/api/v1/public/careers/:organizationPublicId/jobs/:jobPublicId` | Same organization information and one published job. Adds description, responsibilities, qualifications, required and preferred skills, experience, salary and openings.                                 |

Public lists use publication time descending with public UUID as tie-breaker. An organization with no published jobs has an empty list. Draft, paused, closed, foreign and missing jobs produce the same unavailable detail response for the requested scope. Responses are no-store and consult current publication state on every request. The projection excludes internal IDs, actor and membership references, versions, audit records, and any internal data.

Public access is disabled in production. The development rate limit is 60 requests per minute per socket IP per process, with no trust in forwarded address headers. Clients behind a shared development proxy may share a quota. Public launch needs reviewed ingress throttling, monitoring and rollout controls. Candidate applications, public pages and the internal job UI remain outside Phase 4A.

## Phase 4B browser routes

| Web route                                        | API under /api/v1                                                       |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| /organizations/:organizationId/jobs              | GET same path, 10 rows per page                                         |
| /organizations/:organizationId/jobs/new          | POST to the collection, always a draft                                  |
| /organizations/:organizationId/jobs/:jobId       | GET same path, POST to its /transition child after confirmation         |
| /organizations/:organizationId/jobs/:jobId/edit  | GET and PATCH the detail path                                           |
| /careers/:organizationPublicId                   | GET /public/careers/:organizationPublicId/jobs, default page size of 20 |
| /careers/:organizationPublicId/jobs/:jobPublicId | GET /public/careers/:organizationPublicId/jobs/:jobPublicId             |

Search submits the entire filter set and resets the cursor stack. Previous reuses a prior cursor. Reset restores newest first. Public links use separate UUIDs. Public reads are anonymous even if the visitor is signed in. The production API gate still applies.

Save draft accepts a title alone. Enter one skill per line and clear a responsibility or qualification to remove it. Published edits affect the public posting immediately. Publication is a separate confirmed operation on the detail screen. On conflict, compare the latest saved content, copy any local changes you need, then reload before editing again. The browser preserves local edits in memory during a same-session focus check. Navigation, a different account or a full reload can discard them.

After an uncertain write, check the read-back and audit history where authorized. For a new posting, inspect recent jobs and search the directory before deciding whether another creation is necessary. A missing row on the first read cannot rule out a delayed commit. A matching title alone cannot identify a particular write.
