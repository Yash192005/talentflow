# Candidate and application management

## Data model

| Collection   | Relationships and constraints                                                                                                                                                                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| candidates   | Belongs to one organization. Stores internal ID, original email, lowercase trimmed email key, name, optional phone/location/headline/HTTPS profile links, version and timestamps. Unique index on organization and email key. Tenant/name prefix and tenant/creation-order indexes. Plus tags and dots are preserved.                                      |
| applications | Belongs to one organization, one candidate and one job. Stores contact snapshot, PUBLIC or MANUAL source, optional cover letter, optional resume ID, optional notice version, SUBMITTED status, version and submission/update times. Unique index on organization/candidate/job. Organization, job and candidate list indexes use submission time plus ID. |
| resumes      | Belongs to one organization and one application. Stores ID, generated key, size, MIME type and timestamps. Unique key and unique organization/application pair. Bytes belong to the configured storage adapter.                                                                                                                                            |

Candidate updates are versioned. Application snapshots stay as submitted when the private candidate profile changes. Public contact input never changes an existing profile. Repeated public submissions return the same generic accepted response as first submissions. The email is self-reported. Manual creation allows non-closed jobs and captures the current authorized candidate profile. Resume association is one-time and requires the current application version.

## Private API

Prefix all paths with `/api/v1/organizations/:organizationId`. Use the session cookie and expected-session header. State-changing requests also require the approved Origin, CSRF header and JSON content type. OWNER, ADMIN and RECRUITER can access these routes. HIRING_MANAGER and VIEWER cannot access candidate PII or files.

| Method and path                           | Request                                                | Success response                                                         |
| ----------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------ |
| POST /candidates                          | Candidate fields                                       | 201 candidate                                                            |
| GET /candidates                           | Optional literal name or email prefix q, limit, cursor | 200 candidate page                                                       |
| GET /candidates/:candidateId              | No body                                                | 200 candidate                                                            |
| PATCH /candidates/:candidateId            | Changed fields and version                             | 200 candidate                                                            |
| POST /applications                        | candidateId, jobId, optional coverLetter               | 201 application detail                                                   |
| GET /applications                         | Application filters and cursor                         | 200 application summary page                                             |
| GET /candidates/:candidateId/applications | Application filters and cursor                         | 200 candidate application page                                           |
| GET /jobs/:jobId/applications             | Application filters and cursor                         | 200 job application page                                                 |
| GET /applications/:applicationId          | No body                                                | 200 application detail                                                   |
| POST /applications/:applicationId/resume  | version and resume object                              | 201 updated application detail                                           |
| GET /applications/:applicationId/resume   | No body                                                | 200 PDF attachment with fixed filename and private no-store cache policy |

Application filters are jobId, source (PUBLIC or MANUAL), status (SUBMITTED), from inclusive, and to exclusive. Date bounds are ISO datetime values. Pagination uses an opaque cursor tied to tenant, sort and filters. Use 1–50 for limit, with a default of 20. A filter change invalidates the prior cursor. Lists exclude cover letters and application snapshots. Candidate search is a literal prefix and result size and query duration are bounded.

## Development careers API

Use `GET /api/v1/public/careers/application-notice` to fetch the notice version and display text. Submit JSON to `POST /api/v1/public/careers/:organizationPublicId/jobs/:jobPublicId/applications`. Supply fullName, email, optional phone, optional coverLetter, optional resume, and acknowledgement with accepted set to true and the displayed version. Requests use public UUIDs and receive HTTP 202 with data `{"accepted":true}` for both accepted and duplicate submissions. There is no candidate sign-in, lookup, or history endpoint. Only jobs published at transaction time are eligible. Production returns CAREERS_DISABLED. Development submissions have a separate limit of eight per minute per server-observed IP, in addition to the careers limiter.

