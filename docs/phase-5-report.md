# Phase 5A implementation report

## Delivered

The API now manages tenant-owned candidates, separate job applications with immutable contact snapshots, and private resume metadata and bytes. The authenticated workflow covers candidate create/read/list/versioned update, manual application create and reads by tenant, candidate or job, resume association and authorized download. Anonymous development submissions check the versioned notice, job publication and duplicate application constraints. Response bodies omit candidate and application identifiers from the anonymous receipt.

OWNER, ADMIN and RECRUITER can use recruitment endpoints. Hiring managers and viewers retain their existing job permissions without candidate PII access. The public write is ordered against job closure by the existing organization lock. Private writes maintain membership, session, version and audit checks. Audit actions contain references but no submitted personal information. See [API inventory, models and indexes](candidate-management.md) and [threat model](candidate-threat-model.md).

## Changed files

| Paths                                                                                                  | Change                                                                                    |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| apps/api/src/modules/candidates/{models,service,routes,storage,reconcile}.ts                           | Data model, API, scoped operations, resume adapter and offline reconciliation             |
| apps/api/src/{app,server,config/env}.ts and .env.example                                               | Route composition, initialization and the resume size limit                               |
| apps/api/src/modules/jobs/{careers,pagination}.ts                                                      | Gated public route and reusable submission-time cursor ordering                           |
| apps/api/src/modules/organizations/{models,policy,routes,service}.ts                                   | Candidate permission, route binding and anonymous audit actor support                     |
| packages/shared/src/{candidates,index,organizations}.ts                                                | Zod contracts and audit action types                                                      |
| apps/web/src/features/workspace/workspace-pages.tsx                                                    | Compatibility labels for new events on the existing audit page                            |
| apps/api/test/jobs.test.ts                                                                             | Regression coverage using the existing isolated MongoDB replica set and synthetic resumes |
| docs/{candidate-management,candidate-threat-model,authorization-matrix,architecture,phase-5-report}.md | Contracts, policy, operational runbook and verification evidence                          |

## Limitations

Development PDF screening checks basic structure and does not establish that files are safe to open. Public launch requires private object storage, quarantine, malware scanning, review of abuse and access controls, notice and retention policy, and a controlled deletion workflow. Candidate email remains unverified. No production deployment or Atlas verification is part of Phase 5A. The audit label compatibility change adds no screens or recruitment actions.

## Verification and development decision

**Approved for synthetic-data development, pending human review.** Typecheck, lint and the production build passed. All 210 automated tests passed across 10 files, including the 197 baseline tests and 13 new cases. npm audit reported zero known advisories.

The new cases exercised concurrent tenant email uniqueness, aliases and tenant separation, candidate version conflicts, immutable application snapshots, multiple jobs per candidate, literal search, filters and pagination, and scoped role-based resume access. They verified concurrent public deduplication, the notice requirement, publication eligibility, a closure race after staging, a revoked membership during private staging, stale and revoked sessions, malformed and oversized PDFs, traversal rejection, production denial, audit rollback, storage failure, uncertain commit acknowledgement and orphan reconciliation. The suite used isolated MongoDB and a temporary local storage directory only.

## Targeted live development Atlas verification

Run `p5a-26244933-0a84-4467-9460-73a63841a6da` used the compiled API on loopback and exclusively synthetic accounts, candidate data and a generated one-page PDF. A read-only preflight confirmed the configured Atlas target was `talentflow_dev`, development mode and transaction support. Before database writes, the harness verified a fresh, empty OS temporary directory outside the served tree, dedicated to this run. The three Phase 5A collections did not exist. The existing initializer created only those collections and their indexes. The verified index totals, including each _id index, were four for candidates, five for applications and three for resumes. The collections and indexes remain as development schema. No grants or production configuration changed.

