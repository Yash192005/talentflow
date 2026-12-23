import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { App } from '../src/app/app';
const org = 'a'.repeat(24),
  id = 'b'.repeat(24),
  sessionId = 'c'.repeat(24),
  other = 'd'.repeat(24);
const uuid = '6d8d6d2a-395b-4edb-9ae2-e3de53c085cc',
  publicId = '1d8d6d2a-395b-4edb-9ae2-e3de53c085cc';
const base = '/organizations/' + org,
  root = base + '/jobs',
  detail = root + '/' + id,
  careers = '/careers/' + uuid;
const date = '2026-12-19T09:00:00.000Z';
const job = {
  id,
  publicId,
  organizationId: org,
  createdAt: date,
  updatedAt: date,
  createdBy: id,
  updatedBy: id,
  publishedAt: null,
  closedAt: null,
  version: 3,
  title: 'UX Designer',
  department: 'Studio',
  summary: null,
  description: 'Design tools for creative teams across the world.',
  employmentType: 'FULL_TIME',
  workplaceArrangement: 'REMOTE',
  location: null,
  openings: null,
  requiredSkills: ['React'],
  preferredSkills: [],
  experience: null,
  salary: null,
  responsibilities: [],
  qualifications: [],
  status: 'DRAFT',
};
const meta = { requestId: uuid };
const ok = (data: unknown) => Response.json({ success: true, meta, data });
const fail = (status: number, code: string) =>
  Response.json({ success: false, meta, error: { message: code, code } }, { status });
