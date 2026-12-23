# Recruitment pipeline backend

Phase 6A provides a synthetic-development API for job-specific pipeline work. All six endpoints are gated in production. The API uses the existing tenant membership and expected-session checks. OWNER, ADMIN and RECRUITER can use the pipeline. HIRING_MANAGER and VIEWER keep their existing job access without candidate or pipeline access.

## Lifecycle and job policy

The application keeps its existing status field and version. New applications begin at SUBMITTED. Existing SUBMITTED records remain valid, and the history starts with the first recorded transition. The API does not synthesize initial events for old records.

| Current stage              | Forward     | Backward with reason | Disposition with reason |
| -------------------------- | ----------- | -------------------- | ----------------------- |
| SUBMITTED                  | SCREENING   | —                    | REJECTED or WITHDRAWN   |
| SCREENING                  | SHORTLISTED | —                    | REJECTED or WITHDRAWN   |
| SHORTLISTED                | INTERVIEW   | SCREENING            | REJECTED or WITHDRAWN   |
| INTERVIEW                  | OFFER       | SHORTLISTED          | REJECTED or WITHDRAWN   |
| OFFER                      | HIRED       | INTERVIEW            | REJECTED or WITHDRAWN   |
| HIRED, REJECTED, WITHDRAWN | —           | —                    | —                       |

Same-stage changes, skips and reopening terminal applications are denied. Active-stage moves require a PUBLISHED job. DRAFT and PAUSED jobs can record rejection or withdrawal with a reason, but cannot advance or move a candidate backward. CLOSED jobs freeze stage and note writes, with private reads still available. Closed jobs already reject new manual and public applications. Terminal applications also reject resume association and note changes. A recorded INTERVIEW, OFFER or HIRED stage only records a human decision.

A reason is required for backward moves, rejections and withdrawals, and optional for forward moves. Reasons allow up to 500 characters and notes up to 2,000. Both are trimmed plain text with bounded input and no angle brackets or control characters except tabs and line breaks. Clients should render them as text and avoid unnecessary personal information.

## HTTP contracts

All paths use the private prefix `/api/v1/organizations/:organizationId`. Send the session cookie and `X-TalentFlow-Session`. Writes also use the existing CSRF header, approved Origin and JSON body. Responses use the usual success envelope with request ID.

| Endpoint                                         | Input                            | Response                                                                                                                                                           |
| ------------------------------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET /jobs/:jobId/pipeline                        | Optional status, limit, cursor   | 200 with items, nextCursor and exact counts for every stage. Items include application, candidate and job IDs, source, status, timestamps and application version. |
| POST /applications/:applicationId/transition     | status, version, optional reason | 200 with updated application summary and its history event.                                                                                                        |
| GET /applications/:applicationId/stage-history   | Optional limit, cursor           | 200 with most recent events first and nextCursor. Events contain actor ID, timestamps, previous and next stage, reason and resulting application version.          |
| GET /applications/:applicationId/notes           | Optional limit, cursor           | 200 with most recent notes first and nextCursor. Notes contain author ID, text, independent note version and timestamps.                                           |
| POST /applications/:applicationId/notes          | body                             | 201 with created note at version 1.                                                                                                                                |
| PATCH /applications/:applicationId/notes/:noteId | body, version                    | 200 with updated note. Only the original author can edit it.                                                                                                       |

Page limits default to 20 and cap at 50. The cursor must match the resource, tenant, list type and filter. Application pages order by submission time and ID. Notes and history order by creation time and ID. History is append-only. No note deletion is exposed. Note edits increment the note version and leave the application version unchanged.

Counts include all applications for the job, including terminal stages and zero-count stages. They are unaffected by the requested stage filter, page size or cursor. The page and counts use a single primary MongoDB snapshot aggregation. Separate requests can observe later states. Existing application lists accept the wider status enum.

Malformed input and missing required reasons return 400. A mismatched cursor returns 400. Missing or foreign resources return 404. Denials include 403 for roles, editing another author's note, and the production gate. Stale versions, terminal or closed writes, unpublished active-stage moves and invalid transitions return 409. An uncertain commit returns 503 with `TENANT_COMMIT_UNKNOWN`. Read existing state and history before another deliberate write. Automatic retry is inappropriate once commit acknowledgement is uncertain.

## Consistency and indexes

Writes reuse the organization lock, membership recheck, final session revalidation and transaction deadlines. Transitions compare the application version and current stage. Notes compare the note version and author. Each write and its corresponding audit event commit together. Transition history commits in the same transaction. Job lifecycle writes take the same organization lock, so a move admitted first may commit before closing, and a move ordered after closure is refused.

The existing job/application indexes remain in use. The added application index covers organization, job, status, submission time and ID. History indexes cover organization and application with creation time and ID, plus a unique organization/application/resulting-version key. Notes index by organization, application, creation time and ID. Page sizes and query time are bounded. Exact counts still scan the job's matching records and time out rather than returning a partial count.

Pipeline reads expose candidate references only to authorized roles. Reasons and note text are excluded from public responses, request logs and global audit records. Audit events record action, actor, tenant, target, request ID and timestamp. Previous audit and launch prerequisites still apply.

## Phase 6B handoff

Use the shared stage, summary, transition, history and note schemas. Map all eight stages onto the UI and clear cursors on filter changes. Use the count fields as job totals, never a page length. Reload on stale versions and reconcile uncertain outcomes without replay. The existing Phase 5 application screens have no pipeline controls and are not the authoritative stage display. The API does not schedule interviews, deliver offers or decide who to hire.
