# Phase 6 implementation report

## Phase 6A · Backend

Phase 6A adds a development-only recruitment pipeline to the existing tenant application model. It delivers versioned stage changes, exact job-level stage counts and paging, append-only stage history and attributed recruiter notes with author-only versioned edits. Previously submitted applications remain compatible. The implementation uses the existing request guards, scoped MongoDB access, transaction deadlines and audit writes.

The job policy requires a published job for active-stage moves and freezes pipeline writes for closed jobs. Terminal applications are immutable. Candidate PII permissions and production restrictions remain in place. The only browser-source changes are compatibility labels on the existing audit-history page.

See [Recruitment pipeline](recruitment-pipeline.md) for API contracts, the transition matrix, indexes, status and error semantics, privacy controls and the Phase 6B handoff.

## Files

| Paths                                                                 | Responsibility                                                                      |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `packages/shared/src/{pipeline,candidates,organizations,index}.ts`    | Shared stage, query, response and audit contracts                                   |
| `apps/api/src/modules/candidates/{models,pipeline,routes,service}.ts` | Pipeline models, scoped operations, production gates and terminal resume protection |
| `apps/api/src/modules/{jobs/pagination,organizations/routes}.ts`      | Reused cursor and router wiring                                                     |
| `apps/api/test/jobs.test.ts`                                          | Isolated replica-set regressions                                                    |
| `apps/web/src/features/workspace/workspace-pages.tsx`                 | Existing audit label compatibility                                                  |

## Limitations

Counts are exact within a request and can change between pages. Note edit history is represented by audit references and timestamps. Application history records stage changes only. The work was verified using synthetic data on an isolated replica set. No live Atlas configuration or records were used.

## Verification and readiness

**Ready for synthetic-data development, pending human approval.** Typecheck, lint and the production build passed. All 239 tests passed across 11 files, preserving the 230-test baseline and adding nine replica-set regressions. npm audit reported zero known advisories.

The new tests covered the lifecycle and terminal states, job eligibility, exact counts, scoped pagination, role and tenant denials, stale and revoked sessions, note attribution and concurrency, uncertain acknowledgement, atomic audit rollback, concurrent job closure and production gating. No application data was read or written in Atlas.

## Phase 6B · Pipeline workspace

Open **Recruitment pipeline** from a job, or follow the job pipeline link from an application list or detail. Candidate profiles show the current API stage for each application. The board uses exact counts returned by the server and pages of up to five cards per stage. The stage selector jumps between the eight desktop columns and switches the visible column on mobile. Card names come from the authorized candidate endpoint.

Dragging a card and activating its **Move** button use the same confirmation dialog. The dialog shows the permitted destinations and requires a reason for backward moves, rejection and withdrawal. Closed jobs and terminal applications have no pipeline write controls. The application detail page shows paginated history, recruiter notes and authorized PDF downloads. Original authors can edit their notes using the latest saved note version. Attribution uses **You** and the API's member IDs because the history and note contracts carry IDs.

Stage and note writes send the current version and existing session and CSRF headers. A version conflict reloads the saved record. An interrupted or uncertain write is never replayed automatically. A tab-local review marker contains only account, workspace and application IDs and a flag. It survives same-tab navigation and refresh. The application requires an explicit acknowledgement after successfully reading the latest stage, history and notes before enabling another pipeline write.

### Limitations

- Counts are exact at the time of the board read. The counts and card pages are separate requests and can reflect edits made between requests. Refresh restarts the board from the first pages.
- Reconciliation shows saved state at read time. It cannot prove the outcome of a delayed commit. The review marker does not coordinate across tabs or storage resets. The API continues to enforce versions on stage and note edits in every session.
- The design uses the existing authorization and development-only guards. The pipeline records decisions. Interview scheduling, offer delivery and automated decisions remain outside this phase.

### Implementation paths

- `apps/web/src/features/recruitment/pipeline-*.{ts,tsx}` and `apps/web/src/pipeline.css` contain the UI, client, transition affordances and reconciliation state.
- Jobs, application detail and application lists link the workflow into the workspace. The expected-session client validates pipeline query destinations before issuing requests.
- `apps/web/test/recruitment.test.tsx` covers scoped requests, counts, cursors, reason validation, keyboard focus, drag-and-drop, conflicts, uncertain writes, author-only editing and read-only states.

### Verification and visual review

Typecheck, lint and production build passed. All 246 tests passed across 11 files, preserving the 239-test baseline and adding seven frontend regressions. After the stage selector refinement, the affected source passed targeted lint and build checks and all 25 tests in the recruitment frontend suite passed again.

Chrome ran the built app and real development API against an isolated local WiredTiger replica set. The run verified job navigation, lane counts and paging, the desktop stage jump, the mobile stage switch, keyboard activation and focus restoration, a move through simulated drag events, required-reason feedback, a versioned note edit, persisted history and an authorized synthetic PDF download. Board and detail had no page overflow at the tested widths of 1440, 390 and 320 pixels. No uncaught browser exceptions occurred. The temporary browser profile, replica set and PDF files were removed. Atlas was outside this run.

| Screen               | Desktop                                                 | Mobile                                                |
| -------------------- | ------------------------------------------------------- | ----------------------------------------------------- |
| Recruitment pipeline | [1440 px](screenshots/phase-6b/pipeline-desktop.png)    | [390 px](screenshots/phase-6b/pipeline-mobile.png)    |
| Application details  | [1440 px](screenshots/phase-6b/application-desktop.png) | [390 px](screenshots/phase-6b/application-mobile.png) |

**Ready for synthetic-data development and human visual review.**
