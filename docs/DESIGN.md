# TalentFlow design system

## Foundations

| Role                       | Token          | Value     |
| -------------------------- | -------------- | --------- |
| Brand and headings         | `--tf-navy`    | `#102A43` |
| Primary actions and focus  | `--tf-blue`    | `#2563EB` |
| Accent and positive status | `--tf-teal`    | `#0F766E` |
| App background             | `--tf-bg`      | `#F8FAFC` |
| Surfaces                   | `--tf-surface` | `#FFFFFF` |
| Primary text               | `--tf-text`    | `#0F172A` |
| Secondary text             | `--tf-muted`   | `#64748B` |

The type stack starts with Inter and falls back to the local system sans. No remote font is required. Titles use a compact leading and a 24–34 px responsive scale. Form labels use 13 px, input text uses 16 px, and supporting copy uses 12–14 px. Use 6–8 px between related labels and controls, 14–18 px between fields or sections, and 16–36 px inside cards. Inputs and actions use 8 px corners, settings cards use 12 px, and the authentication card uses 16 px. Reserve the light shadow for the authentication card.

## Patterns

- **Authentication layout.** Give the form slightly more width than the navy panel. Center a narrow card and place the wordmark above it. The original CSS illustration uses abstract application, people and review symbols. Below 800 px the visual panel gives way to a single-column form.
- **Forms.** Keep labels visible and associate hints and validation with the input. Place field feedback below the control and move focus to the first invalid field on submit. Use the correct browser autocomplete purpose. Password toggles have accessible action labels and accept pasted passwords. The backend determines length, allowed characters and required fields.
- **Actions and status.** Use blue for the primary action, an outlined surface for secondary actions, and red for removing a session. Buttons have a 44 px minimum height. Preserve text while showing progress, use a status announcement for success, and announce failures through an alert. Reduced motion freezes the spinner while preserving its text.
- **Account settings.** Use aligned description and control columns on desktop, then stack below 660 px. Read-only email remains selectable. List only timestamps and session identity reported by the API. Confirm revocation in a native modal with Cancel receiving initial focus. The current session receives a meaningful status.
- **Shell and identity.** Share the wordmark, show signed-in identity and provide a direct sign-out action. Compact mobile navigation uses a named disclosure. Reserve blue selection styling for the active route. Keep workspace links to available pages.

The implementation lives in `apps/web/src/auth.css`, `components/auth-controls.tsx`, `layouts/auth-layout.tsx` and `layouts/app-layout.tsx`. The references informed the split layout, restrained forms and stacked settings. The supplied reference artwork was not reused.

## Organization workspaces

- **Setup.** Pair a workspace-creation form with an invitation entry form using white panels and blue or teal borders. Stack the two paths on smaller screens. Show only fields the API supports.
- **Workspace shell.** Use the existing wordmark with a switcher above organization links. Show the current workspace and role together, and separate account-level navigation from organization controls. On narrow screens the sidebar uses the existing navigation disclosure. The header retains the organization and section while the sidebar is closed.
- **Directory and audit.** Use semantic tables with descriptive column headings on desktop and stack each row with visible field labels at narrow widths. Render names, roles, statuses and dates from the API. Audit rows use the recorded IDs and a native details control for request correlation.
- **Permissions and feedback.** Use named empty, loading, error, and access-denied states. Use native dialogs with focus initially on Cancel for membership changes and removals. The list reloads after successful updates and busy actions cannot be submitted twice.

Workspace styles live in `apps/web/src/workspace.css`. Shared controls for workspace headings, roles, confirmation, pagination, and retry feedback live in `apps/web/src/features/workspace/controls.tsx`.

## Jobs and careers

Use the existing navy wordmark, blue primary action, teal publication state and system type stack. Keep workspace headings and filters above a semantic table. Pair locations with workplace arrangements and write status as text alongside color. At 800 px and below, show labeled rows with touch-sized links. Use a single column for narrow filters and for form controls below 660 px. The four form panels group job information, description, skills and experience, and optional compensation. Place guidance before the panels and focus the first invalid field.

Use the shared native confirmation dialog for lifecycle actions. Cancel receives initial focus. Explain permanent closure explicitly. Preserve preformatted line breaks and allow long words to wrap. Public pages use a centered column with a navy heading, teal edge and a linked list of published titles. Shared job content uses a reading column and facts panel that stack on small screens. See `apps/web/src/jobs.css` and [desktop and mobile examples](phase-4-report.md#phase-4b-screenshots).

## Candidate and application screens

Candidate and application directories use the existing workspace shell, navy headings, white surfaces and mobile table labels. Candidate initials provide a stable visual anchor without using invented photographs. The profile gives contact details and application history separate space. Application detail identifies the submitted contact snapshot and links to the current candidate record. The public application form uses the careers heading and a single reading column, label-associated errors, a native file picker and a focused confirmation heading. PDF attachment actions download the file and avoid embedded previews.