JSON endpoints use the existing success and error envelopes. Shared schemas in `packages/shared/src/candidates.ts` describe the fields and projections. Common errors include 400 INVALID_INPUT or INVALID_RESUME, 401 invalid session, 403 forbidden role or disabled feature, 404 inaccessible resource, 409 stale version or private duplicate, 413 oversized request, 415 unsupported type or encoding, 429 request limit and 503 temporary unavailability or TENANT_COMMIT_UNKNOWN. Never replay automatically after an uncertain acknowledgement.

## Resume transport and operations

The resume object contains filename, mediaType equal to application/pdf, and canonical base64. Decoded files default to 5 MiB, configurable via RESUME_MAX_BYTES within 1 KiB to 10 MiB. The two upload routes have a separate bounded JSON parser and reject compression. The adapter checks the extension, declared type, signature and basic end-of-file and cross-reference structure. These checks do not scan for malware or fully parse PDFs. No original filename or storage key appears in API responses.

Development files live in `~/.talentflow-private/resumes`, outside served directories, with private directory and file modes where supported. Use a dedicated account and private ACLs on Windows. Writes use generated keys and exclusive file creation. Bytes are written and flushed before entering the database transaction. A known rollback triggers best-effort removal. Files survive uncertain commits because committed metadata may reference them. A failed removal or crash can leave an orphan. A download whose storage is unavailable returns 503. Filesystem operations sit outside MongoDB atomicity. See [OWASP file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).

For offline reconciliation, stop all upload writers and ensure no transactions are in flight. Supply MONGODB_URI for the intended metadata database. The local directory is paired to that database's resume collection UUID using `.resume-storage-owner`. The adapter pairs a fresh empty directory on its first write. A missing or mismatched marker blocks resume access and cleanup for a nonempty directory.

After building, run `node apps/api/dist/modules/candidates/reconcile.js --dry-run` from the repository root under the same OS account. It verifies ownership and prints an orphan count without removing files. For an older unpaired directory, run `node apps/api/dist/modules/candidates/reconcile.js --adopt-existing` offline. Adoption creates the marker only if every existing PDF has a matching key and size in the selected database. Back up and investigate unreferenced legacy files separately before adoption.

To remove generated files older than 24 hours with no primary metadata reference, run `node apps/api/dist/modules/candidates/reconcile.js --apply --confirm-delete-orphan-resumes`. Cleanup verifies the collection ownership again before removal. Keep the marker with protected storage backups. A collection rebuilt or restored under a new UUID requires operator reconciliation before the directory can be used again.

## Phase 5B integration

Use the shared schemas and existing authorization binding for workspace pages. Render applicant text as text, provide filter/pagination and conflict recovery, and download via the authorized API without placing resume contents in browser storage. Display the development notice before collecting acknowledgement. The anonymous UI should use no credentials and offer generic receipt messaging. It should keep uncertain outcome handling separate from a new submission. The frontend must not imply email verification or expose production application controls.

## Phase 5B frontend integration

Authorized users can open Candidates, add or edit a profile, and open Applications from the workspace sidebar. Candidate history shows which applications have PDFs and links to application details for download. Job details exposes a separate application panel for authorized roles. That panel can create a manual application for an existing candidate, after which the application detail page can associate a PDF.

Published public details show Apply when the notice endpoint is available. The form displays the exact notice returned by the API and submits its accepted version. Client-side checks enforce the default 5 MiB PDF size and screen the type and signature. Phase 5A does not expose the configured deployment limit as metadata, so lower limits are enforced by the server and higher limits remain capped at 5 MiB in this UI. Notice and upload errors are handled without automatic submission retries.

Candidate search terms stay in component state and are sent only as the required query parameter on the scoped API request. Keep external ingress and network tracing configured to redact candidate query parameters. Phase 5B preserves unsaved conflict inputs within the mounted workspace editor. Navigating away or changing identity clears them. A manual or public application has no automatic write retry, and the uniqueness constraints remain authoritative.
