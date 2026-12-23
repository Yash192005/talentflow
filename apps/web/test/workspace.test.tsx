import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app/app';

const a = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const b = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const userId = 'cccccccccccccccccccccccc';
const memberId = 'dddddddddddddddddddddddd';
const session = 'eeeeeeeeeeeeeeeeeeeeeeee';
const otherSession = 'ffffffffffffffffffffffff';
const requestId = '6d8d6d2a-395b-4edb-9ae2-e3de53c085cc';
const date = '2026-12-19T09:00:00.000Z';
const org = (id = a, role = 'OWNER') => ({
  id,
  role,
  name: id === a ? 'North Studio' : 'South Studio',
  createdAt: date,
  updatedAt: date,
});
const member = (role = 'RECRUITER', fullName = 'Morgan Reed') => ({
  id: memberId,
  fullName,
  role,
  joinedAt: date,
});
const identity = (sessionId = session, id = userId) => ({
  sessionId,
  user: { id, fullName: 'Test User', email: 'tester@example.com' },
});
const success = (data: unknown, status = 200) =>
  Response.json({ success: true, data, meta: { requestId } }, { status });
const failure = (status: number, code: string) =>
  Response.json(
    {
      success: false,
      error: { code, message: code },
      meta: { requestId },
    },
    { status },
  );
const listing = (...items: unknown[]) => success({ items, nextCursor: null });
const tenant = (id: string, section = 'overview') => '/organizations/' + id + '/' + section;
const token = 'A'.repeat(43);
const link = '/invitations/accept#organizationId=' + a + '&token=' + token;

