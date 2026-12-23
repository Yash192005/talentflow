# Phase 8 · Candidate Match Analysis

Candidate Match Analysis compares the current job requirements with saved Phase 7 resume evidence. Recruiters can run and review a match from application details. The job's application list shows the evidenced count in each applicable category when a current result exists. Matching uses no new model calls.

## Comparison rules

| Category                      | Rule                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required and preferred skills | Normalize Unicode, case, whitespace and dash variants. Match a controlled skill vocabulary with literal token boundaries and explicit aliases. Count aliases once and classify a skill in the required category when both lists contain it.                                                                                                                       |
| Relevant experience           | Use dated experience excerpts that explicitly mention a supported skill on the job. Accept one closed `YYYY-MM` range per excerpt and count complete months strictly inside the boundaries. Merge overlapping ranges. Unknown, ambiguous and ongoing dates do not increase the documented duration. A maximum alone does not qualify a candidate or exclude them. |
| Explicit qualifications       | Match supported degree and credential phrases against education and certification excerpts. Other requirements stay uncertain for recruiter review and link back to the original job.                                                                                                                                                                             |
| Sensitive information         | Compare only job skills, experience and explicit qualifications. Skip recognized sensitive requirements or excerpts. Return the matched term or dated fragment and its PDF page instead of the complete excerpt.                                                                                                                                                  |

Coverage is shown independently for each category as evidenced, not evidenced or uncertain. No combined score, comparison between applicants or decision is produced. A documented excerpt does not verify a qualification. Incomplete resume evidence can leave a genuine qualification undocumented.

The vocabulary and date format are intentionally narrow. Free-text requirements, close synonyms, unusual date formats, implicit relevance and ambiguous wording require human judgment. Sensitive-term filtering is a conservative lexical check, not comprehensive semantic classification. The synthetic-development gate remains required.

## Authorization and versioning

All detail requests use `/api/v1/organizations/:organizationId/applications/:applicationId/match`. GET returns the current state. POST creates or returns the comparison for the caller's expected input versions. POST `/review` additionally checks the result ID and review revision. OWNER, ADMIN and RECRUITER use the existing candidate permission, expected session and CSRF protections. Reads use a consistent MongoDB snapshot. Mutations reuse tenant write locking, session revalidation and atomic audit events. They leave the application, pipeline and original Phase 7 result unchanged.

The unique result index covers tenant, application, job ID and revision, resume ID, Phase 7 analysis ID, evidence digest and matching algorithm version. The digest tracks the immutable source excerpt content independently of Phase 7's review metadata. A changed input hides stale evidence and list indicators until a recruiter runs an updated comparison. The listing query returns counts only. Previous result versions remain private and are excluded from current reads. The client re-reads an uncertain result before the user can deliberately submit again.

Matching requires Phase 7 in the dedicated loopback synthetic environment. The local Phase 7 mode works for synthetic fixtures without a Gemini key. Production stays disabled, and the existing Gemini fixture and upload restrictions remain in effect. See [Phase 7 setup](phase-7-report.md).

## Files

- `apps/api/src/modules/candidate-match/` contains the deterministic engine, persisted model, service and API.
- `packages/shared/src/candidate-match.ts` defines the match and coverage contracts.
- `apps/web/src/features/recruitment/candidate-match.tsx` and `apps/web/src/candidate-match.css` implement the detail and list views.

## Verification and visual review

- Typecheck, lint and production build passed. All 266 automated tests passed across 13 files, preserving the 257-test baseline and adding nine focused regressions.
- Chrome exercised the built app, private API and an isolated local MongoDB replica set using a generated synthetic PDF. It verified automatic overlap removal, page citations, saved recruiter review, coverage in the job applicant listing, and invalidation after a job edit. The application version remained unchanged. No page overflow occurred at 1440, 390 and 320 px, and the run reported no uncaught browser errors.
- The synthetic database, PDF and browser profile were removed. No Gemini calls or Atlas access occurred.

[Desktop match](screenshots/phase-8/match-desktop.png) · [Mobile review](screenshots/phase-8/match-mobile.png) · [Job applicant coverage](screenshots/phase-8/job-coverage-desktop.png)
