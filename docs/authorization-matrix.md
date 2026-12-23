# Organization authorization matrix

Roles belong to a membership in one organization. The same authenticated person can be OWNER in one organization and VIEWER in another. Every organization route first verifies the server-side session and its public session context. A dash means the action is forbidden for that role.

| Action within an accessible organization                                  | OWNER | ADMIN                       | RECRUITER | HIRING_MANAGER | VIEWER |
| ------------------------------------------------------------------------- | ----- | --------------------------- | --------- | -------------- | ------ |
| Read organization                                                         | Yes   | Yes                         | Yes       | Yes            | Yes    |
| Read limited team roster                                                  | Yes   | Yes                         | Yes       | Yes            | Yes    |
| Update organization name                                                  | Yes   | Yes                         | —         | —              | —      |
| List invitations in development                                           | Yes   | Yes                         | —         | —              | —      |
| Create/revoke RECRUITER, HIRING_MANAGER and VIEWER invites in development | Yes   | Yes                         | —         | —              | —      |
| Create/revoke ADMIN invites in development                                | Yes   | —                           | —         | —              | —      |
| Change roles or remove RECRUITER, HIRING_MANAGER or VIEWER                | Yes   | Yes, only among these roles | —         | —              | —      |
| Assign ADMIN or change/remove an existing ADMIN                           | Yes   | —                           | —         | —              | —      |
| Assign OWNER, alter or remove the protected owner                         | —     | —                           | —         | —              | —      |
| Read organization audit events                                            | Yes   | Yes                         | —         | —              | —      |
| Leave the organization                                                    | —     | Yes                         | Yes       | Yes            | Yes    |
| List and read organization jobs                                           | Yes   | Yes                         | Yes       | Yes            | Yes    |
| Create and edit jobs                                                      | Yes   | Yes                         | Yes       | —              | —      |
| Publish, pause, resume and close jobs                                     | Yes   | Yes                         | Yes       | —              | —      |

An authenticated account can create a new organization and becomes OWNER there. Organization listing returns only active memberships. An invited recipient can accept in development before membership exists by presenting the invitation token with the exact normalized account email. These routes do not grant an existing member additional privileges from a request body.

Authorization uses the central policy in `apps/api/src/modules/organizations/policy.ts`. Job permissions belong to the active membership in the selected organization. Lifecycle requirements and version checks apply independently of role. The separate development careers API exposes the public projection of PUBLISHED jobs without tenant membership. Candidate, hiring approval, and AI permissions remain outside this matrix.

## Phase 5A candidate and application permissions

| Operation                                    | OWNER | ADMIN | RECRUITER | HIRING_MANAGER | VIEWER |
| -------------------------------------------- | ----- | ----- | --------- | -------------- | ------ |
| Candidate list, detail and PII               | Yes   | Yes   | Yes       | No             | No     |
| Create and versioned update of candidates    | Yes   | Yes   | Yes       | No             | No     |
| Manual applications and application reads    | Yes   | Yes   | Yes       | No             | No     |
| Associate and download resumes where enabled | Yes   | Yes   | Yes       | No             | No     |

The `candidate:manage` permission is checked independently of job read access. Existing job permissions are unchanged. Development anonymous submission is a separate route with no ability to read candidates, applications or resumes. See [candidate management](candidate-management.md).

## Phase 6A pipeline permissions

| Operation                                                | OWNER | ADMIN | RECRUITER | HIRING_MANAGER | VIEWER |
| -------------------------------------------------------- | ----- | ----- | --------- | -------------- | ------ |
| Development pipeline listings, counts, history and notes | Yes   | Yes   | Yes       | No             | No     |
| Permitted stage transitions and note creation            | Yes   | Yes   | Yes       | No             | No     |
| Edit a note originally authored by the current user      | Yes   | Yes   | Yes       | No             | No     |

The pipeline uses `candidate:manage`. Job status and terminal state restrictions still apply to authorized roles. All Phase 6A endpoints are disabled in production. No role can edit notes authored by another user. See [recruitment pipeline](recruitment-pipeline.md).
