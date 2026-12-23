import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowRight, Building2, Link2 } from 'lucide-react';
import { Field, Feedback, Pending } from '../../components/auth-controls';
import type { Identity } from '../auth/client';
import { organizationApi } from './client';
import { ErrorPanel, Heading, More, Role } from './controls';
import { organizationNameError, usePages, useWrite, type HandleError } from './state';
import { WorkspaceLink } from './navigation';
import {
  invitePath,
  parseInvitation,
  workspacePath,
  type InvitationSecret,
  type Navigate,
} from './routes';

interface EntryProps {
  identity: Identity;
  navigate: Navigate;
  onError: HandleError;
}
export function Organizations({
  identity,
  navigate,
  onError,
  start = false,
  switcher = false,
}: EntryProps & {
  start?: boolean;
  switcher?: boolean;
}) {
  const api = useMemo(() => organizationApi(identity.sessionId), [identity.sessionId]);
  const state = usePages(api.organizations, onError);
  const { page } = state;
  const redirect =
    start && page && !page.nextCursor
      ? page.items.length === 0
        ? '/onboarding'
        : page.items.length === 1
          ? workspacePath(page.items[0]!.id)
          : ''
      : '';
  useEffect(() => {
    if (redirect) navigate(redirect, true);
  }, [redirect, navigate]);

  return (
    <div className="workspace-stack">
      {!switcher && (
        <Heading
          title="Your workspaces"
          description="Open an organization or create a workspace for a new team."
        >
          <WorkspaceLink className="action primary" href="/onboarding">
            Create workspace
          </WorkspaceLink>
        </Heading>
      )}
      {(redirect || (!page && state.pending)) && <Pending>Finding your workspaces…</Pending>}
      {state.error && <ErrorPanel message={state.error} retry={state.reload} />}
      {page && !redirect && (
        <>
          {page.items.length === 0 && (
            <p>No active workspaces. Create one or join with an invitation.</p>
          )}
          <ul className={'workspace-directory' + (switcher ? ' is-switcher' : '')}>
            {page.items.map((org) => (
              <li key={org.id}>
                <WorkspaceLink href={workspacePath(org.id)} className="workspace-directory-link">
                  <span className="workspace-icon">
                    <Building2 size={19} aria-hidden="true" />
                  </span>
                  <span>
                    <strong>{org.name}</strong>
                    <span className="workspace-directory-role">
                      {switcher ? <Role role={org.role} /> : null}
                    </span>
                  </span>
                  {!switcher && <Role role={org.role} />}
                  <ArrowRight size={16} aria-hidden="true" />
                </WorkspaceLink>
              </li>
            ))}
          </ul>
          {page.nextCursor && <More pending={state.pending} more={state.more} />}
        </>
      )}
      {switcher ? (
        <WorkspaceLink href="/onboarding" className="action secondary">
          Create workspace
        </WorkspaceLink>
      ) : (
        <WorkspaceLink className="workspace-inline-link" href={invitePath}>
          Join with an invitation
        </WorkspaceLink>
      )}
    </div>
  );
}

export function Onboarding({
  identity,
  navigate,
  onError,
  onInvitation,
}: EntryProps & {
  onInvitation: (secret: InvitationSecret) => void;
}) {
  const [nameError, setNameError] = useState('');
  const [linkError, setLinkError] = useState('');
  const create = useWrite(onError);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name') ?? '').trim();
    const error = organizationNameError(name);
    setNameError(error);
    if (error) {
      (form.elements.namedItem('name') as HTMLInputElement).focus();
      return;
    }
    void create.run(
      (signal) => organizationApi(identity.sessionId).create(name, signal),
      (org) => navigate(workspacePath(org.id)),
    );
  }
  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const invitation = parseInvitation(String(new FormData(form).get('link') ?? ''));
    setLinkError(invitation ? '' : 'Enter a complete TalentFlow invitation link from this site.');
    if (invitation) {
      form.reset();
      onInvitation(invitation);
      navigate(invitePath);
    } else (form.elements.namedItem('link') as HTMLInputElement).focus();
  }
  return (
    <div className="workspace-stack">
      <Heading
        title="Set up a workspace"
        description="Create a workspace for your organization, or join one with an invitation."
      />
      <div className="workspace-onboarding">
        <section className="workspace-panel workspace-stack">
          <span className="workspace-icon">
            <Building2 size={21} aria-hidden="true" />
          </span>
          <div>
            <h2>Create a workspace</h2>
            <p>You’ll be the owner and can manage workspace access.</p>
          </div>
          <form className="workspace-stack" onSubmit={submit} noValidate aria-busy={create.busy}>
            <Field
              label="Organization name"
              name="name"
              autoComplete="organization"
              required
              maxLength={120}
              error={nameError}
              disabled={create.busy}
            />
            <Feedback>{create.error}</Feedback>
            <button type="submit" className="action primary" disabled={create.busy}>
              {create.busy ? <Pending>Creating…</Pending> : 'Create workspace'}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </form>
        </section>
        <section className="workspace-panel workspace-stack">
          <span className="workspace-icon teal">
            <Link2 size={21} aria-hidden="true" />
          </span>
          <div>
            <h2>Join a workspace</h2>
            <p>
              Ask a workspace owner or admin for an invitation link and sign in with the invited
              email.
            </p>
          </div>
          <form className="workspace-stack" onSubmit={join} noValidate>
            <Field
              label="Invitation link"
              name="link"
              type="password"
              autoComplete="off"
              spellCheck={false}
              required
              error={linkError}
            />
            <button type="submit" className="action secondary">
              Review invitation
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

function invitationMessage(error: unknown, onError: HandleError) {
  const message = onError(error);
  if (error instanceof Error && 'code' in error) {
    if (error.code === 'INVITATION_UNAVAILABLE')
      return 'This invitation can’t be accepted. Make sure you’re using the invited email, or ask for a new link. It may have expired, been revoked, or already been used.';
    if (error.code === 'INVITATIONS_DISABLED')
      return 'Invitations are unavailable in this environment.';
  }
  return message;
}
export function AcceptInvitation({
  identity,
  navigate,
  onError,
  invite,
  clear,
}: EntryProps & {
  invite: InvitationSecret | null;
  clear: () => void;
}) {
  const mutation = useWrite((error) => invitationMessage(error, onError));
  return (
    <div className="workspace-stack workspace-narrow">
      <Heading title="Workspace invitation" />
      <section className="workspace-panel workspace-stack">
        {invite ? (
          <>
            <p>
              Accept this invitation as <strong>{identity.user.email}</strong>. Your role is set by
              the invitation.
            </p>
            <Feedback>{mutation.error}</Feedback>
            <div className="workspace-actions">
              <button
                type="button"
                className="action primary"
                disabled={mutation.busy}
                onClick={() =>
                  void mutation.run(
                    (signal) =>
                      organizationApi(identity.sessionId)
                        .tenant(invite.organizationId)
                        .accept(invite.token, signal),
                    (result) => {
                      clear();
                      navigate(workspacePath(result.organizationId), true);
                    },
                  )
                }
              >
                {mutation.busy ? <Pending>Accepting…</Pending> : 'Accept invitation'}
              </button>
              <button
                type="button"
                className="action secondary"
                disabled={mutation.busy}
                onClick={() => {
                  clear();
                  navigate('/organizations', true);
                }}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Open a complete invitation link or paste one in workspace setup. For your security,
              links aren’t kept after a reload.
            </p>
            <WorkspaceLink className="action secondary" href="/onboarding">
              Enter an invitation link
            </WorkspaceLink>
          </>
        )}
      </section>
    </div>
  );
}
