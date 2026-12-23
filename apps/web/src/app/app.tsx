import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppLayout } from '../layouts/app-layout';
import { AuthLayout } from '../layouts/auth-layout';
import { Feedback, Pending } from '../components/auth-controls';
import { NotFoundPage } from '../pages/not-found-page';
import { OverviewPage } from '../pages/overview-page';
import {
  authApi,
  AuthError,
  isUnauthorized,
  messageFor,
  type Identity,
} from '../features/auth/client';
import { GuestForm } from '../features/auth/guest';
import { AccountEmail } from '../features/auth/account-email';
import { AccountSettings } from '../features/auth/settings';

import { AcceptInvitation, Onboarding, Organizations } from '../features/workspace/entry';
import { Tenant } from '../features/workspace/tenant';
import {
  Navigation,
  invitePath,
  parseInvitation,
  safeDestination,
  tenantRoute,
  type InvitationSecret,
  type Navigate,
} from '../features/workspace/routes';

const portfolioWorkspace = import.meta.env.VITE_PORTFOLIO === 'true';
const isGuestRoute = (path: string) =>
  path === '/login' || (!portfolioWorkspace && (path === '/register' || path === '/account-email'));
type AuthState =
  | { kind: 'checking' | 'guest' }
  | { kind: 'failed'; message: string }
  | { kind: 'signed-in'; identity: Identity };

