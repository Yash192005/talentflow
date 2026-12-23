import { lazy, Suspense, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  ChevronDown,
  ClipboardList,
  LayoutDashboard,
  MailPlus,
  Settings2,
  Users,
} from 'lucide-react';
import type { Organization } from '@talentflow/shared';
import { Feedback, Pending } from '../../components/auth-controls';
import { AuthError, type Identity } from '../auth/client';
import { organizationApi } from './client';
import { ErrorPanel, Heading } from './controls';
import { canManage, denied, roleText, workspaceReadError, type HandleError } from './state';
import { Organizations } from './entry';
import { WorkspaceLink } from './navigation';
import { Navigation, workspacePath, type Navigate, type Section } from './routes';
import {
  Audit,
  Invitations,
  LeaveWorkspace,
  OrganizationSettings,
  Team,
  WorkspaceOverview,
} from './workspace-pages';

import { Recruitment } from '../recruitment/workspace';
import { canRecruit } from '../recruitment/client';
import { Jobs, type DraftMemory } from '../jobs/jobs';
const InterviewsWorkspace = lazy(async () => ({
  default: (await import('../interviews/workspace')).InterviewsWorkspace,
}));
const AnalyticsDashboard = lazy(async () => ({
  default: (await import('../analytics/dashboard')).AnalyticsDashboard,
}));
const navigation = [
  { page: 'overview', label: 'Overview', Icon: LayoutDashboard },
  { page: 'jobs', label: 'Jobs', Icon: BriefcaseBusiness },
  { page: 'candidates', label: 'Candidates', Icon: Users },
  { page: 'applications', label: 'Applications', Icon: ClipboardList },
  { page: 'interviews', label: 'Interviews', Icon: CalendarDays },
  { page: 'team', label: 'Team', Icon: Users },
  { page: 'invitations', label: 'Invitations', Icon: MailPlus },
  { page: 'settings', label: 'Organization settings', Icon: Settings2 },
  { page: 'audit', label: 'Audit history', Icon: ClipboardList },
] as const;

interface TenantProps {
  jobRoute: string;
  memory: DraftMemory;
  id: string;
  section: Section;
  identity: Identity;
  onError: HandleError;
  navigate: Navigate;
  render: (
    body: ReactNode,
    workspace?: { name: string; label: string; sidebar: ReactNode },
  ) => ReactNode;
}

function WorkspaceNavigation({
  org,
  section,
  identity,
  navigate,
  onError,
}: {
  org: Organization;
  section: Section;
  identity: Identity;
  navigate: Navigate;
  onError: HandleError;
}) {
  const [open, setOpen] = useState(false);
  const links = navigation.filter(({ page }) =>
    page === 'candidates' || page === 'applications' || page === 'interviews'
      ? canRecruit(org.role)
      : ['overview', 'jobs', 'team'].includes(page) || canManage(org.role),
  );
  return (
    <>
      <div className="workspace-switcher">
        <button
          className="workspace-switcher-button"
          type="button"
          aria-description="Switch workspace"
          aria-expanded={open}
          aria-controls="workspace-choices"
          onClick={() => setOpen(!open)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setOpen(false);
          }}
        >
          <span className="workspace-icon">
            <Building2 size={18} aria-hidden="true" />
          </span>
          <span className="workspace-switcher-current">
            <strong>{org.name}</strong> <span>{roleText[org.role]}</span>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        {open && (
          <div
            className="workspace-switcher-panel"
            id="workspace-choices"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setOpen(false);
                document.querySelector<HTMLButtonElement>('.workspace-switcher-button')?.focus();
              }
            }}
          >
            <Navigation.Provider
              value={(next, replace) => {
                setOpen(false);
                navigate(next, replace);
              }}
            >
              <Organizations identity={identity} navigate={navigate} onError={onError} switcher />
            </Navigation.Provider>
          </div>
        )}
      </div>
      <nav aria-label="Workspace navigation">
        {links.map(({ page, label, Icon }) => (
          <WorkspaceLink
            href={workspacePath(org.id, page)}
            key={page}
            className={'nav-link' + (section === page ? ' active' : '')}
            aria-current={section === page ? 'page' : undefined}
            onClick={() => setOpen(false)}
          >
            <Icon size={18} aria-hidden="true" />
            {label}
          </WorkspaceLink>
        ))}
      </nav>
    </>
  );
}

