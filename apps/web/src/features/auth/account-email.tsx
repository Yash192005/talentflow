import { useEffect, useLayoutEffect, useState, type FormEvent } from 'react';
import { Feedback, Field, Pending } from '../../components/auth-controls';
import { authApi, messageFor } from './client';
import { passwordError, passwordGuidance } from './validation';
import { useWrite } from '../workspace/state';

type Purpose = 'enroll' | 'recover';
function readLink(): { token: string; purpose: Purpose } | null {
  const fragment = new URLSearchParams(window.location.hash.slice(1));
  const token = fragment.get('token'),
    purpose = fragment.get('purpose');
  return token &&
    /^[A-Za-z0-9_-]{43}$/.test(token) &&
    (purpose === 'enroll' || purpose === 'recover')
    ? { token, purpose }
    : null;
}

export function AccountEmail({ onDone }: { onDone: () => void }) {
  const [link, setLink] = useState(readLink);
  const [capabilities, setCapabilities] = useState<{ enroll: boolean; recover: boolean }>();
  const [purpose, setPurpose] = useState<Purpose>('recover');
  const [notice, setNotice] = useState('');
  const [issue, setIssue] = useState('');
  const [loadError, setLoadError] = useState('');
  const write = useWrite(messageFor);
  useLayoutEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', '/account-email');
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    void authApi
      .emailCapabilities(abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) {
          setCapabilities(value);
          if (!value.recover && value.enroll) setPurpose('enroll');
        }
      })
      .catch((error: unknown) => {
        if (!abort.signal.aborted) setLoadError(messageFor(error));
      });
    return () => abort.abort();
  }, []);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (write.busy) return;
    const fields = new FormData(event.currentTarget);
    setIssue('');
    if (!link) {
      const email = String(fields.get('email') ?? '').trim();
      void write.run(
        (signal) => authApi.requestAccountEmail({ email, purpose }, signal),
        () => setNotice('If eligible, you’ll receive an email with a link to continue.'),
      );
      return;
    }
    const password = String(fields.get('password') ?? '');
    const error = passwordError(password, true);
    if (error || password !== fields.get('confirm')) {
      setIssue(error || 'Passwords must match.');
      return;
    }
    void write.run(
      (signal) =>
        authApi.completeAccountEmail(
          {
            ...link,
            password,
            ...(link.purpose === 'enroll'
              ? { fullName: String(fields.get('fullName') ?? '') }
              : {}),
          },
          signal,
        ),
      () => {
        setLink(null);
        onDone();
      },
    );
  }
  const enabled =
    capabilities &&
    (link ? capabilities[link.purpose] : capabilities.enroll || capabilities.recover);
  return (
    <div className="auth-card">
      <h1>
        {link
          ? link.purpose === 'enroll'
            ? 'Verify email and create account'
            : 'Choose a new password'
          : 'Account email'}
      </h1>
      <Feedback>{issue || write.error || loadError}</Feedback>
      <Feedback positive>{notice}</Feedback>
      {!capabilities && !loadError && <Pending>Checking account options…</Pending>}
      {capabilities && !enabled && <p>This email action is unavailable.</p>}
      {enabled && !notice && (
        <form onSubmit={submit} className="auth-form">
          {link ? (
            <>
              {link.purpose === 'enroll' && (
                <Field name="fullName" label="Full name" required autoComplete="name" />
              )}
              <Field
                name="password"
                label="New password"
                required
                secret
                autoComplete="new-password"
                hint={passwordGuidance}
              />
              <Field
                name="confirm"
                label="Confirm password"
                required
                secret
                autoComplete="new-password"
              />
            </>
          ) : (
            <>
              <label className="form-field">
                Email action
                <select
                  value={purpose}
                  onChange={(event) =>
                    setPurpose(event.currentTarget.value === 'enroll' ? 'enroll' : 'recover')
                  }
                >
                  {capabilities?.recover && <option value="recover">Reset password</option>}
                  {capabilities?.enroll && (
                    <option value="enroll">Create a verified account</option>
                  )}
                </select>
              </label>
              <Field name="email" label="Work email" type="email" autoComplete="email" required />
            </>
          )}
          <button className="action primary" type="submit" disabled={write.busy}>
            {write.busy ? 'Submitting…' : link ? 'Save password' : 'Send email'}
          </button>
        </form>
      )}
      <button className="action secondary" type="button" onClick={onDone}>
        Back to sign in
      </button>
    </div>
  );
}
