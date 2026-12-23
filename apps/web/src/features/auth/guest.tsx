import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { Field, Feedback, Pending } from '../../components/auth-controls';
import { authApi, messageFor } from './client';
import { emailError, nameError, passwordError, passwordGuidance } from './validation';

export function GuestForm({
  register,
  portfolio = false,
  notice,
  recoveryError,
  onLogin,
  onRegistered,
  onNavigate,
}: {
  register: boolean;
  portfolio?: boolean;
  notice: string;
  recoveryError: string;
  onLogin: (input: { email: string; password: string }) => Promise<void>;
  onRegistered: () => void;
  onNavigate: (path: string) => void;
}) {
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const [accountEmail, setAccountEmail] = useState(false);
  useEffect(() => {
    if (register || portfolio) return;
    const controller = new AbortController();
    void authApi
      .emailCapabilities(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setAccountEmail(value.recover || value.enroll);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [register, portfolio]);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const values = new FormData(form);
    const fullName = String(values.get('fullName') ?? '');
    const email = String(values.get('email') ?? '')
      .trim()
      .toLowerCase();
    const password = String(values.get('password') ?? '');
    const next = {
      fullName: register ? nameError(fullName) : undefined,
      email: emailError(email),
      password: passwordError(password, register),
      confirm: register && values.get('confirm') !== password ? 'Passwords must match.' : undefined,
    };
    setErrors(next);
    setFailure('');
    const first = Object.entries(next).find(([, error]) => error);
    if (first) {
      (form.elements.namedItem(first[0]) as HTMLInputElement | null)?.focus();
      return;
    }
    setBusy(true);
    try {
      if (register) {
        await authApi.register({ fullName: fullName.trim(), email, password });
        if (active.current) {
          form.reset();
          onRegistered();
        }
      } else {
        await onLogin({ email, password });
      }
    } catch (error) {
      if (active.current) setFailure(messageFor(error));
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <div className="auth-card">
      <h1>{register ? 'Create your account' : 'Sign in to TalentFlow'}</h1>
      <p>
        {register
          ? 'Set up your account with your work email.'
          : 'Use your work email to access your workspace.'}
      </p>
      <Feedback positive>{notice}</Feedback>
      <Feedback>{failure || recoveryError}</Feedback>
      <form className="auth-form" noValidate onSubmit={submit} aria-busy={busy}>
        {register && (
          <Field
            label="Full name"
            name="fullName"
            autoComplete="name"
            error={errors.fullName}
            required
            disabled={busy}
          />
        )}
        <Field
          label="Work email"
          name="email"
          type="email"
          autoComplete={register ? 'email' : 'username'}
          error={errors.email}
          required
          disabled={busy}
        />
        <Field
          label="Password"
          name="password"
          secret
          autoComplete={register ? 'new-password' : 'current-password'}
          error={errors.password}
          {...(register ? { hint: passwordGuidance } : {})}
          required
          disabled={busy}
        />
        {register && (
          <Field
            label="Confirm password"
            name="confirm"
            secret
            autoComplete="new-password"
            error={errors.confirm}
            required
            disabled={busy}
          />
        )}
        <button className="action primary" disabled={busy} type="submit">
          {busy ? (
            <Pending>{register ? 'Creating account…' : 'Signing in…'}</Pending>
          ) : (
            <>
              {register ? 'Create account' : 'Sign in'} <ArrowRight size={17} aria-hidden="true" />
            </>
          )}
        </button>
      </form>
      {portfolio ? (
        <p className="auth-switch">
          Sign in with the access details supplied by the portfolio owner.
        </p>
      ) : (
        <p className="auth-switch">
          {register ? 'Already have an account?' : 'New to TalentFlow?'}{' '}
          <a
            href={register ? '/login' : '/register'}
            onClick={(event) => {
              if (
                event.button !== 0 ||
                event.metaKey ||
                event.altKey ||
                event.ctrlKey ||
                event.shiftKey
              )
                return;
              event.preventDefault();
              onNavigate(register ? '/login' : '/register');
            }}
          >
            {register ? 'Sign in' : 'Create an account'}
          </a>
        </p>
      )}
      {!register && accountEmail && (
        <p className="auth-switch">
          <a
            href="/account-email"
            onClick={(event) => {
              if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)
                return;
              event.preventDefault();
              onNavigate('/account-email');
            }}
          >
            Email verification and password recovery
          </a>
        </p>
      )}
    </div>
  );
}