export function Tenant({
  jobRoute,
  memory,
  id,
  section,
  identity,
  onError,
  navigate,
  render,
}: TenantProps) {
  const api = useMemo(
    () => organizationApi(identity.sessionId).tenant(id),
    [identity.sessionId, id],
  );
  const [org, setOrg] = useState<Organization | null>(null);
  const [failure, setFailure] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [revision, setRevision] = useState(0);
  const [notice, setNotice] = useState('');

  useLayoutEffect(() => {
    const controller = new AbortController();
    void api
      .detail(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setOrg(value);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof AuthError && error.code === 'ORGANIZATION_NOT_FOUND')
          setUnavailable(true);
        else setFailure(workspaceReadError(error, onError));
      });
    return () => controller.abort();
  }, [api, revision, onError]);

  function checkAgain() {
    setOrg(null);
    setFailure('');
    setUnavailable(false);
    setRevision((value) => value + 1);
  }
  function onReadError(error: unknown) {
    if (error instanceof AuthError && error.code === 'INTERVIEWS_DISABLED')
      return 'Interviews are unavailable in this environment.';
    if (error instanceof AuthError && error.code === 'PIPELINE_DISABLED')
      return 'The recruitment pipeline is available in development only.';
    if (error instanceof AuthError && error.code === 'ORGANIZATION_NOT_FOUND') {
      setOrg(null);
      setUnavailable(true);
      return '';
    }
    if (
      error instanceof AuthError &&
      error.status === 403 &&
      error.code !== 'INVITATIONS_DISABLED'
    ) {
      if (!notice) {
        setNotice('Workspace permissions changed. Access was checked again.');
        checkAgain();
      }
      return 'You don’t have permission to view this information.';
    }
    return workspaceReadError(error, onError);
  }
  function onWriteError(error: unknown) {
    if (error instanceof AuthError && error.code === 'INTERVIEWS_DISABLED')
      return onReadError(error);
    if (error instanceof AuthError && error.code === 'PIPELINE_DISABLED') return onReadError(error);
    if (error instanceof AuthError && error.code === 'ORGANIZATION_NOT_FOUND')
      return onReadError(error);
    if (denied(error) && error instanceof AuthError && error.code !== 'INVITATIONS_DISABLED') {
      setNotice('The action was denied. Workspace access was checked again.');
      checkAgain();
      return '';
    }
    return onError(error);
  }
  if (unavailable)
    return render(
      <div className="workspace-stack">
        <Heading title="Workspace unavailable" />
        <p>
          This workspace is unavailable to your account. Choose another organization or ask an owner
          for a new invitation.
        </p>
        <div>
          <WorkspaceLink className="action secondary" href="/organizations">
            View your workspaces
          </WorkspaceLink>
        </div>
      </div>,
    );
  if (failure) return render(<ErrorPanel message={failure} retry={checkAgain} />);
  if (!org) return render(<Pending>Checking workspace access…</Pending>);

  const props = { org, api, onError: onReadError, onWriteError };
  const permitted =
    section === 'candidates' || section === 'applications' || section === 'interviews'
      ? canRecruit(org.role)
      : section === 'jobs' || section === 'overview' || section === 'team' || canManage(org.role);
  const current = navigation.find((item) => item.page === section)!;
  return render(
    <div className="workspace-stack" key={section}>
      <Feedback>{notice}</Feedback>
      {!permitted ? (
        <div className="workspace-stack">
          <Heading
            title="Access denied"
            description="Your current role doesn’t include access to this page."
          />
          <div>
            <WorkspaceLink className="action secondary" href={workspacePath(org.id)}>
              Workspace overview
            </WorkspaceLink>
          </div>
        </div>
      ) : (
        <>
          {section === 'overview' &&
            (canRecruit(org.role) ? (
              <Suspense fallback={<Pending>Opening recruitment analytics…</Pending>}>
                <AnalyticsDashboard org={org} session={identity.sessionId} onError={onReadError} />
              </Suspense>
            ) : (
              <WorkspaceOverview org={org} />
            ))}
          {section === 'jobs' && (
            <Jobs
              {...props}
              route={jobRoute}
              session={identity.sessionId}
              account={identity.user.id}
              navigate={navigate}
              memory={memory}
            />
          )}
          {(section === 'candidates' || section === 'applications') && (
            <Recruitment
              org={org}
              onError={onReadError}
              onWriteError={onWriteError}
              section={section}
              route={jobRoute}
              session={identity.sessionId}
              account={identity.user.id}
              navigate={navigate}
            />
          )}
          {section === 'interviews' && (
            <Suspense fallback={<Pending>Opening Interviews…</Pending>}>
              <InterviewsWorkspace
                organization={org.id}
                session={identity.sessionId}
                account={identity.user.id}
                route={jobRoute}
                onError={onReadError}
                onWriteError={onWriteError}
                navigate={navigate}
              />
            </Suspense>
          )}
          {section === 'team' && <Team {...props} />}
          {section === 'invitations' && <Invitations {...props} />}
          {section === 'settings' && <OrganizationSettings {...props} onUpdated={setOrg} />}
          {section === 'audit' && <Audit {...props} />}
          {(section === 'team' || section === 'settings') && (
            <LeaveWorkspace {...props} onLeft={() => navigate('/organizations', true)} />
          )}
        </>
      )}
    </div>,
    {
      name: org.name,
      label: permitted ? current.label : 'Access denied',
      sidebar: (
        <WorkspaceNavigation
          key={section}
          org={org}
          section={section}
          identity={identity}
          navigate={navigate}
          onError={onError}
        />
      ),
    },
  );
}
