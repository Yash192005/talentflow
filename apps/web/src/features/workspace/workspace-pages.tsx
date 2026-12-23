import { useState, type FormEvent } from 'react';
import { Building2, ClipboardList, Copy, MailPlus, Settings2, Users } from 'lucide-react';
import { z } from 'zod';
import type {
  AuditAction,
  ManagedRole,
  Organization,
  OrganizationMember,
} from '@talentflow/shared';
import { Field, Feedback, Pending } from '../../components/auth-controls';
import type { TenantApi } from './client';
import { Confirm, DateValue, ErrorPanel, Heading, More, Role, RoleSelect } from './controls';
import {
  canManage,
  canManageMember,
  organizationNameError,
  rolesFor,
  roleText,
  usePages,
  useWrite,
  type HandleError,
} from './state';
import { WorkspaceLink } from './navigation';
import { parseInvitation, workspacePath } from './routes';

export interface PageProps {
  org: Organization;
  api: TenantApi;
  onError: HandleError;
  onWriteError: HandleError;
}
export function WorkspaceOverview({ org }: Pick<PageProps, 'org'>) {
  const links = [
    {
      page: 'team',
      label: 'Team',
      description: 'See who has access to this workspace.',
      Icon: Users,
    },
    ...(canManage(org.role)
      ? ([
          {
            page: 'invitations',
            label: 'Invitations',
            description: 'Invite people and review pending links.',
            Icon: MailPlus,
          },
          {
            page: 'settings',
            label: 'Settings',
            description: 'Update the workspace name.',
            Icon: Settings2,
          },
          {
            page: 'audit',
            label: 'Audit history',
            description: 'Review workspace changes and access events.',
            Icon: ClipboardList,
          },
        ] as const)
      : []),
  ] as const;
  return (
    <div className="workspace-stack">
      <Heading title={org.name} description="Workspace overview" />
      <section className="workspace-overview-banner">
        <span className="workspace-icon">
          <Building2 size={23} aria-hidden="true" />
        </span>
        <dl>
          <div>
            <dt>Your role</dt>
            <dd>
              <Role role={org.role} />
            </dd>
          </div>
          <div>
            <dt>Workspace created</dt>
            <dd>
              <DateValue value={org.createdAt} />
            </dd>
          </div>
        </dl>
      </section>
      <div className="workspace-quick-links">
        {links.map(({ page, label, description, Icon }) => (
          <WorkspaceLink
            className="workspace-panel workspace-quick-link"
            key={page}
            href={workspacePath(org.id, page)}
          >
            <span className="workspace-icon">
              <Icon size={19} aria-hidden="true" />
            </span>
            <span>
              <strong>{label}</strong>
              <span>{description}</span>
            </span>
          </WorkspaceLink>
        ))}
      </div>
    </div>
  );
}

type TeamAction =
  | { kind: 'remove'; member: OrganizationMember }
  | { kind: 'role'; member: OrganizationMember; role: ManagedRole };
