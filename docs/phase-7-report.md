# Phase 7 · AI resume analysis

TalentFlow extracts page-cited excerpts from PDF resumes and lets recruiters review them separately from the original application. The application, resume and pipeline records are unchanged. Analysis never scores, ranks or makes a hiring decision.

## Run with synthetic fixtures

1. Run a local MongoDB replica set and use the dedicated database `talentflow_synthetic_ai`. For example, use `mongodb://127.0.0.1:27017/talentflow_synthetic_ai?replicaSet=tfdev` for a local replica set called `tfdev`. The analysis configuration accepts a single loopback host and uses a direct connection.
2. In the API environment, set `AI_RESUME_MODE=local`, `MONGODB_URI` and the usual development `WEB_ORIGIN`. The API and worker use the existing storage ownership check and the separate `~/.talentflow-private/synthetic-ai-resumes` directory. To isolate fixture files further, give both processes the same absolute `AI_RESUME_STORAGE_ROOT`.
3. Run `npm run build`, start the development app using the usual commands, then run `npm run worker` in a separate terminal. Create a synthetic application with a text PDF, open its detail page and select **Start analysis**. Review the page-numbered excerpts against the PDF before selecting **Mark reviewed**.
4. For a Gemini pilot on synthetic files only, verify the fixture contents and authenticate with a server-side `GEMINI_API_KEY`. Set `AI_RESUME_MODE=gemini` and list the verified fixture SHA-256 digests in `AI_RESUME_SYNTHETIC_HASHES`. `GEMINI_RESUME_MODEL` supports `gemini-3.5-flash-lite` and `gemini-3.1-flash-lite`. The worker rejects a file whose bytes do not match an approved digest before making any provider call. [Gemini models](https://ai.google.dev/gemini-api/docs/models) · [Structured output](https://ai.google.dev/gemini-api/docs/structured-output)

The default is `AI_RESUME_MODE=disabled`. The local provider classifies explicit resume sections without contacting an external service. It uses conservative heading matching and can leave valid but unlabeled information unknown.

## Processing and access

- Existing OWNER, ADMIN and RECRUITER candidate permissions protect the API. Requests use the existing expected-session and CSRF guards. Start, retry and review use tenant transactions with session revalidation, and each accepted action writes its audit event atomically. Audit records contain the application ID and actor metadata.
- A unique tenant, application, resume ID and engine-version index deduplicates starts. The resume ID identifies the immutable revision in the existing storage model. Analysis is stored independently from applications, and reads resolve the current resume before selecting a result. An obsolete worker cannot publish against a newer lease or revision. An old result cannot overwrite a newer resume or engine version.
- Workers claim one record per slot through MongoDB atomic updates. They recover expired 60-second leases before new work. A lease token, revision and expiry fence completion. Each run allows three attempts with bounded backoff and at most two explicit retries after failure. The default is one slot per worker process, with a configurable maximum of four. The tenant queue caps pending work at 30.
- The text-only PDF.js subprocess uses a 5 MiB input bound, 20-page limit, 24,000 extracted-character bound and a 7-second kill deadline. It uses a 96 MiB V8 old-space limit, a 4 MiB semispace limit, RSS checks during text streaming and a capped stdout reader. It receives no environment secrets and has restricted filesystem permissions. PDF JavaScript, XFA, attachment rendering and OCR are outside this extraction path. Unreadable, encrypted and textless PDFs return distinct safe error states.
- The provider receives a maximum of 120 normalized evidence lines and 10,000 characters after filtering obvious contact and instruction-like lines. Gemini receives only numbered text, with no application, candidate or tenant IDs, pages, raw PDF or storage keys. Model output can only select existing evidence IDs. The worker validates every selection and stores only excerpts with original page numbers. Missing fields are explicitly unknown. A persistent global UTC daily cap defaults to 10 requests. Gemini calls have a 15-second timeout, output token cap and bounded response body.
- Request logs, user-facing errors and audits omit raw PDF content, prompts, provider replies and credentials. Resume excerpts remain private application data. Recruiter review records the actor, timestamp and version without changing the source or application stage.

## API

All paths are under `/api/v1/organizations/:organizationId/applications/:applicationId/resume-analysis`. Responses carry the current resume ID and analysis job state through the existing API envelope.

| Method and suffix | Request                | Effect                                                |
| ----------------- | ---------------------- | ----------------------------------------------------- |
| GET               | No body                | Current status, approved evidence and review metadata |
| POST              | `resumeId`             | Create or return the current job                      |
| POST `/retry`     | `resumeId`, `revision` | Requeue an eligible failure                           |
| POST `/review`    | `resumeId`, `revision` | Mark a completed result reviewed                      |

Stale versions and changed resume IDs return 409. The UI re-reads state after a conflict or an uncertain response and never replays a mutation.

## Limitations and production status

The design constrains what a malicious document can cause the model to emit. It cannot guarantee semantic classification or detect every form of contact information. Evidence proves that an excerpt occurs in the PDF, while accuracy of the applicant's statement still requires recruiter judgment. Image-only files require OCR elsewhere. The child limits its JavaScript heap and checks RSS but does not have an OS-enforced total memory ceiling. A production deployment would require an OS-level sandbox and resource quota, malware screening, an approved privacy and retention policy, and provider governance. Production processing and uploads remain gated.

## Verification

- **257 tests passed in 12 files.** The 246 baseline tests were preserved and 11 focused cases added for extraction, evidence validation, malformed Gemini responses, production configuration, queue deduplication, concurrent claims, lease recovery, retry, authorization, resume supersession and UI states.
- Typecheck, lint and production build passed. The npm dependency audit reported zero known vulnerabilities.
- Chrome verification used the built app, a separate worker process, an isolated WiredTiger replica set and a generated text PDF. It verified health and readiness, queueing before the worker started, extraction, page evidence, saved review and an unchanged application version. The results fit the 1440, 390 and 320 px viewport checks without page overflow. No uncaught browser errors occurred. The replica set, browser profile and resume files were removed.
- Gemini requests and malformed responses were tested with mocks in the initial verification.

### Live Gemini smoke test

Gemini 3.5 Flash-Lite returned HTTP 200 for one generated synthetic resume. The initial response included section heading IDs as evidence and Phase 7 rejected it. The provider now sends recognized headings as section markers without selectable IDs, and server-side validation still rejects heading references. The same fixture then reached `SUCCEEDED` with page-cited evidence in all seven sections. The application version stayed unchanged. The focused tests, lint and API build passed. The disposable replica set and PDF files were removed after each run.

[Queued desktop](screenshots/phase-7/queued-desktop.png) · [Results desktop](screenshots/phase-7/results-desktop.png) · [Reviewed results mobile](screenshots/phase-7/results-mobile.png)