| Check                  | Observed live result                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Candidate records      | Created candidates, searched by name and email prefix, and traversed two one-row cursor pages without repeats. The same normalized email succeeded in two tenants and returned 409 within the same tenant. A versioned update advanced to version 2, and a stale edit returned 409.                                                                                                                     |
| Manual applications    | One candidate applied to two different jobs. A repeated request returned 409. Two concurrent requests for the second job returned one 201 and one 409. Atlas contained one application and one corresponding audit event per job. The job-scoped filtered list returned the expected application.                                                                                                       |
| Anonymous applications | Published submissions returned generic 202 receipts. Two concurrent submissions for the same job and email produced one application with the accepted notice version. A repeat against an existing manual application also returned a generic 202 and left the private profile and application unchanged. Draft and foreign public job routes returned 404.                                             |
| Tenant and role checks | Foreign candidate, application and resume IDs returned 404. A foreign job was rejected for manual submission. Both VIEWER and HIRING_MANAGER received 403 for candidate and application lists and resume upload or download. An anonymous private download returned 401.                                                                                                                                |
| Resume bytes           | An owner associated the generated PDF and downloaded identical bytes. Verified attachment disposition, private no-store and nosniff headers. The association response contained only resume ID, media type and size.                                                                                                                                                                                    |
| Known rollback         | A temporary process-local test hook rejected exactly one synthetic resume-association audit insert after the real Atlas transaction had written uncommitted resume metadata and advanced the application version. The hook confirmed the staged PDF existed. The API returned 500, Atlas rolled back, and the staged PDF disappeared. No database failpoint, validator, or production code was changed. |
| Audit integrity        | Verified nine Phase 5A events in Atlas: four candidate creates, one candidate update, two manual applications, one anonymous application and one resume association. Checked tenant scope, actor or anonymous marker, request ID and absence of submitted PII from event documents.                                                                                                                     |
| Rejected operations    | Compared scoped organization revisions, jobs, memberships, invitations, candidate/application/resume records, audit events and local file names before and after 23 requests. This covered 22 denials and one duplicate public 202 no-op. All comparisons matched. Concurrent submissions were separately checked for one persistent winner and one event.                                              |
| System probes          | Health and readiness both returned HTTP 200 before and after the workflows.                                                                                                                                                                                                                                                                                                                             |

Cleanup used the generated organization names and synthetic account emails, recovered their IDs, and checked candidate, job and membership ownership before deletion. It removed **48 records** in a separate scoped Atlas transaction: 3 users, 3 sessions, 2 organizations, 4 memberships, 2 invitations, 4 jobs, 4 candidates, 3 applications, 1 resume metadata record and 22 total audit events. Follow-up queries found zero matching records. The harness removed the one remaining PDF, verified the private directory was empty and removed the directory. No real candidate records were queried.

This run used development Atlas and HTTP calls to compiled code, without browser or production ingress verification. It covered a known rollback, with acknowledgement loss, malware screening, load and multi-process behavior outside its scope. No application source was modified.

## Phase 5B frontend

### Delivery and routes

| View                                            | Route or entry                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| Candidate directory                             | `/organizations/:organizationId/candidates`                                             |
| Add candidate                                   | `/organizations/:organizationId/candidates/new`                                         |
| Candidate profile and application history       | `/organizations/:organizationId/candidates/:candidateId`                                |
| Edit candidate                                  | `/organizations/:organizationId/candidates/:candidateId/edit`                           |
| Application directory and filters               | `/organizations/:organizationId/applications`                                           |
| Application detail, PDF attachment and download | `/organizations/:organizationId/applications/:applicationId`                            |
| Job applicants and manual creation              | Applications panel on `/organizations/:organizationId/jobs/:jobId`                      |
| Public form and confirmation                    | `/careers/:organizationPublicId/jobs/:jobPublicId/apply`, linked from the published job |

The client uses the existing private candidate, application, job and resume endpoints. It validates list queries and response scope, sends bound session headers and preserves authenticated write safeguards. Public requests use the published job, data-use notice and submission endpoints without cookies or private headers. The job applicants panel never infers a total from fetched rows. The frontend makes scoped candidate and job detail reads for labels on the visible application page.

