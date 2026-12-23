# Phase 9 · Interview Management

Recruiters can schedule numbered interview rounds from an application or the Interviews workspace. The workspace shows a weekly calendar, a 30-day upcoming list, interview details and a mobile agenda. The application page keeps a paginated interview history.

## Access and privacy

The API uses existing tenant membership, expected-session and CSRF checks. Only active OWNER, ADMIN and RECRUITER members with candidate-management permission can access interview resources or be assigned. Hiring managers and viewers retain their previous permissions. Interview queries cannot cross workspace boundaries. Calendar records show candidate and interviewer names without email addresses, phone numbers, resume content or external calendar data.

Only a currently authorized assigned interviewer can author feedback on a completed interview. Each assignment can have one feedback record per interview. Only its author can edit it, with a current feedback version. The fixed rubric captures job-related evidence in role skills, a work sample and job-related reasoning. Written observations remain separate from audit records.

Interviews are development-only in this release. Production requests are denied and no live candidate data is required.

## Schedule and lifecycle

Interview start and end are stored as MongoDB UTC dates. The record keeps the selected IANA time zone. The form rejects clock-forward gaps and requires an explicit UTC offset for repeated local times. The calendar uses the selected display time zone. Booking duration is 5 minutes to 8 hours and the start must fall within the next 366 days. Video requires an HTTPS meeting URL without embedded credentials. On-site requires a location. Phone allows an optional call location.

The interview is linked to an application and its saved job. Each application has one record per round, from 1 to 20. Reschedule a planned round on the original record. A replacement after cancellation uses a new round number. Closed jobs and terminal applications cannot receive a new booking or reschedule an existing one. Recruiters can still close out a previously recorded interview.

| Current state        | Permitted action                                                                  |
| -------------------- | --------------------------------------------------------------------------------- |
| Scheduled            | Reschedule, cancel with a reason, or record completion/no-show after the end time |
| Completed            | Read scheduling history and collect assigned feedback                             |
| Cancelled or no-show | Read history                                                                      |

All changes require the current version and append a scheduling event with actor and timestamp. Rescheduling keeps the previous and new timing and time zones. The audit stores actor, tenant and action with the relevant record ID. It omits private locations, meeting URLs, cancellation reasons and written observations. Interview outcomes never update the application or pipeline.

Availability checks and writes run under the same tenant transaction lock as application, job and membership changes. The API checks every assigned interviewer against scheduled intervals using half-open ranges so back-to-back meetings are allowed. Conflicts are tenant-local. Checking across tenants or external calendars would require a separate privacy and integration design. Cancellation releases the interval. Duplicate round numbers and feedback authors are enforced by unique indexes.

## API

All paths are under `/api/v1/organizations/:organizationId`. Lists use bounded cursors scoped to their tenant, resource and filters. Calendar windows are capped at 32 days.

| Route                                     | Operations                                           |
| ----------------------------------------- | ---------------------------------------------------- |
| `/interviews`                             | GET by date range and optional status, POST schedule |
| `/interviews/interviewers`                | GET eligible verified workspace members              |
| `/applications/:applicationId/interviews` | GET application interview history                    |
| `/interviews/:id`                         | GET details, PATCH reschedule                        |
| `/interviews/:id/outcome`                 | POST versioned cancellation, completion or no-show   |
| `/interviews/:id/history`                 | GET versioned scheduling events                      |
| `/interviews/:id/feedback`                | GET feedback, POST assigned interviewer feedback     |
| `/interviews/:id/feedback/:feedbackId`    | PATCH the author's feedback with its latest version  |

A schedule conflict or stale version returns HTTP 409. A missing or foreign interview returns 404. The UI refreshes stale records and never automatically resubmits writes with unknown outcomes.

The calendar and interview record list remain internal. This phase does not send invitations or reminders, create meeting rooms or sync calendars. Recruiters still arrange external attendance separately.

## Verification

- Typecheck, lint and production build passed. All 276 tests passed across 13 files, preserving the 266-test baseline and adding ten focused cases.
- Isolated replica-set regressions covered concurrent overlap, adjacent bookings, cursor paging, version conflicts, cancellation and rescheduling history, terminal application and closed-job restrictions, role and tenant denials, assigned feedback ownership and audit rollback. Frontend regressions covered daylight-saving gaps and repeated times, scheduling, calendar queries, cancellation and feedback.
- Chrome verified the built app and real API with synthetic data. It checked scheduling from an application, rescheduling, calendar time-zone display, completion and saved feedback. The test moved the synthetic interview into the past in the isolated database before checking completion. The application stage stayed unchanged. The final calendar, scheduling form and detail page fit the tested 1440, 390 and 320 px views without page overflow or uncaught browser exceptions.
- The disposable database and browser profile were removed. The run used no live database or external interview services.

[Weekly calendar](screenshots/phase-9/calendar-desktop.png) · [Mobile agenda](screenshots/phase-9/agenda-mobile.png) · [Scheduling form](screenshots/phase-9/schedule-desktop.png) · [Feedback and history](screenshots/phase-9/feedback-desktop.png)
