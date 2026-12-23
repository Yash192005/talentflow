# TalentFlow AI 2.0

TalentFlow is a recruitment workspace built with React, TypeScript, Express and MongoDB. It follows a hiring team’s work from job setup through candidate review, interviews and reporting.

**Portfolio status** · The public landing page and restricted reviewer demo are prepared for launch approval. Real candidate-data production remains blocked pending the [Phase 11 requirements](docs/phase-11-report.md).

![TalentFlow recruitment overview showing dashboard cards and hiring trends with synthetic data](docs/screenshots/phase-10/dashboard-desktop.png)

## Features

- **Workspaces and jobs.** Organization-scoped roles, membership and audit history. Draft, publish, pause or close job postings with version checks.
- **Candidates and pipelines.** Candidate profiles, job applications, an eight-stage pipeline, transition history and recruiter notes.
- **Resume analysis and requirement coverage.** A MongoDB-backed worker extracts page-cited evidence. Deterministic matching distinguishes evidenced, uncertain and missing requirements. The application does not rank candidates or automate hiring decisions.
- **Interviews and analytics.** Calendar and agenda views, conflict-aware scheduling, structured feedback, job and date filters, and historical funnel metrics.

| Pipeline                                                          | Resume evidence                                                 | Interviews                                                       |
| ----------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------- |
| [View screenshot](docs/screenshots/phase-6b/pipeline-desktop.png) | [View screenshot](docs/screenshots/phase-7/results-desktop.png) | [View screenshot](docs/screenshots/phase-9/calendar-desktop.png) |

## Architecture

```mermaid
flowchart LR
  browser["Browser"] -->|HTTPS| edge["Caddy reverse proxy"]
  edge --> web["React and Vite static build"]
  edge -->|Same-origin API| api["Express modular monolith"]
  api -->|Tenant-scoped reads and transactions| mongo[("MongoDB replica set")]
  worker["Offline resume worker"] -->|Claim, lease and complete| mongo
  api --> storage[("Private resume storage")]
  worker -->|Read generated PDF| storage
```

The npm workspace contains `apps/web` (React, Vite, Tailwind and CSS), `apps/api` (Express, Mongoose and Pino), and `packages/shared` (Zod contracts). Vitest covers browser-facing components and API behavior. Replica-set tests verify transaction and tenant behavior on disposable MongoDB. See [architecture](docs/architecture.md) and the [authorization matrix](docs/authorization-matrix.md).

## Run locally

Use Node **22.23+ within 22.x** or **24.15+ within 24.x**, npm 10+, and MongoDB 8 on a local replica set. Docker Compose can start the loopback-only development database.

```powershell
npm ci
Copy-Item .env.example apps/api/.env
Copy-Item apps/web/.env.example apps/web/.env
docker compose up -d mongo
npm run dev
```

If the environment files already exist, keep their values and check them against the examples. On macOS or Linux use `cp` in place of `Copy-Item`. Open [the workspace](http://localhost:5173/) or [the portfolio landing page](http://localhost:5173/welcome). Vite proxies the same-origin API. MongoDB-backed development features require the replica-set URI from the example. Keep local records synthetic and keep real credentials and production URIs outside the repository.

## Restricted reviewer demo

On a Docker host, generate a fresh 32-byte hex reviewer password and store it in a file outside the repository. Give the container only file-read access to that secret, then set `PORTFOLIO_PASSWORD_PATH` to its absolute host path.

```sh
docker compose -f compose.portfolio.yaml up --build --wait
```

Open [the local portfolio](https://localhost/welcome), then choose **Open demo**. Caddy uses a local CA for `localhost`. Trust only the specific local CA for your own verification or use the explicit CA path with the smoke script. Sign in as `reviewer@talentflow.example.invalid` with the generated password. Share the password privately with approved reviewers. Refresh the disposable fixture volumes as a deliberate reset when sample dates age out.

The stack seeds one fictional workspace with jobs, candidates, applications, stage history and an interview. Its offline worker processes a generated PDF. The API denies public submission, uploads, self-registration, workspace edits and visitor-triggered AI calls. Use this profile for a hosted portfolio. The older `compose.demo.yaml` runs development mode and is for trusted loopback use.

## Verification and operations

```sh
npm run typecheck
npm run lint
npm run test
npm run build
npm audit --audit-level=high
```

MongoDB integration tests acquire a pinned local binary on first run and require loopback access. Production deployment secrets are mounted as files. Health is `GET /api/v1/health`. Readiness is `GET /api/v1/ready` and returns 503 until required dependencies are available. The root GitHub Actions workflow runs the quality checks and boots the isolated portfolio stack for an HTTPS smoke test.

Production sessions use HttpOnly Secure cookies, CSRF protection, per-request tenant membership checks, and revocation. Production public careers, anonymous applications and external resume AI remain gated. The portfolio database and files are disposable and must stay separate from all development, staging and production datasets. See the [Phase 12 launch report](docs/phase-12-report.md) for actual verification, hosting options and publication blockers.
