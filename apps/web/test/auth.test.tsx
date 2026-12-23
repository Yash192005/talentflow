import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthApi } from '../src/features/auth/client';
import { App } from '../src/app/app';

const id = '1234567890abcdefabcdef01';
const other = '1234567890abcdefabcdef02';
const requestId = '6d8d6d2a-395b-4edb-9ae2-e3de53c085cc';
const user = { id, fullName: 'Test Person', email: 'person@example.invalid' };
const identity = { user, sessionId: id };
const date = '2026-12-19T09:00:00.000Z';
const session = (id: string, current: boolean) => ({
  id,
  current,
  createdAt: date,
  lastActivityAt: date,
  expiresAt: date,
});
const success = (data: unknown, status = 200) =>
  Response.json({ success: true, data, meta: { requestId } }, { status });
const fail = (status: number, code = 'AUTH_REQUIRED', message = 'Sign in to continue.') =>
  Response.json({ success: false, error: { code, message }, meta: { requestId } }, { status });
const write = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const password = 'A synthetic passphrase';

function start(
  path: string,
  handler: (route: string, options: RequestInit) => Response | Promise<Response>,
) {
  window.history.replaceState(null, '', path);
  const fetcher = vi.fn<typeof fetch>(async (url, options = {}) => {
    const path = String(url);
    if (path.endsWith('/api/v1/organizations'))
      return success({
        items: [
          { id, name: 'First workspace', role: 'OWNER', createdAt: date, updatedAt: date },
          { id: other, name: 'Second workspace', role: 'VIEWER', createdAt: date, updatedAt: date },
        ],
        nextCursor: null,
      });
    if (path.endsWith('/health')) return success({ status: 'alive', uptimeSeconds: 0 });
    if (path.endsWith('/ready'))
      return success({ status: 'ready', dependencies: { mongodb: 'connected' } });
    return handler(
      new URL(path, window.location.origin).pathname.replace('/api/v1/auth', ''),
      options,
    );
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  return fetcher;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function authChannel() {
  const channels: TestChannel[] = [];
  class TestChannel {
    onmessage: ((event: MessageEvent) => void) | null = null;
    constructor() {
      channels.push(this);
    }
    close() {}
    postMessage(data: unknown) {
      for (const peer of channels)
        if (peer !== this) peer.onmessage?.(new MessageEvent('message', { data }));
    }
  }
  vi.stubGlobal('BroadcastChannel', TestChannel);
  return new TestChannel();
}

describe('browser authentication integration', () => {
  it('waits for session restoration before mounting private content', async () => {
    let restore: (response: Response) => void = () => {};
    start(
      '/',
      () =>
        new Promise((resolve) => {
          restore = resolve;
        }),
    );
    expect(screen.queryByRole('heading', { name: /your workspaces/i })).not.toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent('Checking your session');
    restore(success(identity));
    expect(await screen.findByRole('heading', { name: /your workspaces/i })).toBeInTheDocument();
  });

  it.each(['/login', '/register'])('keeps authenticated users out of %s', async (path) => {
    start(path, () => success(identity));
    expect(await screen.findByRole('heading', { name: /your workspaces/i })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
  });

  it('uses the real login contract and restores a safe protected destination', async () => {
    let cookieSet = false;
    const fetcher = start('/settings/account', (path) => {
      if (path === '/me') return cookieSet ? success(identity) : fail(401);
      if (path === '/sessions') return success({ sessions: [] });
      cookieSet = true;
      return success(identity);
    });
    await screen.findByRole('heading', { name: 'Sign in to TalentFlow' });
    write('Work email', 'PERSON@example.invalid');
    write('Password', password);
    click('Sign in');
    expect(await screen.findByRole('heading', { name: 'Account settings' })).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith(
      window.location.origin + '/api/v1/auth/login',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        headers: expect.objectContaining({ 'X-TalentFlow-CSRF': '1' }),
        body: JSON.stringify({ email: user.email, password }),
      }),
    );
  });

  it('shows generic invalid credentials and keeps the guest on login', async () => {
    start('/login', (path) =>
      path === '/me'
        ? fail(401)
        : fail(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'),
    );
    await screen.findByRole('heading', { name: 'Sign in to TalentFlow' });
    write('Work email', user.email);
    write('Password', password);
    click('Sign in');
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
    expect(window.location.pathname).toBe('/login');
  });

  it('validates password length and confirmation, then submits only accepted fields', async () => {
    const fetcher = start('/register', (path) =>
      path === '/me' ? fail(401) : success({ message: 'If eligible, you can now sign in.' }, 202),
    );
    await screen.findByRole('heading', { name: 'Create your account' });
    write('Full name', user.fullName);
    write('Work email', user.email);
    write('Password', 'short');
    write('Confirm password', 'different');
    click('Create account');
    expect(screen.getByLabelText('Password', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    expect(screen.getByText('Passwords must match.')).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(1);
    write('Password', password);
    write('Confirm password', password);
    click('Create account');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to TalentFlow' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('existing password');
    expect(fetcher).toHaveBeenCalledWith(
      window.location.origin + '/api/v1/auth/register',
      expect.objectContaining({
        body: JSON.stringify({ fullName: user.fullName, email: user.email, password }),
      }),
    );
  });

  it('distinguishes an unavailable API from an unauthenticated session and retries', async () => {
    let attempt = 0;
    start('/', () =>
      ++attempt === 1 ? Promise.reject(new TypeError('offline')) : success(identity),
    );
    expect(
      await screen.findByRole('heading', { name: 'Couldn’t check your session' }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/');
    click('Try again');
    expect(await screen.findByRole('heading', { name: /your workspaces/i })).toBeInTheDocument();
  });

  it('shows rate limits and an unavailable database without discarding a session', async () => {
    let attempt = 0;
    start('/settings/account', (path, opts) => {
      if (path === '/sessions') return success({ sessions: [] });
      if (opts.method === 'PATCH')
        return ++attempt === 1 ? fail(503, 'DATABASE_UNAVAILABLE') : fail(429, 'RATE_LIMITED');
      return success(identity);
    });
    await screen.findByRole('heading', { name: 'Account settings' });
    write('Full name', 'Changed');
    click('Save changes');
    expect(await screen.findByRole('alert')).toHaveTextContent('temporarily unavailable');
    click('Save changes');
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts');
    expect(window.location.pathname).toBe('/settings/account');
  });

  it('keeps protected content hidden when a gateway returns a non-API 401', async () => {
    start(
      '/settings/account',
      () => new Response('Proxy authentication required', { status: 401 }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Couldn’t check your session' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Account settings' })).not.toBeInTheDocument();
    expect(window.location.pathname).toBe('/settings/account');
  });

  it('clears the protected view on an ambiguous protected action 401 and retries via me', async () => {
    start('/settings/account', (path, options) =>
      options.method === 'PATCH'
        ? new Response(null, { status: 401 })
        : path === '/sessions'
          ? success({ sessions: [] })
          : success(identity),
    );
    await screen.findByRole('heading', { name: 'Account settings' });
    write('Full name', 'Changed');
    click('Save changes');
    expect(
      await screen.findByRole('heading', { name: 'Couldn’t check your session' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Sign in to TalentFlow' }),
    ).not.toBeInTheDocument();
    click('Try again');
    await screen.findByRole('heading', { name: 'Account settings' });
  });

  it('reconciles a session replacement notified by another tab', async () => {
    const sibling = authChannel();
    let current = identity;
    const fetcher = start('/settings/account', (path) =>
      path === '/sessions' ? success({ sessions: [] }) : success(current),
    );
    await screen.findByRole('heading', { name: 'Account settings' });
    write('Full name', 'Stale draft');
    current = { user: { ...user, id: other, fullName: 'Replacement Account' }, sessionId: other };
    sibling.postMessage('changed');
    await waitFor(() =>
      expect(screen.getByLabelText('Full name')).toHaveValue('Replacement Account'),
    );
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'PATCH')).toHaveLength(0);
  });

  it.each([false, true])(
    'reconciles a late login with the browser cookie after overlapping sign-ins (cookie changed: %s)',
    async (cookieChanged) => {
      const sibling = authChannel();
      const secondIdentity = {
        user: { ...user, id: other, fullName: 'Current Account' },
        sessionId: other,
      };
      let cookie: typeof identity | null = null;
      const firstLogin = deferred<Response>();
      const finalCheck = deferred<Response>();
      let signIns = 0;
      let holdCheck = false;
      const fetcher = start('/login', (path) => {
        if (path === '/me') {
          if (holdCheck) return finalCheck.promise;
          return cookie ? success(cookie) : fail(401);
        }
        if (path === '/login') {
          signIns++;
          if (signIns === 1) return firstLogin.promise;
          cookie = secondIdentity;
          return success(secondIdentity);
        }
        throw new Error('Unexpected request');
      });
      const submit = () => {
        write('Work email', user.email);
        write('Password', password);
        click('Sign in');
      };
      await screen.findByRole('heading', { name: 'Sign in to TalentFlow' });
      submit();
      await waitFor(() => expect(signIns).toBe(1));
      act(() => sibling.postMessage('changed'));
      await screen.findByRole('heading', { name: 'Sign in to TalentFlow' });
      submit();
      await screen.findByText('Current Account');

      holdCheck = true;
      if (cookieChanged) cookie = identity;
      await act(async () => firstLogin.resolve(success(identity)));
      expect(screen.getByRole('status')).toHaveTextContent('Checking your session');
      expect(screen.queryByText(user.fullName)).not.toBeInTheDocument();
      await act(async () => finalCheck.resolve(success(cookie)));
      expect(
        await screen.findByText(cookieChanged ? user.fullName : secondIdentity.user.fullName),
      ).toBeVisible();
      expect(
        fetcher.mock.calls.filter(([url]) => String(url).endsWith('/auth/login')),
      ).toHaveLength(2);
    },
  );

  it('never retries a stale mutation automatically after the API rejects its bound context', async () => {
    let current = identity;
    const fetcher = start('/settings/account', (path, options) => {
      if (options.method === 'PATCH') return fail(409, 'SESSION_CONTEXT_CHANGED');
      return path === '/sessions' ? success({ sessions: [] }) : success(current);
    });
    await screen.findByRole('heading', { name: 'Account settings' });
    current = { user: { ...user, id: other, fullName: 'Different Account' }, sessionId: other };
    write('Full name', 'Draft for the old account');
    click('Save changes');
    await waitFor(() =>
      expect(screen.getByLabelText('Full name')).toHaveValue('Different Account'),
    );
    const writes = fetcher.mock.calls.filter(([, options]) => options?.method === 'PATCH');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.[1]?.headers).toMatchObject({ 'X-TalentFlow-Session': id });
  });

  it.each([
    '//untrusted.invalid/api',
    'https://untrusted.invalid/api',
    '/api//v1',
    '/api/../v1',
    '/api/%2fv1',
    '/api/v1?query=1',
    '/api/v1#fragment',
    '/api/v1\\path',
    `${window.location.origin}//invalid`,
  ])('rejects API destination %s before sending credentials', async (base) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(
      createAuthApi(base, fetcher).login({ email: user.email, password }),
    ).rejects.toThrow('canonical same-origin');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('returns to sign-in when a protected write reports an expired session', async () => {
    start('/settings/account', (path, opts) =>
      path === '/sessions'
        ? success({ sessions: [] })
        : opts.method === 'PATCH'
          ? fail(401)
          : success(identity),
    );
    await screen.findByRole('heading', { name: 'Account settings' });
    write('Full name', 'Changed');
    click('Save changes');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to TalentFlow' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('session has ended');
  });

  it('revokes the backend session on logout before clearing the workspace', async () => {
    const fetcher = start('/', (path) =>
      path === '/logout' ? success({ revoked: true }) : success(identity),
    );
    await screen.findByRole('heading', { name: /your workspaces/i });
    click('Sign out');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to TalentFlow' }),
    ).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith(
      window.location.origin + '/api/v1/auth/logout',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'X-TalentFlow-Session': id }),
      }),
    );
  });

  it('updates full name with read-only email', async () => {
    start('/settings/account', (path, opts) =>
      path === '/sessions'
        ? success({ sessions: [] })
        : opts.method === 'PATCH'
          ? success({ user: { ...user, fullName: 'Updated Person' } })
          : success(identity),
    );
    await screen.findByRole('heading', { name: 'Account settings' });
    expect(screen.getByLabelText('Work email')).toHaveAttribute('readonly');
    write('Full name', 'Updated Person');
    click('Save changes');
    expect(await screen.findByText('Your name was updated.')).toBeInTheDocument();
    expect(screen.getByLabelText('Full name')).toHaveValue('Updated Person');
  });

  it('changes password and requires reauthentication', async () => {
    const fetcher = start('/settings/account', (path) =>
      path === '/sessions'
        ? success({ sessions: [] })
        : path === '/change-password'
          ? success({ reauthenticate: true })
          : success(identity),
    );
    await screen.findByRole('heading', { name: 'Account settings' });
    const next = 'My new synthetic passphrase';
    write('Current password', password);
    write('New password', next);
    write('Confirm new password', next);
    click('Update password');
    expect(
      await screen.findByRole('heading', { name: 'Sign in to TalentFlow' }),
    ).toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledWith(
      window.location.origin + '/api/v1/auth/change-password',
      expect.objectContaining({
        body: JSON.stringify({ currentPassword: password, newPassword: next }),
      }),
    );
    expect(screen.getByRole('status')).toHaveTextContent('Password updated');
  });

  it('confirms revocation of another session and ends the current one', async () => {
    // jsdom does not implement the native modal methods used by the browser.
    const fetcher = start('/settings/account', (path, opts) =>
      opts.method === 'DELETE'
        ? success({ revoked: true })
        : path === '/sessions'
          ? success({ sessions: [session(id, true), session(other, false)] })
          : success(identity),
    );
    await screen.findByText('Another session');
    fireEvent.click(screen.getByRole('button', { name: /revoke session started/i }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Another session')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /revoke session started/i }));
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke session' }),
    );
    await waitFor(() => expect(screen.queryByText('Another session')).not.toBeInTheDocument());
    expect(fetcher).toHaveBeenCalledWith(
      window.location.origin + '/api/v1/auth/sessions/' + other,
      expect.objectContaining({ method: 'DELETE' }),
    );
    click('Revoke this session');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke session' }),
    );
    expect(
      await screen.findByRole('heading', { name: 'Sign in to TalentFlow' }),
    ).toBeInTheDocument();
  });
});
