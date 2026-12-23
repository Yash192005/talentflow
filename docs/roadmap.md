# Controlled roadmap

## Phase 1 — Engineering Foundation (implemented)

- npm workspaces with React/TypeScript/Vite/Tailwind, Express/TypeScript, Mongoose and shared Zod contracts.
- Validated server configuration, explicit CORS, security headers, JSON limits, request IDs and structured logging.
- MongoDB connection lifecycle, application liveness, dependency readiness and bounded shutdown.
- Responsive overview shell with actual service checks, loading/failure states and a useful 404.
- Strict typechecking, lint/format checks, Vitest/Supertest and browser-component tests.
- Setup documentation and architectural decision records.

See [the Phase 1 report](phase-1-report.md) for verification evidence and environmental limits.

## Phase 2B — Authentication backend

The API and frontend support account creation, session cookies, profile updates, password changes and owner-scoped session revocation. The desktop and narrow mobile layouts and live browser journey have been verified. The Phase 2C security audit, Phase 2D remediation and final live development checks are recorded in the Phase 2 report.

## Phase 3 — Multi-tenancy and RBAC

Organization, membership, invitation, and audit APIs use verified tenant scope and isolated replica-set transaction tests. The workspace UI and invitation flow are implemented. Phase 3C auditing and Phase 3D remediation established the current transaction and session safeguards.

## Phase 4A — Job management backend

The tenant job API supports drafts, editing, lifecycle transitions, search, filtering, and audit records. The read-only public careers API is available in development. Phase 4B frontend work is pending human review.

## Future phase proposals — unimplemented

1. Build the Phase 4B job management and read-only careers interfaces after approval.
2. Design candidate and application workflows, validation, tenant-scoped indexes and persistence rules.
3. Implement recruitment collaboration, search and audit behavior, with accessibility and integration tests.
4. Evaluate AI assistance only after data handling, consent, evaluation and human-review requirements are approved.
5. Establish deployment automation, operational telemetry, backup/restore exercises and security review against actual production requirements.

The scope and acceptance criteria of each future phase must be agreed separately. Redis, BullMQ, Gemini, microservices and speculative business models have not been introduced.