type Handler = (path: string, options: RequestInit) => Response | Promise<Response>;
function start(path: string, handler: Handler, me: Handler = () => success(identity())) {
  window.history.replaceState(null, '', path);
  const fetcher = vi.fn<typeof fetch>(async (input, options = {}) => {
    const url = new URL(String(input), window.location.origin);
    const endpoint = url.pathname.replace('/api/v1', '') + url.search;
    if (endpoint === '/auth/me') return me(endpoint, options);
    return handler(endpoint, options);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  return fetcher;
}
const button = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fill = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name, { exact: true }), { target: { value } });
const heading = (name: string) => screen.findByRole('heading', { name, level: 1 });
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('organization routing and tenant isolation', () => {
  it.each([503, 504])(
    'shows an uncertain creation outcome without replaying the request (HTTP %s)',
    async (status) => {
      const fetcher = start('/onboarding', (_path, options) => {
        if (options.method !== 'POST') throw new Error('Unexpected workspace request');
        return status === 503
          ? Response.json(
              {
                success: false,
                error: {
                  code: 'TENANT_COMMIT_UNKNOWN',
                  message: 'The change may have been applied.',
                },
                meta: { requestId },
              },
              { status },
            )
          : new Response(null, { status });
      });
      await heading('Set up a workspace');
      fill('Organization name', 'North Studio');
      button('Create workspace');
      expect(await screen.findByRole('alert')).toHaveTextContent('may have been applied');
      expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(
        1,
      );
      expect(window.location.pathname).toBe('/onboarding');
    },
  );

  it('onboards accounts without workspaces and sends the verified context when creating one', async () => {
    const fetcher = start('/', (path, options) => {
      if (path === '/organizations' && options.method === 'POST') return success(org(), 201);
      return path === '/organizations' ? listing() : success(org());
    });
    await heading('Set up a workspace');
    button('Create workspace');
    expect(screen.getByLabelText('Organization name')).toHaveAttribute('aria-invalid', 'true');
    fill('Organization name', 'North Studio');
    button('Create workspace');
    await heading('North Studio');
    expect(window.location.pathname).toBe(tenant(a));
    expect(fetcher).toHaveBeenCalledWith(
      window.location.origin + '/api/v1/organizations',
      expect.objectContaining({
        body: JSON.stringify({ name: 'North Studio' }),
        method: 'POST',
        credentials: 'same-origin',
        headers: expect.objectContaining({
          'X-TalentFlow-Session': session,
          'X-TalentFlow-CSRF': '1',
        }),
      }),
    );
  });

  it('enters the single verified workspace directly', async () => {
    start('/', (path) => (path === '/organizations' ? listing(org()) : success(org())));
    await heading('North Studio');
    expect(window.location.pathname).toBe(tenant(a));
  });

  it('switches workspaces, ignoring a late roster and rendering the new tenant permissions', async () => {
    let settle!: (value: Response) => void;
    const fetcher = start(tenant(a, 'team'), (path) =>
      path === '/organizations'
        ? listing(org(), org(b, 'VIEWER'))
        : path.endsWith('/members')
          ? new Promise((resolve) => {
              settle = resolve;
            })
          : success(path.endsWith(b) ? org(b, 'VIEWER') : org()),
    );
    await heading('Team');
    expect(await screen.findByText('Loading team…')).toBeVisible();
    button('North Studio Owner');
    fireEvent.click(await screen.findByRole('link', { name: /South Studio/ }));
    await heading('South Studio');
    await act(async () => settle(listing(member())));
    expect(screen.queryByText('Morgan Reed')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Invitations' })).not.toBeInTheDocument();
    const call = fetcher.mock.calls.find(([url]) => String(url).endsWith('/members'));
    expect(call?.[1]?.signal?.aborted).toBe(true);
  });

  it('withholds content while checking access and handles unauthorized deep links', async () => {
    let settle!: (value: Response) => void;
    const fetcher = start(
      tenant(a, 'audit'),
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    expect(await screen.findByText('Checking workspace access…')).toBeVisible();
    expect(screen.queryByRole('link', { name: 'Audit history' })).not.toBeInTheDocument();
    await act(async () => settle(failure(404, 'ORGANIZATION_NOT_FOUND')));
    await heading('Workspace unavailable');
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/audit-events'))).toBe(false);
  });

  it('recovers after an unavailable API without going to login', async () => {
    let attempt = 0;
    start(tenant(a), () =>
      ++attempt === 1 ? failure(503, 'DATABASE_UNAVAILABLE') : success(org()),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('temporarily unavailable');
    button('Try again');
    await heading('North Studio');
  });

  it.each([false, true])(
    'drops stale tenant data after revocation or account switching (%s)',
    async (accountSwitch) => {
      let resolve!: (value: Response) => void;
      let revoked = false;
      const fetcher = start(
        tenant(a, 'team'),
        (path) =>
          path.endsWith('/members')
            ? new Promise((done) => {
                resolve = done;
              })
            : revoked
              ? failure(404, 'ORGANIZATION_NOT_FOUND')
              : success(org()),
        () => success(revoked && accountSwitch ? identity(otherSession, b) : identity()),
      );
      await screen.findByText('Loading team…');
      revoked = true;
      fireEvent.focus(window);
      await heading('Workspace unavailable');
      await act(async () => resolve(listing(member())));
      expect(screen.queryByText('Morgan Reed')).not.toBeInTheDocument();
      expect(fetcher).toHaveBeenCalledWith(
        window.location.origin + '/api/v1/organizations/' + a,
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-TalentFlow-Session': accountSwitch ? otherSession : session,
          }),
        }),
      );
    },
  );
});

