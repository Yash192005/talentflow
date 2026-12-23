import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Monitor, ShieldCheck } from 'lucide-react';
import { Field, Feedback, Pending, ReadOnlyField } from '../../components/auth-controls';
import { authApi, type Identity, type Session } from './client';
import { nameError, passwordError, passwordGuidance } from './validation';

type AuthActions = {
  identity: Identity;
  onUser: (user: Identity['user']) => void;
  onEnd: (notice: string) => void;
  onError: (error: unknown) => string;
};

function Profile({ identity, onUser, onError }: AuthActions) {
  const [name, setName] = useState(identity.user.fullName);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState<string>();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const issue = nameError(name);
    setInvalid(issue);
    setError('');
    setSaved('');
    if (issue) {
      (event.currentTarget.elements.namedItem('name') as HTMLInputElement).focus();
      return;
    }
    setBusy(true);
    try {
      const { user } = await authApi.profile(identity.sessionId, name.trim());
      setName(user.fullName);
      onUser(user);
      setSaved('Your name was updated.');
    } catch (error) {
      setError(onError(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-card" aria-labelledby="profile-heading">
      <div>
        <h2 id="profile-heading">Personal information</h2>
        <p>Update the name shown in your workspace.</p>
      </div>
      <form className="auth-form" noValidate onSubmit={submit} aria-busy={busy}>
        <Feedback>{error}</Feedback>
        <Feedback positive>{saved}</Feedback>
        <Field
          label="Full name"
          name="name"
          value={name}
          autoComplete="name"
          onChange={(e) => {
            setName(e.target.value);
            setSaved('');
          }}
          error={invalid}
          disabled={busy}
          required
        />
        <ReadOnlyField
          label="Work email"
          value={identity.user.email}
          hint="Your sign-in email is read-only."
        />
        <button
          className="action primary settings-submit"
          type="submit"
          disabled={busy || name === identity.user.fullName}
        >
          {busy ? <Pending>Saving…</Pending> : 'Save changes'}
        </button>
      </form>
    </section>
  );
}

function Password({ identity, onEnd, onError }: AuthActions) {
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const current = String(data.get('current') ?? '');
    const fresh = String(data.get('fresh') ?? '');
    const next = {
      current: passwordError(current, false),
      fresh:
        passwordError(fresh, true) ??
        (current === fresh ? 'Choose a different password.' : undefined),
      confirm: data.get('confirm') !== fresh ? 'Passwords must match.' : undefined,
    };
    setErrors(next);
    setError('');
    const first = Object.entries(next).find(([, error]) => error);
    if (first) {
      (form.elements.namedItem(first[0]) as HTMLInputElement).focus();
      return;
    }
    setBusy(true);
    try {
      await authApi.password(identity.sessionId, current, fresh);
      form.reset();
      onEnd('Password updated. Sign in with your new password.');
    } catch (error) {
      setError(onError(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-card" aria-labelledby="password-heading">
      <div>
        <h2 id="password-heading">Change password</h2>
        <p>Changing your password signs you out of all sessions.</p>
      </div>
      <form className="auth-form" noValidate onSubmit={submit} aria-busy={busy}>
        <Feedback>{error}</Feedback>
        <Field
          label="Current password"
          name="current"
          secret
          autoComplete="current-password"
          required
          disabled={busy}
          error={errors.current}
        />
        <div className="form-columns">
          <Field
            label="New password"
            name="fresh"
            secret
            autoComplete="new-password"
            required
            disabled={busy}
            error={errors.fresh}
            hint={passwordGuidance}
          />
          <Field
            label="Confirm new password"
            name="confirm"
            secret
            autoComplete="new-password"
            required
            disabled={busy}
            error={errors.confirm}
          />
        </div>
        <button className="action primary settings-submit" type="submit" disabled={busy}>
          {busy ? <Pending>Updating…</Pending> : 'Update password'}
        </button>
      </form>
    </section>
  );
}

function ConfirmSession({
  session,
  onClose,
  onConfirm,
  busy,
  error,
}: {
  session: Session;
  onClose: () => void;
  onConfirm: () => void;
  busy: boolean;
  error: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      className="session-dialog"
      ref={ref}
      aria-labelledby="revoke-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="revoke-title">{session.current ? 'End this session?' : 'Revoke this session?'}</h2>
      <p>
        {session.current
          ? 'You will be signed out in this browser.'
          : 'The selected session will lose access immediately.'}
      </p>
      <Feedback>{error}</Feedback>
      <div className="dialog-actions">
        <button
          type="button"
          className="action secondary"
          autoFocus
          disabled={busy}
          onClick={onClose}
        >
          Cancel
        </button>
        <button type="button" className="action danger" disabled={busy} onClick={onConfirm}>
          {busy ? <Pending>Revoking…</Pending> : 'Revoke session'}
        </button>
      </div>
    </dialog>
  );
}

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
function Sessions({ identity, onError, onEnd }: AuthActions) {
  const [sessions, setSessions] = useState<Session[]>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<Session>();
  const [revokeError, setRevokeError] = useState('');
  const [busy, setBusy] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    void authApi
      .sessions(identity.sessionId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setSessions(data.sessions);
      })
      .catch((error) => {
        if (!controller.signal.aborted) setError(onError(error));
      });
    return () => controller.abort();
  }, [revision, onError, identity.sessionId]);
  async function confirm() {
    if (!selected || busy) return;
    setBusy(true);
    setRevokeError('');
    try {
      await authApi.revoke(identity.sessionId, selected.id);
      if (selected.current) {
        onEnd('This session was ended. Sign in to continue.');
        return;
      }
      setSessions((list) => list?.filter((session) => session.id !== selected.id));
      setSelected(undefined);
      setNotice('Session revoked.');
      statusRef.current?.focus();
    } catch (error) {
      setRevokeError(onError(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-card" aria-labelledby="sessions-heading">
      <div>
        <h2 id="sessions-heading">Active sessions</h2>
        <p>Review where you’re signed in and revoke access you no longer need.</p>
      </div>
      <div>
        <div ref={statusRef} tabIndex={-1}>
          <Feedback positive>{notice}</Feedback>
        </div>
        <Feedback>{error}</Feedback>
        {error && (
          <button
            className="action secondary"
            type="button"
            onClick={() => {
              setError('');
              setSessions(undefined);
              setRevision((value) => value + 1);
            }}
          >
            Retry sessions
          </button>
        )}
        {!sessions && !error && <Pending>Loading sessions…</Pending>}
        {sessions?.length === 0 && <p className="sessions-empty">No active sessions to display.</p>}
        {!!sessions?.length && (
          <ul className="session-list">
            {sessions.map((session) => (
              <li key={session.id}>
                <span className="session-icon">
                  <Monitor size={18} aria-hidden="true" />
                </span>
                <div className="session-summary">
                  <strong>{session.current ? 'This session' : 'Another session'}</strong>
                  {session.current && (
                    <span className="current-session">
                      <ShieldCheck size={13} />
                      Current
                    </span>
                  )}
                  <div>
                    Started{' '}
                    <time dateTime={session.createdAt}>
                      {when.format(new Date(session.createdAt))}
                    </time>
                  </div>
                  <div>
                    Last active{' '}
                    <time dateTime={session.lastActivityAt}>
                      {when.format(new Date(session.lastActivityAt))}
                    </time>
                  </div>
                </div>
                <button
                  type="button"
                  className="action danger-outline"
                  aria-label={
                    'Revoke ' +
                    (session.current
                      ? 'this session'
                      : 'session started ' + when.format(new Date(session.createdAt)))
                  }
                  onClick={() => {
                    setSelected(session);
                    setRevokeError('');
                  }}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {selected && (
        <ConfirmSession
          session={selected}
          onClose={() => setSelected(undefined)}
          onConfirm={() => void confirm()}
          busy={busy}
          error={revokeError}
        />
      )}
    </section>
  );
}

export function AccountSettings(props: AuthActions) {
  return (
    <div className="account-settings">
      <div className="account-heading">
        <h1>Account settings</h1>
        <p>Manage your profile, password, and active sessions.</p>
      </div>
      <Profile {...props} />
      <Password {...props} />
      <Sessions {...props} />
    </div>
  );
}