const page = (items: unknown[] = [], nextCursor: string | null = null) => ok({ items, nextCursor });
function start(
  path: string,
  handler: (url: URL, options: RequestInit) => Response | Promise<Response>,
  role = 'OWNER',
  currentIdentity = () => ({ id, sessionId }),
) {
  window.history.replaceState(null, '', path);
  const fetcher = vi.fn<typeof fetch>(async (input, init = {}) => {
    const url = new URL(String(input));
    const p = url.pathname.slice(7);
    if (p === '/auth/me')
      return ok({
        sessionId: currentIdentity().sessionId,
        user: { id: currentIdentity().id, fullName: 'Test', email: 'test@example.com' },
      });
    if (p === base || p === '/organizations/' + other)
      return ok({
        id: p.split('/')[2],
        role,
        name: 'Studio',
        publicId: uuid,
        createdAt: date,
        updatedAt: date,
      });
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  return fetcher;
}
afterEach(() => {
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
it('loads scoped jobs and resets the cursor for encoded filters and title sorting', async () => {
  const urls: URL[] = [];
  start(root, (url) => {
    urls.push(url);
    return page([job], urls.length === 1 ? 'opaque_-1' : null);
  });
  await screen.findByText(job.title);
  click('Next');
  await screen.findByText('Page 2');
  expect(urls[1]?.searchParams.get('cursor')).toBe('opaque_-1');
  fill('Title starts with', 'UX & UI');
  fill('Department', 'Studio');
  fill('Status', 'DRAFT');
  fill('Employment type', 'FULL_TIME');
  fill('Workplace', 'REMOTE');
  fill('Sort by', 'title:asc');
  click('Search');
  await waitFor(() => expect(urls.length).toBe(3));
  expect(Object.fromEntries(urls[2]!.searchParams)).toEqual({
    q: 'ux & ui',
    department: 'studio',
    status: 'DRAFT',
    employmentType: 'FULL_TIME',
    workplaceArrangement: 'REMOTE',
    sort: 'title',
    order: 'asc',
    limit: '10',
  });
});
it('distinguishes failed loads from empty results', async () => {
  let n = 0;
  start(root, () => (n++ ? page() : fail(503, 'DATABASE_UNAVAILABLE')));
  await screen.findByRole('alert');
  click('Try again');
  await screen.findByText('No jobs yet');
  fill('Title starts with', 'None');
  click('Search');
  await screen.findByText('No matching jobs');
});
it('validates a partial draft, binds the session and saves without publishing', async () => {
  const writes: RequestInit[] = [];
  start(root + '/new', (_, init) => {
    if (init.method === 'POST') writes.push(init);
    return ok(job);
  });
  await screen.findByLabelText('Job title');
  click('Save draft');
  expect(screen.getByLabelText('Job title')).toHaveAttribute('aria-invalid', 'true');
  expect(writes).toHaveLength(0);
  fill('Job title', job.title);
  fill('Required skills', 'React\nreact');
  click('Save draft');
  await screen.findByText(job.title);
  expect(writes).toHaveLength(1);
  expect(writes[0]?.headers).toMatchObject({
    'X-TalentFlow-Session': sessionId,
    'X-TalentFlow-CSRF': '1',
  });
  expect(JSON.parse(String(writes[0]?.body))).toMatchObject({
    title: job.title,
    requiredSkills: ['React'],
    description: null,
  });
});
it('restores changes across a same-session focus check and edits with the original version', async () => {
  let saved = job;
  let body;
  start(detail + '/edit', (_, init) => {
    if (init.method === 'PATCH') {
      body = JSON.parse(String(init.body));
      saved = { ...job, title: 'Changed', version: 4 };
    }
    return ok(saved);
  });
  await screen.findByLabelText('Job title');
  fill('Job title', 'Changed');
  fireEvent.focus(window);
  await screen.findByDisplayValue('Changed');
  click('Save draft');
  await screen.findByText('Changed');
  expect(body).toMatchObject({ title: 'Changed', version: 3 });
});
it.each([
  [409, 'JOB_VERSION_CONFLICT'],
  [503, 'TENANT_COMMIT_UNKNOWN'],
] as const)(
  'blocks replay after %s and compares latest without losing input',
  async (status, code) => {
    let writes = 0;
    start(detail + '/edit', (_, init) => {
      if (init.method === 'PATCH') {
        writes++;
        return fail(status, code);
      }
      return ok(writes ? { ...job, title: 'Server edit', version: 4 } : job);
    });
    await screen.findByLabelText('Job title');
    fill('Job title', 'Local edit');
    click('Save draft');
    await screen.findByText(/Latest saved job.*Server edit/);
    expect(screen.getByDisplayValue('Local edit')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
    expect(writes).toBe(1);
  },
);
it('reads recent jobs without replaying a lost create response', async () => {
  let writes = 0;
  start(root + '/new', (_, init) => {
    if (init.method === 'POST') {
      writes++;
      throw Error();
    }
    return page([job]);
  });
  await screen.findByLabelText('Job title');
  fill('Job title', job.title);
  click('Save draft');
  await screen.findByText(/Outcome unknown/);
  await screen.findByText(job.title);
  expect(writes).toBe(1);
});
it('confirms publish, pause, resume and permanent closure with successive versions', async () => {
  let saved = job;
  const sent: unknown[] = [];
  start(
    detail,
    (_, init) => {
      if (init.method === 'POST') {
        sent.push(JSON.parse(String(init.body)));
        saved = {
          ...saved,
          status: ['PUBLISHED', 'PAUSED', 'PUBLISHED', 'CLOSED'][sent.length - 1]!,
          version: saved.version + 1,
        };
      }
      return ok(saved);
    },
    'RECRUITER',
  );
  await screen.findByText(job.title);
  for (const action of ['Publish', 'Pause', 'Resume', 'Close']) {
    click(action);
    expect(screen.getByText('Cancel')).toHaveFocus();
    click(action + ' job');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  }
  expect(sent).toEqual(
    ['PUBLISH', 'PAUSE', 'RESUME', 'CLOSE'].map((action, i) => ({ action, version: 3 + i })),
  );
  expect(screen.queryByText('Edit job')).toBeNull();
});
it.each(['VIEWER', 'HIRING_MANAGER'])('limits %s to read-only actions', async (role) => {
  start(detail, () => ok(job), role);
  await screen.findByText(job.title);
  expect(screen.queryByText('Edit job')).toBeNull();
  expect(screen.queryByText('Publish')).toBeNull();
});
it('aborts pending tenant reads and ignores late results', async () => {
  let finish!: (value: Response) => void;
  let signal: AbortSignal | null | undefined;
  start(root, (url, init) => {
    if (url.pathname.includes(other)) return page();
    signal = init.signal;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  await screen.findByText('Loading jobs…');
  window.history.pushState(null, '', '/organizations/' + other + '/jobs');
  fireEvent(window, new PopStateEvent('popstate'));
  await screen.findByText('No jobs yet');
  expect(signal?.aborted).toBe(true);
  await act(async () => finish(page([job])));
  expect(screen.queryByText(job.title)).toBeNull();
});
const organization = { name: 'Public Studio', publicId: uuid };
const published = { ...job, publishedAt: date };
it('loads a public listing without checking auth, cookies or session headers', async () => {
  const fetcher = start(careers, () => ok({ organization, items: [published], nextCursor: null }));
  expect(await screen.findByRole('link', { name: /UX Designer/ })).toHaveAttribute(
    'href',
    careers + '/jobs/' + publicId,
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]?.[1]?.credentials).toBe('omit');
  expect(fetcher.mock.calls[0]?.[1]?.headers).toBeUndefined();
});
it('renders public content without internal metadata', async () => {
  start(careers + '/jobs/' + publicId, () => ok({ organization, job: published }));
  await screen.findByText(job.description);
  expect(document.body).not.toHaveTextContent(id);
  expect(screen.queryByText('Version')).toBeNull();
});
it('explains unavailable public postings', async () => {
  start(careers + '/jobs/' + publicId, () => fail(404, 'CAREER_NOT_FOUND'));
  await screen.findByText(/no longer available/);
});

it('uses only the returned public cursor and supports previous page', async () => {
  const seen: string[] = [];
  start(careers, (url) => {
    seen.push(url.search);
    return ok({
      organization,
      items: url.search ? [] : [published],
      nextCursor: url.search ? null : 'public_cursor',
    });
  });
  await screen.findByText('Next');
  click('Next');
  await screen.findByText('Page 2');
  click('Previous');
  await screen.findByText(job.title);
  expect(seen).toEqual(['', '?cursor=public_cursor', '']);
});
it('does not render a detail with a mismatched organization', async () => {
  start(detail, () => ok({ ...job, organizationId: other }));
  await screen.findByText(/unexpected response/);
  expect(screen.queryByText(job.title)).toBeNull();
});
it('drops the editor on revoked membership without retrying a write', async () => {
  let attempts = 0;
  start(detail + '/edit', (_, init) => {
    if (init.method === 'PATCH') {
      attempts++;
      return fail(404, 'ORGANIZATION_NOT_FOUND');
    }
    return ok(job);
  });
  await screen.findByLabelText('Job title');
  fill('Job title', 'Unsaved');
  click('Save draft');
  await screen.findByText('Workspace unavailable');
  expect(screen.queryByDisplayValue('Unsaved')).toBeNull();
  expect(attempts).toBe(1);
});

it.each([
  ['/new', 'Openings', '1e'],
  ['/new', 'Minimum years', '3..5'],
  ['/new', 'Minimum salary', '1.5'],
  ['/edit', 'Openings', '0'],
  ['/edit', 'Maximum years', '81'],
  ['/edit', 'Maximum salary', '100000001'],
  ['/edit', 'Minimum salary', ' '],
])('blocks an invalid value on %s in %s', async (suffix, field, value) => {
  let writes = 0;
  start((suffix === '/new' ? root : detail) + suffix, (_, init) => {
    if (init.method !== 'GET') writes++;
    return ok({
      ...job,
      openings: 4,
      experience: { minYears: 2, maxYears: 6 },
      salary: { min: 50, max: 100, currency: 'USD', period: 'YEAR' },
    });
  });
  await screen.findByLabelText('Job title');
  fill('Job title', job.title);
  fill(field, value);
  click('Save draft');
  const input = screen.getByLabelText(field);
  expect(input).toHaveValue(value);
  expect(input).toHaveAttribute('aria-invalid', 'true');
  expect(document.getElementById(input.getAttribute('aria-describedby')!)).toHaveClass(
    'field-error',
  );
  expect(writes).toBe(0);
});
it('saves intentional clears on edit and accepts fractional years', async () => {
  const sent = vi.fn();
  start(detail + '/edit', (_, init) => {
    if (init.method === 'PATCH') sent(JSON.parse(String(init.body)));
    return ok({
      ...job,
      openings: 4,
      experience: { minYears: 2, maxYears: 6 },
      salary: { min: 50, max: 100, currency: 'USD', period: 'YEAR' },
    });
  });
  await screen.findByLabelText('Openings');
  for (const field of [
    'Openings',
    'Maximum years',
    'Minimum salary',
    'Maximum salary',
    'Currency',
    'Salary period',
  ])
    fill(field, '');
  fill('Minimum years', '2.5');
  click('Save draft');
  await waitFor(() =>
    expect(sent).toHaveBeenCalledWith(
      expect.objectContaining({
        openings: null,
        experience: { minYears: 2.5 },
        salary: null,
        version: 3,
      }),
    ),
  );
});
it('requires explicit review after navigating away and returning or refreshing', async () => {
  let writes = 0;
  const handler = (_: URL, init: RequestInit) => {
    if (init.method === 'POST') {
      writes++;
      return fail(503, 'TENANT_COMMIT_UNKNOWN');
    }
    return page([job]);
  };
  start(root + '/new', handler);
  await screen.findByLabelText('Job title');
  fill('Job title', job.title);
  click('Save draft');
  fireEvent.click(await screen.findByRole('link', { name: 'Inspect all jobs' }));
  fireEvent.click(await screen.findByRole('link', { name: 'Create job' }));
  await screen.findByRole('button', { name: 'Confirm review' });
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  cleanup();
  start(root + '/new', handler);
  await screen.findByRole('button', { name: 'Confirm review' });
  screen.getByRole('button', { name: 'Confirm review' }).focus();
  click('Confirm review');
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  click('Cancel');
  expect(screen.getByRole('button', { name: 'Confirm review' })).toHaveFocus();
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  click('Confirm review');
  click('Allow a new attempt');
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
  expect(writes).toBe(1);
});
it('scopes an interrupted create across workspace navigation, account changes and logout', async () => {
  let account = { id, sessionId };
  let writes = 0;
  const handler = (url: URL, init: RequestInit) => {
    if (url.pathname.endsWith('/logout')) return ok({ revoked: true });
    if (init.method === 'POST') {
      writes++;
      return new Promise<Response>(() => {});
    }
    return page();
  };
  start(root + '/new', handler, 'OWNER', () => account);
  await screen.findByLabelText('Job title');
  fill('Job title', job.title);
  click('Save draft');
  const go = (path: string) => {
    window.history.pushState(null, '', path);
    fireEvent(window, new PopStateEvent('popstate'));
  };
  go('/organizations/' + other + '/jobs/new');
  await screen.findByRole('button', { name: 'Save draft' });
  expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled();
  go(root + '/new');
  await screen.findByText(/Outcome unknown/);
  account = { id: other, sessionId: other };
  fireEvent.focus(window);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Save draft' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  await screen.findByRole('heading', { name: 'Sign in to TalentFlow' });
  expect(screen.queryByText(/Outcome unknown/)).toBeNull();
  cleanup();
  start(root + '/new', handler, 'OWNER', () => ({ id, sessionId: other }));
  await screen.findByText(/Outcome unknown/);
  expect(writes).toBe(1);
});
it('uses visible brand and workspace names for keyboard navigation', async () => {
  start(root, () => page());
  const switcher = await screen.findByRole('button', { name: 'Studio Owner' });
  expect(screen.getByRole('link', { name: 'TalentFlow AI' })).toBeVisible();
  const user = (await import('@testing-library/user-event')).default.setup();
  switcher.focus();
  await user.keyboard('{Enter}');
  expect(switcher).toHaveAttribute('aria-expanded', 'true');
  await user.keyboard('{Escape}');
  expect(switcher).toHaveAttribute('aria-expanded', 'false');
  expect(switcher).toHaveFocus();
});