import { Careers } from '../features/jobs/careers';
import type { DraftMemory, Snapshot } from '../features/jobs/jobs';
const Portfolio = lazy(async () => ({ default: (await import('../pages/portfolio')).Portfolio }));
export function App() {
  const path = window.location.pathname;
  if (path === '/welcome' || path === '/demo')
    return (
      <Suspense fallback={<Pending>Loading portfolio…</Pending>}>
        <Portfolio access={path === '/demo'} />
      </Suspense>
    );
  if (path.startsWith('/careers/') && !portfolioWorkspace) return <Careers path={path} />;
  return (
    <>
      {portfolioWorkspace && (
        <aside className="portfolio-mode">
          Synthetic reviewer demo · Read-only <a href="/welcome">Back to portfolio</a>
        </aside>
      )}
      <WorkspaceApp />
    </>
  );
}
function WorkspaceApp() {
  const [state, setState] = useState<AuthState>({ kind: 'checking' });
  const [revision, setRevision] = useState(0);
  const [path, setPath] = useState(window.location.pathname);
  const [notice, setNotice] = useState('');
  const [loginIssue, setLoginIssue] = useState('');
  const [logout, setLogout] = useState({ busy: false, error: '' });
  const destination = useRef('/');
  const [invitation, setInvitation] = useState<InvitationSecret | null>(() =>
    window.location.pathname === invitePath ? parseInvitation(window.location.href) : null,
  );
  const lastUser = useRef<string | null>(null);
  const authVersion = useRef(0);
  const [memory] = useState<DraftMemory>(() => {
    let current: Snapshot | null = null;
    return {
      get current() {
        return current;
      },
      store(value) {
        current = value;
      },
    };
  });
  const session = state.kind === 'signed-in' ? state.identity.sessionId : null;
  useLayoutEffect(() => {
    if (
      state.kind === 'guest' ||
      (memory.current &&
        (memory.current.path !== path || (session && memory.current.session !== session)))
    )
      memory.store(null);
  }, [memory, path, session, state.kind]);
  const guestRoute = isGuestRoute(path);
  const channel = useRef<BroadcastChannel | null>(null);
  const refresh = useCallback(() => {
    authVersion.current += 1;
    setState({ kind: 'checking' });
    setRevision((value) => value + 1);
    setLogout({ busy: false, error: '' });
  }, []);
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const authEvents = new BroadcastChannel('talentflow-auth');
    channel.current = authEvents;
    authEvents.onmessage = (event) => {
      if (event.data === 'changed') refresh();
    };
    return () => {
      channel.current = null;
      authEvents.close();
    };
  }, [refresh]);

  const navigate = useCallback<Navigate>((next, replace = false) => {
    if (next !== window.location.pathname || window.location.hash || window.location.search) {
      if (replace) window.history.replaceState(null, '', next);
      else window.history.pushState(null, '', next);
    }
    setPath(next);
    if (next !== invitePath && !isGuestRoute(next)) setInvitation(null);
  }, []);
  const captureInvitation = useCallback(() => {
    if (window.location.pathname !== invitePath || !window.location.hash) return;
    const secret = parseInvitation(window.location.href);
    window.history.replaceState(null, '', invitePath);
    setInvitation(secret);
  }, []);
  useLayoutEffect(() => {
    if (window.location.pathname === invitePath && window.location.hash)
      window.history.replaceState(null, '', invitePath);
  }, []);

  const signedIn = useCallback((identity: Identity) => {
    if (lastUser.current && lastUser.current !== identity.user.id) setInvitation(null);
    lastUser.current = identity.user.id;
    setState({ kind: 'signed-in', identity });
  }, []);
  const end = useCallback(
    (message: string) => {
      authVersion.current += 1;
      lastUser.current = null;
      setInvitation(null);
      setState({ kind: 'guest' });
      destination.current = '/';
      setNotice(message);
      setLoginIssue('');
      setLogout({ busy: false, error: '' });
      navigate('/login', true);
      channel.current?.postMessage('changed');
    },
    [navigate],
  );
  const onError = useCallback(
    (error: unknown) => {
      if (isUnauthorized(error)) {
        end('Your session has ended. Sign in again.');
        return '';
      }
      if (error instanceof AuthError && error.code === 'SESSION_CONTEXT_CHANGED') {
        refresh();
        return '';
      }
      if (error instanceof AuthError && error.code === 'AUTH_UNCONFIRMED') {
        setState({ kind: 'failed', message: messageFor(error) });
        return '';
      }
      return messageFor(error);
    },
    [end, refresh],
  );

  useEffect(() => {
    const controller = new AbortController();
    const version = authVersion.current;
    const isCurrent = () => !controller.signal.aborted && version === authVersion.current;
    void authApi
      .me(controller.signal)
      .then((identity) => {
        if (!isCurrent()) return;
        signedIn(identity);
        if (isGuestRoute(window.location.pathname)) {
          navigate(destination.current, true);
          destination.current = '/';
        }
      })
      .catch((error) => {
        if (!isCurrent()) return;
        if (isUnauthorized(error)) {
          if (lastUser.current !== null) {
            lastUser.current = null;
            setInvitation(null);
          }
          setState({ kind: 'guest' });
          const current = window.location.pathname;
          if (!isGuestRoute(current)) {
            destination.current = safeDestination(current);
            navigate('/login');
          }
        } else setState({ kind: 'failed', message: messageFor(error) });
      });
    return () => controller.abort();
  }, [revision, navigate, signedIn]);

  useEffect(() => {
    const sync = () => {
      setNotice('');
      captureInvitation();
      const current = window.location.pathname;
      if (current !== invitePath && !isGuestRoute(current)) setInvitation(null);
      if (state.kind === 'signed-in' && isGuestRoute(current)) navigate('/');
      else if (state.kind === 'guest' && !isGuestRoute(current)) {
        destination.current = safeDestination(current);
        navigate('/login');
      } else setPath(current);
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    const focus = () => {
      if (state.kind === 'signed-in') refresh();
    };
    window.addEventListener('focus', focus);
    window.addEventListener('popstate', sync);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('focus', focus);
      window.removeEventListener('popstate', sync);
      window.removeEventListener('pageshow', restore);
    };
  }, [state.kind, navigate, refresh, captureInvitation]);
  useEffect(() => {
    const title =
      path === '/login'
        ? 'Sign in'
        : path === '/register'
          ? 'Create account'
          : path === '/settings/account'
            ? 'Account settings'
            : path === '/system'
              ? 'System status'
              : path === invitePath
                ? 'Workspace invitation'
                : 'Workspaces';
    document.title =
      tenantRoute(path)?.section === 'jobs' ? 'Jobs · TalentFlow AI' : title + ' · TalentFlow AI';
  }, [path]);

  async function signOut() {
    if (logout.busy || state.kind !== 'signed-in') return;
    const version = authVersion.current;
    setLogout({ busy: true, error: '' });
    try {
      await authApi.logout(state.identity.sessionId);
      if (version === authVersion.current) end('You have been signed out.');
      else {
        refresh();
        channel.current?.postMessage('changed');
      }
    } catch (error) {
      if (version === authVersion.current) setLogout({ busy: false, error: onError(error) });
    }
  }

  async function signIn(input: { email: string; password: string }) {
    setLoginIssue('');
    try {
      await authApi.login(input);
    } catch (error) {
      // A lost or invalid response does not tell us whether the cookie changed.
      if (
        error instanceof AuthError &&
        (error.status === undefined || error.status === 502 || error.status === 504)
      ) {
        setLoginIssue(messageFor(error));
        refresh();
        channel.current?.postMessage('changed');
      }
      throw error;
    }
    // Even an obsolete login may have set a cookie. Never render from the POST identity.
    setNotice('');
    refresh();
    channel.current?.postMessage('changed');
  }

  if (state.kind === 'failed')
    return (
      <AuthLayout>
        <div className="auth-card">
          <h1>Couldn’t check your session</h1>
          <Feedback>{state.message}</Feedback>
          <button className="action primary" onClick={refresh}>
            Try again
          </button>
        </div>
      </AuthLayout>
    );
  if (state.kind === 'guest' && path === '/account-email')
    return (
      <AuthLayout>
        <AccountEmail onDone={() => navigate('/login', true)} />
      </AuthLayout>
    );
  if (state.kind === 'guest' && guestRoute)
    return (
      <AuthLayout>
        <GuestForm
          key={path}
          portfolio={portfolioWorkspace}
          register={path === '/register'}
          recoveryError={path === '/login' ? loginIssue : ''}
          notice={
            notice ||
            (invitation
              ? 'Sign in with the invited email to review your workspace invitation.'
              : '')
          }
          onNavigate={navigate}
          onLogin={signIn}
          onRegistered={() => {
            setNotice(
              'You can now try signing in. If you already have an account, use your existing password.',
            );
            navigate('/login');
          }}
        />
      </AuthLayout>
    );
  if (state.kind !== 'signed-in' || guestRoute)
    return (
      <AuthLayout>
        <div className="auth-card">
          <Pending>Checking your session…</Pending>
        </div>
      </AuthLayout>
    );

  const identity = state.identity;
  const tenant = tenantRoute(path);
  const entry = { identity, navigate, onError };
  const render = (
    content: ReactNode,
    workspace?: { name: string; label: string; sidebar: ReactNode },
  ) => (
    <AppLayout
      key={path}
      path={path}
      identity={identity}
      signOut={() => void signOut()}
      signingOut={logout.busy}
      signOutError={logout.error}
      workspace={workspace}
    >
      {content}
    </AppLayout>
  );

  return (
    <Navigation.Provider value={navigate}>
      {tenant ? (
        <Tenant
          key={identity.sessionId + ':' + path}
          jobRoute={tenant.jobRoute}
          memory={memory}
          {...entry}
          id={tenant.id}
          section={tenant.section}
          render={render}
        />
      ) : (
        render(
          path === '/' || path === '/organizations' ? (
            <Organizations key={identity.sessionId + path} {...entry} start={path === '/'} />
          ) : path === '/onboarding' ? (
            <Onboarding key={identity.sessionId} {...entry} onInvitation={setInvitation} />
          ) : path === invitePath ? (
            <AcceptInvitation
              key={identity.sessionId}
              {...entry}
              invite={invitation}
              clear={() => setInvitation(null)}
            />
          ) : path === '/system' ? (
            <OverviewPage />
          ) : path === '/settings/account' ? (
            <AccountSettings
              key={identity.sessionId}
              identity={identity}
              onEnd={end}
              onError={onError}
              onUser={(user) =>
                setState((previous) =>
                  previous.kind === 'signed-in' &&
                  previous.identity.sessionId === identity.sessionId
                    ? { kind: 'signed-in', identity: { ...previous.identity, user } }
                    : previous,
                )
              }
            />
          ) : (
            <NotFoundPage />
          ),
        )
      )}
    </Navigation.Provider>
  );
}