describe('team, invitations and audit', () => {
  it('loads paginated members, protects admin peers, and confirms a recruiter role change and removal', async () => {
    let role = 'RECRUITER';
    let removed = false;
    const peer = { ...member('ADMIN', 'Alex Stone'), id: b };
    start(tenant(a, 'team'), (path, options) => {
      if (path.includes('/members/')) {
        if (options.method === 'DELETE') {
          removed = true;
          return success({ removed: true });
        }
        role = String(JSON.parse(String(options.body)).role);
        return success({ id: memberId, role });
      }
      if (path.includes('?cursor=')) return listing(peer);
      if (path.endsWith('/members'))
        return success({ items: removed ? [] : [member(role)], nextCursor: b });
      return success(org(a, 'ADMIN'));
    });
    await screen.findByText('Morgan Reed');
    button('Load more');
    expect(await screen.findByText('Alex Stone')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Remove Alex Stone' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Owner' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Admin' })).not.toBeInTheDocument();
    fill('Membership role', 'VIEWER');
    button('Change role for Morgan Reed');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm role change' }),
    );
    await screen.findByText('Membership role updated.');
    await screen.findByText('Morgan Reed');
    button('Remove Morgan Reed');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove member' }),
    );
    await screen.findByText('Member removed.');
    await waitFor(() => expect(screen.queryByText('Morgan Reed')).not.toBeInTheDocument());
  });

  it('discards privileged content when the API denies a previously available write', async () => {
    let denied = false;
    start(tenant(a, 'settings'), (_path, options) => {
      if (options.method === 'PATCH') {
        denied = true;
        return failure(403, 'ORGANIZATION_FORBIDDEN');
      }
      return success(org(a, denied ? 'VIEWER' : 'ADMIN'));
    });
    await heading('Organization settings');
    fill('Organization name', 'Name change');
    button('Save changes');
    await heading('Access denied');
    expect(screen.queryByLabelText('Organization name')).not.toBeInTheDocument();
  });

  it('shows a one-time link from the create response and clears it on navigation', async () => {
    start(tenant(a, 'invitations'), (path, options) => {
      if (path.endsWith('/invitations') && options.method === 'POST')
        return success(
          {
            id: b,
            email: 'guest@example.com',
            role: 'VIEWER',
            status: 'PENDING',
            invitedBy: userId,
            createdAt: date,
            expiresAt: date,
            token,
            link,
          },
          201,
        );
      return path.endsWith('/invitations') || path.endsWith('/members')
        ? listing()
        : success(org());
    });
    await screen.findByText('No invitations have been created.');
    fill('Invited email', 'guest@example.com');
    button('Create invitation');
    expect(await screen.findByLabelText('One-time invitation link')).toHaveValue(
      window.location.origin + link,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Team' }));
    await heading('Team');
    expect(screen.queryByLabelText('One-time invitation link')).not.toBeInTheDocument();
  });

  it('scrubs the fragment before sign-in and accepts only after confirmation', async () => {
    let cookieSet = false;
    const fetcher = start(
      link,
      (path) => {
        if (path === '/auth/login') {
          cookieSet = true;
          return success(identity());
        }
        return path.endsWith('/accept')
          ? success({ organizationId: a, role: 'VIEWER' })
          : success(org(a, 'VIEWER'));
      },
      () => (cookieSet ? success(identity()) : failure(401, 'AUTH_REQUIRED')),
    );
    await heading('Sign in to TalentFlow');
    expect(window.location.hash).toBe('');
    fill('Work email', 'tester@example.com');
    fill('Password', 'synthetic password');
    button('Sign in');
    await heading('Workspace invitation');
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/accept'))).toBe(false);
    button('Accept invitation');
    await heading('North Studio');
    expect(fetcher).toHaveBeenCalledWith(
      window.location.origin + '/api/v1/organizations/' + a + '/invitations/accept',
      expect.objectContaining({ body: JSON.stringify({ token }), method: 'POST' }),
    );
  });

  it('clears a pending invitation on confirmed loss of a restored session', async () => {
    let active = true;
    start(
      link,
      (path) => {
        if (path === '/auth/login') {
          active = true;
          return success(identity());
        }
        throw new Error('Invite requires confirmation');
      },
      () => (active ? success(identity()) : failure(401, 'AUTH_REQUIRED')),
    );
    await heading('Workspace invitation');
    expect(screen.getByRole('button', { name: 'Accept invitation' })).toBeVisible();
    active = false;
    fireEvent.focus(window);
    await heading('Sign in to TalentFlow');
    expect(
      screen.queryByText('Sign in with the invited email to review your workspace invitation.'),
    ).not.toBeInTheDocument();
    fill('Work email', 'tester@example.com');
    fill('Password', 'synthetic password');
    button('Sign in');
    await heading('Workspace invitation');
    expect(screen.queryByRole('button', { name: 'Accept invitation' })).not.toBeInTheDocument();
  });

  it('handles expired or revoked invitations without putting the token back in the address', async () => {
    start(link, () => failure(404, 'INVITATION_UNAVAILABLE'));
    await heading('Workspace invitation');
    button('Accept invitation');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'expired, been revoked, or already been used',
    );
    expect(window.location.hash).toBe('');
  });

  it('displays scoped audit records with the recorded action and request ID', async () => {
    start(tenant(a, 'audit'), (path) =>
      path.endsWith('/audit-events')
        ? listing({
            id: b,
            organizationId: a,
            actorId: userId,
            action: 'MEMBER_REMOVED',
            targetId: memberId,
            timestamp: date,
            requestId,
          })
        : success(org()),
    );
    const table = await screen.findByRole('table', { name: 'Audit history' });
    expect(within(table).getByText('Member removed')).toBeVisible();
    within(table).getByText('Request ID').closest('details')?.setAttribute('open', '');
    expect(within(table).getByText(requestId)).toBeVisible();
  });
});