function MemberActions({
  member,
  roles,
  choose,
}: {
  member: OrganizationMember;
  roles: readonly ManagedRole[];
  choose: (action: TeamAction) => void;
}) {
  const [role, setRole] = useState(member.role as ManagedRole);
  return (
    <div className="workspace-actions workspace-member-actions">
      <RoleSelect value={role} roles={roles} onChange={setRole} />
      <button
        className="action secondary"
        type="button"
        disabled={role === member.role}
        aria-label={'Change role for ' + (member.fullName ?? 'this member')}
        onClick={() => choose({ kind: 'role', member, role })}
      >
        Change role
      </button>
      <button
        className="action danger-outline"
        type="button"
        aria-label={'Remove ' + (member.fullName ?? 'this member')}
        onClick={() => choose({ kind: 'remove', member })}
      >
        Remove
      </button>
    </div>
  );
}
export function Team({ org, api, onError, onWriteError }: PageProps) {
  const list = usePages(api.members, onError);
  const [selected, select] = useState<TeamAction>();
  const [notice, setNotice] = useState('');
  const mutation = useWrite(onWriteError);
  const roles = rolesFor(org.role);
  const target = selected?.member.fullName ?? 'this member';
  const removing = selected?.kind === 'remove';
  return (
    <div className="workspace-stack">
      <Heading title="Team" description="Review workspace membership and access.">
        {canManage(org.role) && (
          <WorkspaceLink className="action primary" href={workspacePath(org.id, 'invitations')}>
            Invite members
          </WorkspaceLink>
        )}
      </Heading>
      <Feedback positive>{notice}</Feedback>
      {list.error && <ErrorPanel message={list.error} retry={list.reload} />}
      {!list.page && list.pending && <Pending>Loading team…</Pending>}
      {list.page &&
        (list.page.items.length ? (
          <div className="workspace-table-frame">
            <table className="workspace-table" aria-label="Team members">
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Role</th>
                  <th scope="col">Joined</th>
                  {roles.length > 0 && <th scope="col">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {list.page.items.map((member) => (
                  <tr key={member.id}>
                    <th scope="row">{member.fullName ?? 'Unavailable name'}</th>
                    <td data-label="Role">
                      <Role role={member.role} />
                    </td>
                    <td data-label="Joined">
                      <DateValue value={member.joinedAt} />
                    </td>
                    {roles.length > 0 && (
                      <td data-label="Actions">
                        {canManageMember(org.role, member.role) ? (
                          <MemberActions
                            key={member.role}
                            roles={roles}
                            member={member}
                            choose={(action) => {
                              mutation.clear();
                              setNotice('');
                              select(action);
                            }}
                          />
                        ) : (
                          <span aria-label="No actions available">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="workspace-panel">No active members to display.</div>
        ))}
      {list.page?.nextCursor && <More pending={list.pending} more={list.more} />}
      {selected && (
        <Confirm
          title={removing ? 'Remove workspace access?' : 'Change membership role?'}
          description={
            selected.kind === 'remove'
              ? target + ' will lose access to this workspace immediately.'
              : 'Change ' + target + '’s role to ' + roleText[selected.role] + '?'
          }
          action={removing ? 'Remove member' : 'Confirm role change'}
          danger={removing}
          busy={mutation.busy}
          error={mutation.error}
          onClose={() => select(undefined)}
          onConfirm={() =>
            void mutation.run(
              async (signal) => {
                if (selected.kind === 'remove') await api.remove(selected.member.id, signal);
                else await api.changeRole(selected.member.id, selected.role, signal);
              },
              () => {
                select(undefined);
                setNotice(removing ? 'Member removed.' : 'Membership role updated.');
                list.reload();
              },
            )
          }
        />
      )}
    </div>
  );
}

export function Invitations({ org, api, onError, onWriteError }: PageProps) {
  const list = usePages(api.invitations, onError);
  const roles = rolesFor(org.role);
  const [role, setRole] = useState<ManagedRole>('VIEWER');
  const [validation, setValidation] = useState('');
  const [link, setLink] = useState('');
  const [notice, setNotice] = useState('');
  const [copyError, setCopyError] = useState('');
  const [selected, select] = useState<{ id: string; email: string }>();
  const mutation = useWrite(onWriteError);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = String(new FormData(form).get('email') ?? '')
      .trim()
      .toLowerCase();
    const valid = email.length <= 254 && z.email().safeParse(email).success;
    setValidation(valid ? '' : 'Enter a valid email address.');
    setLink('');
    setNotice('');
    setCopyError('');
    if (!valid) {
      (form.elements.namedItem('email') as HTMLInputElement).focus();
      return;
    }
    void mutation.run(
      (signal) => api.invite(email, role, signal),
      (result) => {
        if ('delivered' in result) {
          setLink('');
          setNotice('Invitation submitted for email delivery.');
          list.reload();
          return;
        }
        const parsed = parseInvitation(result.link);
        if (parsed?.organizationId === org.id && parsed.token === result.token) {
          setLink(new URL(result.link, window.location.origin).href);
          setNotice('Invitation created. Copy the link before leaving this page.');
        } else
          setNotice(
            'Invitation created, but the returned link could not be verified. Revoke it and try again.',
          );
        form.reset();
        list.reload();
      },
    );
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setNotice('Invitation link copied.');
      setCopyError('');
    } catch {
      setCopyError('Couldn’t copy automatically. Select and copy the link from the field.');
    }
  }
  return (
    <div className="workspace-stack">
      <Heading
        title="Invitations"
        description="Generate a development invitation link to share directly with the recipient. No email is sent."
      />
      {!list.page && list.pending && <Pending>Loading invitations…</Pending>}
      {list.error && <ErrorPanel message={list.error} retry={list.reload} />}
      {(list.page || (list.pending && link)) && (
        <>
          <section className="settings-card">
            <div>
              <h2>Create invitation</h2>
              <p>
                Links are valid for 24 hours. The signed-in recipient must use the invited email
                address.
              </p>
            </div>
            <div className="workspace-stack">
              <form
                className="workspace-stack"
                onSubmit={submit}
                noValidate
                aria-busy={mutation.busy}
              >
                <Field
                  label="Invited email"
                  name="email"
                  type="email"
                  autoComplete="off"
                  disabled={mutation.busy}
                  required
                  maxLength={254}
                  error={validation}
                />
                <RoleSelect
                  roles={roles}
                  value={role}
                  onChange={setRole}
                  disabled={mutation.busy}
                />
                {!selected && <Feedback>{mutation.error}</Feedback>}
                <button
                  type="submit"
                  className="action primary settings-submit"
                  disabled={mutation.busy}
                >
                  {mutation.busy ? <Pending>Creating…</Pending> : 'Create invitation'}
                </button>
              </form>
              <Feedback positive>{notice}</Feedback>
              <Feedback>{copyError}</Feedback>
              {link && (
                <div className="workspace-stack">
                  <Field
                    label="One-time invitation link"
                    value={link}
                    readOnly
                    autoComplete="off"
                    onFocus={(event) => event.currentTarget.select()}
                  />
                  <div>
                    <button type="button" className="action secondary" onClick={() => void copy()}>
                      <Copy size={16} aria-hidden="true" /> Copy link
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
          {list.page && (
            <section className="workspace-stack">
              <h2>Invitation history</h2>
              {list.page.items.length ? (
                <div className="workspace-table-frame">
                  <table className="workspace-table" aria-label="Invitations">
                    <thead>
                      <tr>
                        <th scope="col">Recipient</th>
                        <th scope="col">Role</th>
                        <th scope="col">Status</th>
                        <th scope="col">Expires</th>
                        <th scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.page.items.map((invite) => (
                        <tr key={invite.id}>
                          <th scope="row">{invite.email}</th>
                          <td data-label="Role">
                            <Role role={invite.role} />
                          </td>
                          <td data-label="Status">
                            <span
                              className={'workspace-status status-' + invite.status.toLowerCase()}
                            >
                              {invite.status.toLowerCase()}
                            </span>
                          </td>
                          <td data-label="Expires">
                            <DateValue value={invite.expiresAt} time />
                          </td>
                          <td data-label="Actions">
                            {invite.status === 'PENDING' && roles.includes(invite.role) ? (
                              <button
                                type="button"
                                className="action danger-outline"
                                aria-label={'Revoke invitation for ' + invite.email}
                                onClick={() => {
                                  mutation.clear();
                                  select(invite);
                                }}
                              >
                                Revoke
                              </button>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="workspace-panel">No invitations have been created.</div>
              )}
              {list.page.nextCursor && <More pending={list.pending} more={list.more} />}
            </section>
          )}
        </>
      )}
      {selected && (
        <Confirm
          title="Revoke invitation?"
          description={'The link for ' + selected.email + ' will no longer work.'}
          action="Revoke invitation"
          danger
          busy={mutation.busy}
          error={mutation.error}
          onClose={() => select(undefined)}
          onConfirm={() =>
            void mutation.run(
              (signal) => api.revoke(selected.id, signal),
              () => {
                setLink('');
                setNotice('Invitation revoked.');
                select(undefined);
                list.reload();
              },
            )
          }
        />
      )}
    </div>
  );
}

export function OrganizationSettings({
  org,
  api,
  onWriteError,
  onUpdated,
}: PageProps & {
  onUpdated: (organization: Organization) => void;
}) {
  const [name, setName] = useState(org.name);
  const [validation, setValidation] = useState('');
  const [notice, setNotice] = useState('');
  const mutation = useWrite(onWriteError);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const error = organizationNameError(name.trim());
    setValidation(error);
    setNotice('');
    if (error) {
      (event.currentTarget.elements.namedItem('name') as HTMLInputElement).focus();
      return;
    }
    void mutation.run(
      (signal) => api.update(name.trim(), signal),
      (next) => {
        setName(next.name);
        onUpdated(next);
        setNotice('Organization settings saved.');
      },
    );
  }
  return (
    <div className="workspace-stack">
      <Heading title="Organization settings" description="Manage the details of this workspace." />
      <section className="settings-card">
        <div>
          <h2>General</h2>
          <p>Set the name members see in workspace navigation.</p>
        </div>
        <form className="workspace-stack" onSubmit={save} noValidate aria-busy={mutation.busy}>
          <Field
            label="Organization name"
            name="name"
            autoComplete="organization"
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.currentTarget.value)}
            error={validation}
            disabled={mutation.busy}
            required
          />
          <Feedback>{mutation.error}</Feedback>
          <Feedback positive>{notice}</Feedback>
          <button
            type="submit"
            className="action primary settings-submit"
            disabled={mutation.busy || name.trim() === org.name}
          >
            {mutation.busy ? <Pending>Saving…</Pending> : 'Save changes'}
          </button>
        </form>
      </section>
    </div>
  );
}
export function LeaveWorkspace({
  org,
  api,
  onWriteError,
  onLeft,
}: PageProps & { onLeft: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const mutation = useWrite(onWriteError);
  if (org.role === 'OWNER') return null;
  return (
    <section className="settings-card workspace-leave">
      <div>
        <h2>Leave workspace</h2>
        <p>You’ll lose access and need a new invitation to return.</p>
      </div>
      <button
        className="action danger-outline settings-submit"
        type="button"
        onClick={() => {
          mutation.clear();
          setConfirm(true);
        }}
      >
        Leave workspace
      </button>
      {confirm && (
        <Confirm
          title="Leave this workspace?"
          description={'You’ll lose access to ' + org.name + '.'}
          action="Confirm leaving"
          danger
          busy={mutation.busy}
          error={mutation.error}
          onClose={() => setConfirm(false)}
          onConfirm={() => void mutation.run(api.leave, onLeft)}
        />
      )}
    </section>
  );
}

const actionLabels: Record<AuditAction, string> = {
  JOB_CREATED: 'Job created',
  JOB_UPDATED: 'Job updated',
  JOB_PUBLISHED: 'Job published',
  JOB_PAUSED: 'Job paused',
  JOB_RESUMED: 'Job resumed',
  JOB_CLOSED: 'Job closed',
  CANDIDATE_CREATED: 'Candidate created',
  CANDIDATE_UPDATED: 'Candidate updated',
  APPLICATION_SUBMITTED: 'Application submitted',
  MANUAL_APPLICATION_CREATED: 'Manual application created',
  RESUME_ASSOCIATED: 'Resume associated',
  RESUME_RETENTION_REQUESTED: 'Resume deletion requested',
  APPLICATION_STAGE_CHANGED: 'Application stage changed',
  RECRUITER_NOTE_CREATED: 'Recruiter note created',
  RECRUITER_NOTE_UPDATED: 'Recruiter note updated',
  RESUME_ANALYSIS_QUEUED: 'Resume analysis queued',
  RESUME_ANALYSIS_RETRIED: 'Resume analysis retried',
  RESUME_ANALYSIS_REVIEWED: 'Resume analysis reviewed',
  CANDIDATE_MATCH_CREATED: 'Candidate match created',
  CANDIDATE_MATCH_REVIEWED: 'Candidate match reviewed',
  INTERVIEW_SCHEDULED: 'Interview scheduled',
  INTERVIEW_RESCHEDULED: 'Interview rescheduled',
  INTERVIEW_COMPLETED: 'Interview completed',
  INTERVIEW_CANCELLED: 'Interview cancelled',
  INTERVIEW_NO_SHOW: 'Interview marked no-show',
  INTERVIEW_FEEDBACK_CREATED: 'Interview feedback submitted',
  INTERVIEW_FEEDBACK_UPDATED: 'Interview feedback updated',
  ORGANIZATION_CREATED: 'Workspace created',
  ORGANIZATION_UPDATED: 'Workspace settings updated',
  INVITATION_CREATED: 'Invitation created',
  INVITATION_REVOKED: 'Invitation revoked',
  INVITATION_ACCEPTED: 'Invitation accepted',
  MEMBER_ROLE_CHANGED: 'Membership role changed',
  MEMBER_REMOVED: 'Member removed',
  MEMBER_LEFT: 'Member left',
};
export function Audit({ api, onError }: PageProps) {
  const list = usePages(api.audit, onError);
  return (
    <div className="workspace-stack">
      <Heading
        title="Audit history"
        description="Review recorded changes to this workspace. Actor and target identifiers are shown as recorded by the API."
      />
      {list.error && <ErrorPanel message={list.error} retry={list.reload} />}
      {!list.page && list.pending && <Pending>Loading audit history…</Pending>}
      {list.page &&
        (list.page.items.length ? (
          <div className="workspace-table-frame">
            <table className="workspace-table" aria-label="Audit history">
              <thead>
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col">Actor ID</th>
                  <th scope="col">Target ID</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {list.page.items.map((event) => (
                  <tr key={event.id}>
                    <th scope="row">
                      {actionLabels[event.action]}
                      <details className="audit-request">
                        <summary>Request ID</summary>
                        <code>{event.requestId}</code>
                      </details>
                    </th>
                    <td data-label="Actor ID">
                      <code>{event.actorId ?? 'Public submission'}</code>
                    </td>
                    <td data-label="Target ID">
                      <code>{event.targetId}</code>
                    </td>
                    <td data-label="When">
                      <DateValue value={event.timestamp} time />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="workspace-panel">No audit events have been recorded.</div>
        ))}
      {list.page?.nextCursor && <More pending={list.pending} more={list.more} />}
    </div>
  );
}
