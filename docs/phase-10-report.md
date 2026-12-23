# Phase 10 · Recruitment Analytics

The authorized workspace Overview shows recruitment KPIs, application and hiring trends, historical progression, stage conversion, current application stages, source distribution, upcoming interviews and job-level performance. It uses the existing workspace design system and private API.

## Reporting semantics

The request accepts inclusive civil dates `from` and `to`, an IANA `timeZone` and an optional workspace `jobId`. The API converts the range to the half-open interval from the start of the first civil day to the start of the day after the last. Daylight-saving changes can make a local day shorter or longer than 24 hours. Trend buckets use those same local dates. The range is at most 93 days. Historical events are clipped to the report time. Scheduled interview metrics can include future appointments.

| Metric                     | Calculation                                                                                                                                                                                                                                                                                                                  |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Active jobs                | Jobs currently PUBLISHED, scoped to the workspace and optional job filter. This is a current count independent of the selected dates.                                                                                                                                                                                        |
| Applications               | Applications whose submission time falls in the range. Each application counts once, including multiple applications by one candidate to different jobs.                                                                                                                                                                     |
| Interviews                 | Interview records whose current start time falls in the range and whose status is SCHEDULED, COMPLETED or NO_SHOW. Cancelled interviews are excluded. A reschedule uses the newly saved date.                                                                                                                                |
| Hires                      | One hire per application whose first recorded HIRED transition falls in the range. Earlier submissions can contribute hires. A current HIRED status alone is insufficient.                                                                                                                                                   |
| Average time to hire       | Mean elapsed UTC duration from submission to first recorded hire, reported in 24-hour days. Only in-range hires with a valid, nonnegative duration are used. The included count is shown. An empty denominator produces an unavailable value.                                                                                |
| Sources                    | Careers portal and manual submissions by source in the selected application cohort. The denominator is the combined source count.                                                                                                                                                                                            |
| Current stage distribution | One current stage per application submitted in the range. This count includes legacy records. It is the stage at report read time.                                                                                                                                                                                           |
| Historical funnel          | Unique applications in the submission cohort that have recorded arrivals by the range end. SUBMITTED comes from the submission timestamp. Other stages require a matching arrival event at or after submission. Repeat arrivals do not add to the count. Rejected and withdrawn are shown separately from the main sequence. |
| Stage conversion           | Among cohort applications known to have reached the prior stage, the fraction whose first recorded arrival at the next stage is at or after their prior-stage arrival. A zero denominator is displayed as a dash. This is observed progression within the window, not the probability of a future move.                      |
| Upcoming interviews        | The next six scheduled appointments from report time to the beginning of the eighth local calendar day, counting today as day one. The job filter applies independently of the historical date range.                                                                                                                        |
| Job performance            | Applications, interviews, hires and mean valid time to hire for jobs with activity in the range, plus a specifically selected job even when its counts are zero. All-jobs results show the first 20 ordered by submitted application count. The job selector gives access to an individual job report.                       |

Applications currently marked HIRED without a recorded hire by the report end are identified in the cohort summary. This includes a legacy missing transition or a recorded hire after the selected range. They do not inflate in-range hire counts or durations. Long trends display seven-day groups anchored to the chosen start date. The expandable table preserves exact daily counts.

## Access, privacy and query bounds

`GET /api/v1/organizations/:organizationId/analytics` uses the existing expected-session boundary and `candidate:manage` permission. OWNER, ADMIN and RECRUITER have access in development. Hiring managers and viewers retain the limited workspace Overview. Production analytics is disabled. Aggregations project only required fields and return counts, dates, job titles and authorized links. They omit candidate names, contact data, resume content, interviewers, locations, meeting links and feedback.

The report uses one read-only MongoDB snapshot transaction through the existing tenant service. The query deadline applies to the complete report and each database operation has its own time limit. The development limit is 3,000 matching application or interview records, and 3,000 raw in-range hire events across the tenant. A dense range returns an explicit error rather than partial metrics. Existing indexes support application date windows and scheduled appointments. Additional indexes cover tenant/type/date and application/type/date for stage events, and tenant/job/status/start for interviews. First-hire lookups stop at the earliest recorded event.

## Implementation paths

- `apps/api/src/modules/analytics/` contains the aggregation pipelines, snapshot service and private route.
- `packages/shared/src/analytics.ts` defines the reporting contract. Shared civil-time helpers preserve the calendar behavior used by Phase 9.
- `apps/web/src/features/analytics/` and `apps/web/src/analytics.css` contain the Overview, filters, accessible charts, and responsive tables.

## Verification and visual review

- All 283 tests passed across 13 files. The 276 existing tests were preserved and seven focused cases were added for timezone boundaries, first-hire deduplication, stage progression, job filtering, privacy, permissions and dashboard behavior. Typecheck, lint and production build passed.
- Chrome verified the built dashboard against a disposable local MongoDB replica set containing only synthetic records. The run checked authoritative KPIs, the accessible daily trend table, job and timezone filters, and layouts at 1440, 390 and 320 px. No page overflow or uncaught browser exceptions were observed. The database and browser profile were removed. Atlas was outside this run.

[Desktop dashboard](screenshots/phase-10/dashboard-desktop.png) · [Mobile dashboard](screenshots/phase-10/dashboard-mobile.png) · [Mobile charts](screenshots/phase-10/charts-mobile.png)