| Changed path                                                                                                                   | Responsibility                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/features/recruitment/{client,values,forms,candidates,applications,workspace,public}.*`                           | Authenticated and public integrations, forms, scoped directories, upload and download                                |
| `apps/web/src/features/{auth/client.ts,workspace/routes.ts,workspace/tenant.tsx,jobs/read.tsx,jobs/jobs.tsx,jobs/careers.tsx}` | Validated query and download paths, workspace route guards, job and public entry points, loading labels              |
| `apps/web/src/{main.tsx,recruitment.css}`                                                                                      | Responsive styles using the existing design tokens                                                                   |
| `apps/web/test/recruitment.test.tsx`                                                                                           | Fifteen frontend regressions for queries, writes, conflicts, role gates, late responses, notice, upload and download |
| `docs/{DESIGN,architecture,candidate-management,phase-5-report}.md` and `README.md`                                            | Design and integration notes, verification and screenshot inventory                                                  |

### Verification and limitations

Typecheck, lint and the production build passed. All 225 tests passed across 11 files, including the 210 existing tests and 15 new frontend cases.

Development Atlas preflight selected development mode and the `talentflow_dev` URI. SRV resolution succeeded, but connections to all three Atlas replica members returned `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR`. The driver reported `ReplicaSetNoPrimary`. Retries and a separate read-only diagnostic could not establish readiness. No Atlas fixtures or files were written and there is no Phase 5B live Atlas result. The earlier Phase 5A Atlas verification above applies to the backend.

The fallback browser run served the compiled application on loopback against a real isolated WiredTiger replica set with disposable data and a dedicated temporary resume directory. Browser and cleanup evidence are recorded below. The browser run does not replace Atlas or production ingress verification.

Phase 5A does not advertise the configured resume limit. The frontend uses the documented 5 MiB default as its cap and handles server rejection at a lower limit. PDF screening is not malware scanning. Search terms travel in the private API's query string and do not appear in the navigation URL or browser storage. Interrupted writes are never replayed automatically. A later intentional submission or reload cannot guarantee knowledge of an earlier result. Production submissions and uploads remain gated.

### Phase 5B screenshot inventory

| Screen                   | Desktop                                                              | Mobile                                                             |
| ------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Candidate directory      | [Desktop](screenshots/phase-5b/candidate-directory-desktop.png)      | [Mobile](screenshots/phase-5b/candidate-directory-mobile.png)      |
| Candidate profile        | [Desktop](screenshots/phase-5b/candidate-profile-desktop.png)        | [Mobile](screenshots/phase-5b/candidate-profile-mobile.png)        |
| Add candidate            | [Desktop](screenshots/phase-5b/candidate-create-desktop.png)         | [Mobile](screenshots/phase-5b/candidate-create-mobile.png)         |
| Edit candidate           | [Desktop](screenshots/phase-5b/candidate-edit-desktop.png)           | [Mobile](screenshots/phase-5b/candidate-edit-mobile.png)           |
| Applications directory   | [Desktop](screenshots/phase-5b/applications-directory-desktop.png)   | [Mobile](screenshots/phase-5b/applications-directory-mobile.png)   |
| Application details      | [Desktop](screenshots/phase-5b/application-details-desktop.png)      | [Mobile](screenshots/phase-5b/application-details-mobile.png)      |
| Job applicants           | [Desktop](screenshots/phase-5b/job-applicants-desktop.png)           | [Mobile](screenshots/phase-5b/job-applicants-mobile.png)           |
| Public application       | [Desktop](screenshots/phase-5b/public-application-desktop.png)       | [Mobile](screenshots/phase-5b/public-application-mobile.png)       |
| Application confirmation | [Desktop](screenshots/phase-5b/application-confirmation-desktop.png) | [Mobile](screenshots/phase-5b/application-confirmation-mobile.png) |

### Isolated Chrome evidence and cleanup

Final run `p5b-56de6dcf-7041-4024-9cd1-87cad4f73b77` verified recruiter candidate creation and editing, manual creation from the job applicant panel, private resume upload and byte-for-byte download, and anonymous submission with a PDF and the required live acknowledgement. The public POST contained no cookie, CSRF, or session-context header. A duplicate public submission showed the generic receipt and left one stored application. Chrome verified candidate history, organization and job directories, workspace switching, a cross-tenant HTTP 404, and hidden candidate/attachment controls for viewers and hiring managers. Health and readiness returned HTTP 200.

Nine screens had zero horizontal overflow in all 36 combinations of screen and width at 1440, 768, 390 and 320 pixels. The first axe pass identified public notice contrast, which was corrected. The final axe WCAG 2.0/2.1 A/AA pass reported zero violations across the 18 captured desktop and mobile states. Keyboard checks confirmed the visible skip-link focus, focus on the missing acknowledgement, Space to select it and focus on the confirmation. No uncaught browser errors occurred. This was targeted browser and automated accessibility verification with synthetic data.

The final isolated run removed 42 records and two PDF files. The records comprised four users, four sessions, two organizations, five memberships, three invitations, one job, two candidates, two applications, two resume records and 17 audit events. Follow-up queries found zero matching records and the empty temporary storage directory was removed. The earlier isolated run also verified scoped cleanup. No production or live Atlas data was modified.

### Development Atlas TLS follow-up on December 21, 2026

Phase 5B live Atlas verification remains blocked before MongoDB authentication. Read-only diagnostics confirmed that the configured target is development Atlas `talentflow_dev`. The SRV record returned all three members and TCP connected to each advertised port.

| Diagnostic                                                         | Result                                                                                                                                                                 |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node 22.23.2 TLS with hostname and certificate validation          | All three members returned `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR` during the handshake. Restricting the probe to TLS 1.2 reproduced the same result.                     |
| Windows .NET TLS using the default hostname and certificate checks | The native TLS stack also failed a handshake against each member.                                                                                                      |
| MongoDB driver and read-only ping                                  | Server selection ended in `ReplicaSetNoPrimary` with the same per-member TLS alert. The driver never reached a successful ping or authenticated replica-set discovery. |
| Atlas control plane                                                | The console redirected to sign-in. The project's effective IP access list and Atlas-side connection evidence could not be read.                                        |

The observed blocker is a peer TLS rejection on the database connection path before authentication. The matching failures across both TLS stacks and all members do not identify the exact reason for the peer alert. Atlas egress allowlist mismatch is a plausible explanation requiring confirmation, alongside an intervening network device or an Atlas-side issue. The next diagnostic is to compare this host's database egress with the active list in the development Atlas project, using an existing authorized session. If the egress is already covered, Atlas-side connection evidence or a verified probe from an already approved network can distinguish the remaining causes. See [Atlas connection troubleshooting](https://www.mongodb.com/docs/atlas/troubleshoot-connection/).

There was no successful database connection, so no browser workflows were executed against Atlas and no synthetic database records or PDFs were created during this follow-up. Cleanup had no fixtures to remove. Certificate and hostname verification remained enabled. Network controls, application code and production restrictions were unchanged. The isolated browser evidence above remains valid and separate from the pending Atlas run.

### Phase 1 DNS comparison

The existing workaround was active in development. The effective `MONGODB_DNS_SERVER` was `1.1.1.1`. The TypeScript bootstrap applies it through both Node DNS APIs before starting the Atlas connection.

| Resolver configuration                             | DNS result                                  | Atlas result                                                                                                                                              |
| -------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing development configuration, `1.1.1.1`      | Three SRV members and one TXT record        | TCP reached all three members. Every verified TLS handshake returned `ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR`, and the driver reported `ReplicaSetNoPrimary`. |
| Temporary process-only order, `8.8.8.8`, `1.1.1.1` | Identical SRV, TXT, and member IPv4 results | Same TCP and TLS results on all three members and the same driver outcome.                                                                                |

Independent queries to Google and Cloudflare both returned three SRV records and one TXT record. The temporary resolver order existed only in the test process and expired when it exited. No source, environment files, production settings or network access controls changed. Certificate and hostname checks remained enabled. This comparison shows the failure persists after successful DNS resolution and does not establish the exact reason for the TLS alert. Phase 5B Atlas browser verification remains pending. No fixtures were created.

### Completed live Phase 5B browser verification

After the user reported that the temporary Atlas IP access-list entry was active, the existing development configuration connected without a DNS or application change. A read-only preflight confirmed `talentflow_dev`, successful ping and a writable primary with certificate and hostname verification enabled. The earlier symptom cleared after the access-list change, which supports IP access filtering as the cause in this environment. Atlas-side rejection logs were not available for independent attribution.

Run `p5b-ae728357-aac8-4057-9117-79e209a4c6b3` served the compiled application on loopback and used exclusively synthetic records, an existing development schema and a fresh private OS temporary directory. This run completes the pending Atlas browser verification described above.

| Workflow                                    | Observed result                                                                                                                                                                                                                                                                  |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recruiter candidate create and edit         | Chrome created a candidate. An edit persisted and advanced the Atlas record to version 2.                                                                                                                                                                                        |
| Manual application and duplicate prevention | Chrome created an application from the job applicants panel. A repeated submission returned HTTP 409, showed the duplicate message and left one Atlas record for that candidate and job.                                                                                         |
| Public application                          | Chrome at 390 px submitted the notice acknowledgement and generated PDF anonymously. The request sent no cookie, CSRF or private session-context header. Both first and duplicate submissions returned the same generic HTTP 202 receipt, and Atlas contained one application.   |
| Applicant lists and candidate history       | Candidate history, the organization directory and the job-specific applicant list rendered the expected application records.                                                                                                                                                     |
| PDF upload and authorized download          | The recruiter attached a generated PDF to the manual application. Downloads of both the manual and public resumes matched the generated bytes exactly.                                                                                                                           |
| Tenant and role restrictions                | A foreign candidate and resume returned HTTP 404. Switching to the second workspace showed an empty directory. Viewer and hiring manager sessions saw neither candidate and application navigation nor the job applicants panel. Their direct resume requests returned HTTP 403. |
| Health and readiness                        | Both returned HTTP 200 before and after the workflows. Chrome reported zero uncaught page errors.                                                                                                                                                                                |

Scoped cleanup removed **42 synthetic records** in one Atlas transaction: four users, four sessions, two organizations, five memberships, three invitations, one job, two candidates, two applications, two resume metadata records and 17 audit events. Exact-scope follow-up queries found zero matches. The two PDF files were removed and the empty temporary directory was deleted.

The live run covered the requested workflows with synthetic data and generated PDFs. The earlier isolated run remains the evidence for the complete responsive screenshot and axe matrix. No application code, database schema, DNS settings or production restrictions changed. The temporary Atlas access-list entry was managed by the user and was not changed by the test.

## Targeted Phase 5 security remediation

Candidate creation now carries a same-tab review flag across navigation and refresh. The flag contains no candidate information and requires a successful recent-candidate read and explicit operator acknowledgement before another attempt. Candidate edit discard always resets to the server read-back, including when the version stays the same. Keyboard navigation to Add candidate focuses its heading, with Tab continuing to the first input.

The development resume adapter and reconciliation command now share a database collection ownership check. The directory marker stores the collection identity and is checked against the primary. Dry-run inspection does not delete files, and destructive mode requires both `--apply` and `--confirm-delete-orphan-resumes`. The [candidate management runbook](candidate-management.md#resume-transport-and-operations) documents the offline operation and adoption path for existing files.

The change is limited to the candidate editor and workspace route, shared creation guard and heading, local resume ownership helper, cleanup CLI and development adapter wiring. The [security audit addendum](phase-5-security-audit.md#targeted-remediation) records verification and residual limits.

**Development readiness: APPROVED for synthetic development, pending human approval.** Typecheck, lint and production build passed. All 230 tests passed across 11 files, including the original 225 and five new regressions. The new tests used synthetic frontend cases and the existing isolated MongoDB replica set with temporary files. npm audit reported zero known advisories. The existing production restrictions remain in force.
