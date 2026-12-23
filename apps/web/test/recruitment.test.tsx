import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { dataUseNoticeVersion, recruitmentStages, type RecruitmentStage } from '@talentflow/shared';
import { App } from '../src/app/app';

const org = 'a'.repeat(24),
  who = 'b'.repeat(24),
  session = 'c'.repeat(24),
  other = 'd'.repeat(24),
  jobId = 'e'.repeat(24),
  applicationId = 'f'.repeat(24);
const date = '2026-01-01T00:00:00.000Z';
const uuid = '6d8d6d2a-395b-4edb-9ae2-e3de53c085cc',
  publicJob = '1d8d6d2a-395b-4edb-9ae2-e3de53c085cc';
const root = '/organizations/' + org,
  careers = '/careers/' + uuid + '/jobs/' + publicJob;
const person = {
  id: who,
  organizationId: org,
  fullName: 'Avery Example',
  email: 'avery@example.invalid',
  headline: 'Product designer',
  location: 'Riverside',
  version: 1,
  createdAt: date,
  updatedAt: date,
};
const job = {
  id: jobId,
  publicId: publicJob,
  organizationId: org,
  createdBy: who,
  updatedBy: who,
  title: 'Design Lead',
  employmentType: 'FULL_TIME',
  workplaceArrangement: 'REMOTE',
  description: 'A synthetic posting for existing regression fixtures.',
  location: null,
  department: null,
  summary: null,
  responsibilities: [],
  qualifications: [],
  requiredSkills: [],
  preferredSkills: [],
  experience: null,
  salary: null,
  openings: null,
  createdAt: date,
  updatedAt: date,
  publishedAt: date,
  closedAt: null,
  version: 2,
  status: 'PUBLISHED',
};
const app = {
  id: applicationId,
  organizationId: org,
  candidateId: who,
  jobId,
  source: 'PUBLIC',
  status: 'SUBMITTED',
  version: 1,
  submittedAt: date,
  updatedAt: date,
  snapshot: { fullName: 'Original Name', email: 'original@example.invalid' },
  coverLetter: 'Historical text',
  noticeVersion: dataUseNoticeVersion,
  resume: null,
};
const { snapshot } = app;
const summary = {
  id: app.id,
  organizationId: app.organizationId,
  candidateId: app.candidateId,
  jobId: app.jobId,
  source: app.source,
  status: app.status,
  version: app.version,
  submittedAt: app.submittedAt,
  updatedAt: app.updatedAt,
};
const success = (data: unknown) =>
  Response.json({ success: true, data, meta: { requestId: uuid } });
const error = (status: number, code: string) =>
  Response.json(
    { success: false, error: { code, message: code }, meta: { requestId: uuid } },
    { status },
  );
const page = (items: unknown[], nextCursor: string | null = null) => success({ items, nextCursor });
function start(
  path: string,
  handler: (path: string, init: RequestInit, url: URL) => Response | Promise<Response>,
  role = 'OWNER',
  identity = () => ({
    sessionId: session,
    user: { id: who, fullName: 'Tester', email: 'tester@example.invalid' },
  }),
) {
  window.history.replaceState(null, '', path);
  const fetcher = vi.fn<typeof fetch>(async (input, init = {}) => {
    const url = new URL(String(input)),
      p = url.pathname.replace('/api/v1', '');
    if (p === '/auth/me') return success(identity());
    if (/^\/organizations\/[a-f0-9]{24}$/.test(p))
      return success({
        id: p.split('/')[2],
        publicId: uuid,
        name: 'Studio',
        role,
        createdAt: date,
        updatedAt: date,
      });
    return handler(p, init, url);
  });
  vi.stubGlobal('fetch', fetcher);
  render(<App />);
  return fetcher;
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const fill = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { exact: true }), { target: { value } });
afterEach(() => {
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

it('searches and paginates candidates without writing terms to navigation history', async () => {
  const queries: string[] = [];
  start(root + '/candidates', (p, _, url) => {
    if (!p.endsWith('/candidates')) throw Error();
    queries.push(url.search);
    return page([person], url.searchParams.has('cursor') ? null : 'demo_cursor');
  });
  await screen.findByText(person.fullName);
  fill('Name or email starts with', 'avery@exa');
  click('Search');
  await screen.findByText(person.fullName);
  click('Next');
  await waitFor(() =>
    expect(
      queries.some((q) => q.includes('q=avery%40exa') && q.includes('cursor=demo_cursor')),
    ).toBe(true),
  );
  expect(window.location.search).toBe('');
});
it('creates a candidate with session-bound CSRF and handles duplicate email', async () => {
  let attempts = 0;
  const send = start(root + '/candidates/new', (path, init) => {
    if (init.method === 'POST')
      return ++attempts === 1 ? error(409, 'CANDIDATE_EXISTS') : success(person);
    if (path.endsWith('/applications')) return page([]);
    return success(person);
  });
  await screen.findByLabelText('Full name');
  fill('Full name', person.fullName);
  fill('Email', person.email);
  click('Save candidate');
  expect(await screen.findByText(/already exists/)).toBeVisible();
  await waitFor(() => expect(screen.getByLabelText('Email')).toHaveFocus());
  click('Save candidate');
  await screen.findByRole('heading', { name: person.fullName });
  expect(send.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.headers).toMatchObject({
    'X-TalentFlow-Session': session,
    'X-TalentFlow-CSRF': '1',
  });
});
it('keeps conflicting editor values visible and locks out blind replay', async () => {
  const requests: unknown[] = [];
  start(root + '/candidates/' + who + '/edit', (_, init) => {
    if (init.method === 'PATCH') {
      requests.push(JSON.parse(String(init.body)));
      return error(409, 'VERSION_CONFLICT');
    }
    return success({ ...person, ...(requests.length ? { version: 2 } : {}) });
  });
  await screen.findByLabelText('Full name');
  fill('Full name', 'Unsaved value');
  click('Save candidate');
  await screen.findByText(/Latest saved version 2/);
  expect(screen.getByLabelText('Full name')).toHaveValue('Unsaved value');
  expect(screen.getByRole('button', { name: 'Save candidate' })).toBeDisabled();
  expect(requests).toEqual([expect.objectContaining({ version: 1, fullName: 'Unsaved value' })]);
  click('Reload saved profile and discard my edits');
  expect(screen.getByLabelText('Full name')).toHaveValue(person.fullName);
});
it('retains an uncertain candidate-create lock without replaying the POST', async () => {
  let writes = 0;
  start(root + '/candidates/new', (_, init) => {
    if (init.method === 'POST') writes++;
    return error(503, 'TENANT_COMMIT_UNKNOWN');
  });
  await screen.findByLabelText('Full name');
  fill('Full name', person.fullName);
  fill('Email', person.email);
  click('Save candidate');
  await screen.findByText(/save outcome is unknown/);
  expect(screen.getByRole('button', { name: 'Save candidate' })).toBeDisabled();
  expect(writes).toBe(1);
});
it('renders candidate application history and job titles with scoped detail lookups', async () => {
  start(root + '/candidates/' + who, (path) =>
    path.endsWith('/applications')
      ? page([{ ...summary, hasResume: true }])
      : path.endsWith(jobId)
        ? success(job)
        : success(person),
  );
  expect(await screen.findByRole('heading', { name: person.fullName })).toBeVisible();
  expect(await screen.findByRole('link', { name: job.title })).toBeVisible();
  expect(screen.getByText('PDF attached')).toBeVisible();
  expect(screen.queryByText(snapshot.fullName)).toBeNull();
});
it('filters organization applications and opens a job-specific list with manual creation', async () => {
  const paths: string[] = [];
  start(root + '/applications', (path, _, url) => {
    paths.push(path + url.search);
    if (path.endsWith('/applications')) return page([{ ...summary, hasResume: false }]);
    if (path.endsWith('/jobs')) return page([job]);
    if (path.endsWith(jobId)) return success(job);
    if (path.endsWith(who)) return success(person);
    throw Error();
  });
  await screen.findByRole('link', { name: job.title });
  fill('Source', 'PUBLIC');
  click('Apply filters');
  await waitFor(() => expect(paths.some((path) => path.includes('source=PUBLIC'))).toBe(true));
  fireEvent.click(await screen.findByRole('link', { name: job.title }));
  await screen.findByRole('heading', { name: job.title });
  click('View job applications');
  expect(await screen.findByRole('button', { name: 'Add manual application' })).toBeVisible();
  expect(await screen.findByRole('link', { name: person.fullName })).toBeVisible();
  expect(paths.some((path) => path.startsWith(root + '/jobs/' + jobId + '/applications?'))).toBe(
    true,
  );
});
it.each(['VIEWER', 'HIRING_MANAGER'])(
  'denies candidate URLs without requesting PII for %s',
  async (role) => {
    const fetcher = start(
      root + '/candidates/' + who,
      () => {
        throw Error();
      },
      role,
    );
    await screen.findByRole('heading', { name: 'Access denied' });
    expect(fetcher.mock.calls.some(([url]) => String(url).includes('/candidates'))).toBe(false);
    expect(screen.queryByRole('link', { name: 'Candidates' })).toBeNull();
  },
);
it('discards a late candidate response across workspace and account switches', async () => {
  let release!: (r: Response) => void, signal: AbortSignal | null | undefined;
  let account = who;
  start(
    root + '/candidates',
    (path, init) => {
      if (path.startsWith(root + '/') && account === who) {
        signal = init.signal;
        return new Promise((resolve) => {
          release = resolve;
        });
      }
      return page([]);
    },
    'OWNER',
    () => ({
      sessionId: account === who ? session : other,
      user: { id: account, fullName: 'Tester', email: 'tester@example.invalid' },
    }),
  );
  await screen.findByText('Loading candidates…');
  account = other;
  window.history.pushState(null, '', '/organizations/' + other + '/candidates');
  fireEvent(window, new PopStateEvent('popstate'));
  fireEvent.focus(window);
  await screen.findByText('No candidates yet.');
  expect(signal?.aborted).toBe(true);
  await act(async () => release(page([person])));
  expect(screen.queryByText(person.email)).toBeNull();
});
const publicRead = (path: string) =>
  path.endsWith('application-notice')
    ? success({ version: dataUseNoticeVersion, text: 'A notice with synthetic data only.' })
    : success({ organization: { publicId: uuid, name: 'Studio' }, job });
async function fillPublic() {
  await screen.findByLabelText('Full name');
  fill('Full name', 'Morgan Example');
  fill('Email', 'morgan@example.invalid');
  fireEvent.click(screen.getByRole('checkbox', { name: /acknowledge/ }));
}
it('requires the live notice acknowledgement before anonymously submitting', async () => {
  const submit = vi.fn();
  const fetcher = start(careers + '/apply', (path, init) => {
    if (init.method === 'POST') {
      submit(JSON.parse(String(init.body)));
      return success({ accepted: true });
    }
    return publicRead(path);
  });
  await screen.findByLabelText('Full name');
  fill('Full name', 'Morgan Example');
  fill('Email', 'morgan@example.invalid');
  click('Submit application');
  expect(await screen.findByText(/Acknowledge the data-use notice to submit/)).toBeVisible();
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox', { name: /acknowledge/ }));
  click('Submit application');
  await screen.findByRole('heading', { name: 'Application received' });
  expect(submit).toHaveBeenCalledWith(
    expect.objectContaining({ acknowledgement: { accepted: true, version: dataUseNoticeVersion } }),
  );
  const request = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')?.[1];
  expect(request?.credentials).toBe('omit');
  expect(request?.headers).toEqual({ 'Content-Type': 'application/json' });
});
it('rejects a non-PDF locally before submitting', async () => {
  let posts = 0;
  start(careers + '/apply', (path, init) => {
    if (init.method === 'POST') posts++;
    return publicRead(path);
  });
  await fillPublic();
  fireEvent.change(screen.getByLabelText('Resume PDF (optional)'), {
    target: { files: [new File(['data'], 'notes.txt', { type: 'text/plain' })] },
  });
  click('Submit application');
  await screen.findByText('Choose a valid PDF resume.');
  expect(posts).toBe(0);
});
it.each([
  [404, 'CAREER_NOT_FOUND', 'Applications unavailable'],
  [503, 'TENANT_COMMIT_UNKNOWN', 'Receipt could not be confirmed'],
] as const)('handles public HTTP %s without replay', async (status, code, title) => {
  let posts = 0;
  start(careers + '/apply', (path, init) => {
    if (init.method === 'POST') {
      posts++;
      return error(status, code);
    }
    return publicRead(path);
  });
  await fillPublic();
  click('Submit application');
  await screen.findByRole('heading', { name: title });
  expect(posts).toBe(1);
});
it('hides Apply when the production notice gate refuses access', async () => {
  const fetcher = start(careers, (path) =>
    path.endsWith('/application-notice') ? error(403, 'CAREERS_DISABLED') : publicRead(path),
  );
  await screen.findByRole('heading', { name: job.title });
  await waitFor(() =>
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('application-notice'))).toBe(
      true,
    ),
  );
  expect(screen.queryByRole('link', { name: 'Apply for this job' })).toBeNull();
});
it('downloads a PDF only through the authenticated application route', async () => {
  const blob = vi.fn(() => 'blob:fixture');
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    class extends URL {
      static override createObjectURL = blob;
      static override revokeObjectURL = revoke;
    },
  );
  const pdfResponse = new Response('PDF', {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="resume.pdf"',
    },
  });
  vi.spyOn(pdfResponse, 'blob').mockResolvedValue(new Blob(['PDF'], { type: 'application/pdf' }));
  const anchor = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  try {
    const fetcher = start(root + '/applications/' + applicationId, (path) =>
      path.endsWith('/resume')
        ? pdfResponse
        : path.endsWith(jobId)
          ? success(job)
          : path.endsWith(who)
            ? success(person)
            : success({ ...app, resume: { id: other, mediaType: 'application/pdf', size: 3 } }),
    );
    await screen.findByText(snapshot.fullName);
    click('Download resume');
    await waitFor(() => expect(anchor).toHaveBeenCalledOnce());
    expect(
      fetcher.mock.calls.find(([url]) => String(url).endsWith('/resume'))?.[1]?.headers,
    ).toMatchObject({ 'X-TalentFlow-Session': session });
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:fixture'), { timeout: 2000 });
  } finally {
    anchor.mockRestore();
  }
});

it('retains create review across navigation and refresh without exposing it to another account or tenant', async () => {
  let writes = 0;
  const response = (_path: string, init: RequestInit) => {
    if (init.method === 'POST') {
      writes++;
      return error(503, 'TENANT_COMMIT_UNKNOWN');
    }
    return page([]);
  };
  const newPath = root + '/candidates/new';
  start(newPath, response);
  await screen.findByLabelText('Full name');
  fill('Full name', person.fullName);
  fill('Email', person.email);
  click('Save candidate');
  fireEvent.click(await screen.findByRole('link', { name: 'Review the candidate directory' }));
  await screen.findByText(/previous candidate creation needs review/);
  fireEvent.click(await screen.findByRole('link', { name: 'Add candidate' }));
  await screen.findByRole('button', { name: 'Confirm review' });
  expect(screen.getByRole('button', { name: 'Save candidate' })).toBeDisabled();
  expect(Object.entries(window.sessionStorage)).toEqual([
    ['talentflow.candidate-create-review.' + who + '.' + org, '1'],
  ]);
  cleanup();
  start('/organizations/' + other + '/candidates/new', response);
  expect(await screen.findByRole('button', { name: 'Save candidate' })).toBeEnabled();
  cleanup();
  start(newPath, response, 'OWNER', () => ({
    sessionId: other,
    user: { id: other, fullName: 'Second operator', email: 'other@example.invalid' },
  }));
  expect(await screen.findByRole('button', { name: 'Save candidate' })).toBeEnabled();
  cleanup();
  start(newPath, response);
  const review = await screen.findByRole('button', { name: 'Confirm review' });
  expect(screen.getByRole('button', { name: 'Save candidate' })).toBeDisabled();
  review.focus();
  click('Confirm review');
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  click('Cancel');
  expect(screen.getByRole('button', { name: 'Save candidate' })).toBeDisabled();
  click('Confirm review');
  click('Allow a new attempt');
  expect(screen.getByRole('button', { name: 'Save candidate' })).toBeEnabled();
  expect(window.sessionStorage.length).toBe(0);
  expect(writes).toBe(1);
});
it('restores saved values when an uncertain candidate edit reads back the same version', async () => {
  const saved = { ...person, phone: '+1 555 0123' };
  let writes = 0;
  start(root + '/candidates/' + who + '/edit', (_, init) => {
    if (init.method === 'PATCH') {
      writes++;
      return error(503, 'TENANT_COMMIT_UNKNOWN');
    }
    return success(saved);
  });
  await screen.findByLabelText('Full name');
  fill('Full name', 'Unsaved synthetic value');
  fill('Phone', '+1 555 0999');
  click('Save candidate');
  await screen.findByText(/Latest saved version 1/);
  expect(screen.getByLabelText('Full name')).toHaveValue('Unsaved synthetic value');
  click('Reload saved profile and discard my edits');
  expect(screen.getByLabelText('Full name')).toHaveValue(saved.fullName);
  expect(screen.getByLabelText('Phone')).toHaveValue(saved.phone);
  expect(screen.getByRole('button', { name: 'Save candidate' })).toBeEnabled();
  expect(writes).toBe(1);
});
it('focuses the Add candidate heading after keyboard navigation', async () => {
  start(root + '/candidates', () => page([]));
  const add = await screen.findByRole('link', { name: 'Add candidate' });
  add.focus();
  const user = (await import('@testing-library/user-event')).default.setup();
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('heading', { name: 'Add candidate' })).toHaveFocus();
  await user.tab();
  expect(screen.getByLabelText('Full name')).toHaveFocus();
});

const boardUrl = root + '/jobs/' + jobId + '/pipeline';
const recordUrl = root + '/applications/' + applicationId;
const boardCard = {
  id: summary.id,
  candidateId: summary.candidateId,
  jobId: summary.jobId,
  status: summary.status,
  version: summary.version,
  source: summary.source,
  submittedAt: summary.submittedAt,
  updatedAt: summary.updatedAt,
};
const countsFor = (states: Partial<Record<RecruitmentStage, number>>) =>
  Object.fromEntries(recruitmentStages.map((stage) => [stage, states[stage] ?? 0]));
const notesFixture = [
  {
    id: '1'.repeat(24),
    applicationId,
    authorId: who,
    body: 'Own interview note',
    version: 3,
    createdAt: date,
    updatedAt: date,
  },
  {
    id: '2'.repeat(24),
    applicationId,
    authorId: other,
    body: 'Other recruiter note',
    version: 1,
    createdAt: date,
    updatedAt: date,
  },
];
const eventFor = (from: RecruitmentStage, to: RecruitmentStage, version: number) => ({
  id: '9'.repeat(24),
  applicationId,
  actorId: who,
  from,
  to,
  reason: null,
  applicationVersion: version,
  createdAt: date,
});
function pipelineFixtures(p: string, application: unknown = app, posting = job) {
  if (p === root + '/jobs/' + jobId) return success(posting);
  if (p === root + '/candidates/' + who) return success(person);
  if (p === recordUrl) return success(application);
  if (p.endsWith('/stage-history') || p.endsWith('/notes')) return page([]);
  return error(404, 'NOT_FOUND');
}

it('shows all eight board lanes, authoritative counts and bounded stage pages', async () => {
  const queries: string[] = [];
  start(boardUrl, (p, init, url) => {
    if (p === boardUrl) {
      expect(new Headers(init.headers).get('X-TalentFlow-Session')).toBe(session);
      const stage = url.searchParams.get('status'),
        cursor = url.searchParams.get('cursor');
      queries.push(url.search);
      return success({
        counts: countsFor({ SUBMITTED: 12, HIRED: 1 }),
        items: stage === 'SUBMITTED' && !cursor ? [boardCard] : [],
        nextCursor: stage === 'SUBMITTED' && !cursor ? 'stage_2' : null,
      });
    }
    return pipelineFixtures(p);
  });
  const link = await screen.findByRole('link', { name: person.fullName });
  expect(link).toHaveAttribute('href', recordUrl);
  expect(screen.getByText('13 applications')).toBeVisible();
  for (const name of [
    'Submitted',
    'Screening',
    'Shortlisted',
    'Interview',
    'Offer',
    'Hired',
    'Rejected',
    'Withdrawn',
  ])
    expect(screen.getByRole('heading', { name })).toBeVisible();
  const lane = screen.getByRole('region', { name: 'Submitted' });
  expect(within(lane).getByLabelText('12 applications')).toBeVisible();
  fireEvent.click(within(lane).getByRole('button', { name: 'Next' }));
  await within(lane).findByText('No applications on this page.');
  expect(queries).toContain('?limit=5&cursor=stage_2&status=SUBMITTED');
  expect(within(lane).getByLabelText('12 applications')).toBeVisible();
});

it('validates reasons in the keyboard move dialog, sends the current version and reloads after a drag conflict', async () => {
  let status: RecruitmentStage = 'SHORTLISTED',
    version = 7;
  const moves: unknown[] = [];
  start(boardUrl, (p, init, url) => {
    if (p === boardUrl) {
      const matching = !url.searchParams.has('status') || url.searchParams.get('status') === status;
      return success({
        counts: countsFor({ [status]: 1 }),
        items: matching ? [{ ...boardCard, status, version }] : [],
        nextCursor: null,
      });
    }
    if (p.endsWith('/transition')) {
      expect(new Headers(init.headers).get('X-TalentFlow-CSRF')).toBe('1');
      moves.push(JSON.parse(String(init.body)));
      if (moves.length === 2) return error(409, 'VERSION_CONFLICT');
      const from = status;
      status = 'SCREENING';
      version += 1;
      return success({
        application: { ...boardCard, status, version },
        event: eventFor(from, status, version),
      });
    }
    return pipelineFixtures(p);
  });
  const user = (await import('@testing-library/user-event')).default.setup();
  const move = await screen.findByRole('button', { name: 'Move ' + person.fullName });
  move.focus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  fill('Move to', 'SCREENING');
  click('Confirm move');
  expect(screen.getByLabelText('Reason (required)')).toHaveFocus();
  expect(moves).toEqual([]);
  fill('Reason (required)', 'Return for another review');
  click('Confirm move');
  expect(await screen.findByText('Stage updated.')).toBeVisible();
  expect(moves).toEqual([{ status: 'SCREENING', version: 7, reason: 'Return for another review' }]);
  const card = (await screen.findByRole('link', { name: person.fullName })).closest('article')!;
  const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
  fireEvent.dragStart(card, { dataTransfer: transfer });
  fireEvent.drop(screen.getByRole('region', { name: 'Shortlisted' }), { dataTransfer: transfer });
  expect(screen.getByLabelText('Move to')).toHaveValue('SHORTLISTED');
  click('Confirm move');
  expect(await screen.findByText(/application or job changed/)).toBeVisible();
  await screen.findByRole('button', { name: 'Move ' + person.fullName });
  expect(moves).toHaveLength(2);
  expect(transfer.setData).toHaveBeenCalledWith('text/plain', 'Move application');
});

it('keeps ambiguous writes blocked across remount until the saved application is reviewed', async () => {
  let writes = 0;
  const handler: Parameters<typeof start>[1] = (p, init) => {
    if (p === boardUrl)
      return success({ counts: countsFor({ SUBMITTED: 1 }), items: [boardCard], nextCursor: null });
    if (p.endsWith('/transition') && init.method === 'POST') {
      writes += 1;
      return error(503, 'TENANT_COMMIT_UNKNOWN');
    }
    return pipelineFixtures(p);
  };
  start(boardUrl, handler);
  const move = await screen.findByRole('button', { name: 'Move ' + person.fullName });
  fireEvent.click(move);
  fill('Move to', 'SCREENING');
  click('Confirm move');
  expect(await screen.findByText(/The move may have been saved/)).toBeVisible();
  expect(await screen.findByText('Outcome needs review')).toBeVisible();
  cleanup();
  start(recordUrl, handler);
  expect(await screen.findByText(/Check the saved stage/)).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Add note' })).not.toBeInTheDocument();
  expect(
    [...Array(window.sessionStorage.length)].map((_, i) => window.sessionStorage.key(i)).join(' '),
  ).not.toContain(person.fullName);
  const review = await screen.findByRole('button', { name: 'I reviewed the latest information' });
  expect(writes).toBe(1);
  fireEvent.click(review);
  expect(await screen.findByRole('button', { name: 'Move application' })).toBeEnabled();
  expect(writes).toBe(1);
});

it('shows attributed history, only edits own notes, and reloads authoritative text on a stale note version', async () => {
  let attempts = 0;
  start(recordUrl, (p, init) => {
    if (p.endsWith('/stage-history')) return page([eventFor('SUBMITTED', 'SCREENING', 2)]);
    if (p.endsWith('/notes'))
      return page(
        attempts
          ? [{ ...notesFixture[0], body: 'New server text', version: 4 }, notesFixture[1]]
          : notesFixture,
      );
    if (p.endsWith('/notes/' + notesFixture[0]!.id)) {
      attempts += 1;
      expect(init.method).toBe('PATCH');
      expect(JSON.parse(String(init.body))).toEqual({ body: 'Revised review', version: 3 });
      return error(409, 'VERSION_CONFLICT');
    }
    return pipelineFixtures(p, { ...app, status: 'SCREENING', version: 2 });
  });
  expect(await screen.findByText('Submitted → Screening')).toBeVisible();
  expect(screen.getByText('Member ' + other, { exact: false })).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'Edit note' })).toHaveLength(1);
  click('Edit note');
  fill('Note', 'Revised review');
  click('Save note');
  expect(await screen.findByText('New server text')).toBeVisible();
  expect(screen.getByText(/The record changed/)).toBeVisible();
  expect(attempts).toBe(1);
});

it.each([
  { status: 'CLOSED', stage: 'SUBMITTED' },
  { status: 'PUBLISHED', stage: 'HIRED' },
])(
  'keeps history and notes readable for $status / $stage without mutation controls',
  async ({ status, stage }) => {
    start(recordUrl, (p) =>
      p.endsWith('/notes')
        ? page(notesFixture)
        : pipelineFixtures(p, { ...app, status: stage }, { ...job, status }),
    );
    expect(await screen.findByText('Own interview note')).toBeVisible();
    for (const name of ['Move application', 'Add note', 'Edit note'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    if (stage === 'HIRED')
      expect(screen.queryByRole('button', { name: 'Attach PDF' })).not.toBeInTheDocument();
  },
);

it('does not request board or candidate data when a restricted role follows a pipeline link', async () => {
  const fetcher = start(boardUrl, () => error(403, 'FORBIDDEN'), 'HIRING_MANAGER');
  expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeVisible();
  expect(
    fetcher.mock.calls
      .map(([input]) => String(input))
      .some((url) => url.endsWith('/pipeline') || url.includes('/candidates/')),
  ).toBe(false);
});

const syntheticResumeId = '6'.repeat(24);
const syntheticAnalysisUrl = recordUrl + '/resume-analysis';
const attachedApplication = {
  ...app,
  resume: { id: syntheticResumeId, mediaType: 'application/pdf', size: 1000 },
};
const resultFixture = {
  headline: { page: 1, text: 'Synthetic platform engineer' },
  skills: [{ page: 2, text: 'TypeScript' }],
  experience: null,
  education: null,
  certifications: null,
  projects: null,
  summary: null,
};
const analysisData = (job: unknown = null) =>
  success({ applicationId, resumeId: syntheticResumeId, job });
const analysisJob = {
  revision: 3,
  engineVersion: 1,
  updatedAt: date,
  result: null,
  error: null,
  canRetry: false,
  reviewed: null,
};

it('starts the authorized resume revision, then displays evidence and records recruiter review', async () => {
  const writes: string[] = [];
  let saved: Record<string, unknown> | null = null;
  start(recordUrl, (p, init) => {
    if (p.startsWith(syntheticAnalysisUrl)) {
      expect(new Headers(init.headers).get('X-TalentFlow-Session')).toBe(session);
      if (init.method === 'POST') {
        writes.push(p);
        const body: unknown = JSON.parse(String(init.body));
        if (p.endsWith('/review')) {
          expect(body).toEqual({ resumeId: syntheticResumeId, revision: 3 });
          saved = { ...saved, revision: 4, reviewed: { at: date, by: who } };
        } else {
          expect(body).toEqual({ resumeId: syntheticResumeId });
          saved = { ...analysisJob, status: 'SUCCEEDED', result: resultFixture };
        }
      }
      return analysisData(saved);
    }
    return pipelineFixtures(p, attachedApplication);
  });
  await screen.findByRole('button', { name: 'Start analysis' });
  click('Start analysis');
  expect(await screen.findByText('Synthetic platform engineer')).toBeVisible();
  expect(screen.getByText('PDF page 2')).toBeVisible();
  expect(screen.getAllByText('Unknown').length).toBe(5);
  click('Mark reviewed');
  expect(await screen.findByRole('dialog', { name: 'Mark analysis reviewed?' })).toBeVisible();
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Mark analysis reviewed?' })).getByRole('button', {
      name: 'Mark reviewed',
    }),
  );
  expect(await screen.findByText(/Reviewed by you/)).toBeVisible();
  expect(writes).toEqual([syntheticAnalysisUrl, syntheticAnalysisUrl + '/review']);
});

it('handles processing failure and uncertain retry without replaying the mutation', async () => {
  let writes = 0,
    reads = 0;
  start(recordUrl, (p, init) => {
    if (p === syntheticAnalysisUrl + '/retry') {
      writes += 1;
      expect(JSON.parse(String(init.body))).toEqual({ resumeId: syntheticResumeId, revision: 3 });
      return error(503, 'TENANT_COMMIT_UNKNOWN');
    }
    if (p === syntheticAnalysisUrl) {
      reads += 1;
      return analysisData(
        writes
          ? { ...analysisJob, status: 'PROCESSING' }
          : { ...analysisJob, status: 'FAILED', error: 'PROVIDER_INVALID', canRetry: true },
      );
    }
    return pipelineFixtures(p, attachedApplication);
  });
  await screen.findByText(/invalid result/);
  click('Retry analysis');
  expect(await screen.findByText('Processing resume…')).toBeVisible();
  expect(screen.getByText(/request may have been saved/)).toBeVisible();
  expect(writes).toBe(1);
  expect(reads).toBeGreaterThanOrEqual(2);
});

it('presents the analysis gate without exposing start, retry or result controls', async () => {
  start(recordUrl, (p) =>
    p === syntheticAnalysisUrl
      ? error(403, 'ANALYSIS_DISABLED')
      : pipelineFixtures(p, attachedApplication),
  );
  expect(
    await screen.findByText('Resume analysis is unavailable in this environment.'),
  ).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Start analysis' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Retry analysis' })).not.toBeInTheDocument();
});

const matchUrl = recordUrl + '/match';
const matchingInput = {
  jobId,
  jobVersion: 2,
  resumeId: syntheticResumeId,
  analysisId: '7'.repeat(24),
  evidenceDigest: '8'.repeat(64),
  algorithmVersion: 1,
};
const matchCounts = {
  requiredSkills: { evidenced: 1, notEvidenced: 0, uncertain: 0 },
  preferredSkills: { evidenced: 0, notEvidenced: 1, uncertain: 0 },
  experience: { evidenced: 0, notEvidenced: 0, uncertain: 0 },
  qualifications: { evidenced: 0, notEvidenced: 0, uncertain: 0 },
};
const matchResult = {
  id: '9'.repeat(24),
  revision: 1,
  createdAt: date,
  reviewed: null,
  coverage: matchCounts,
  requirements: [
    {
      key: 'requiredSkills-1',
      group: 'requiredSkills',
      label: 'TypeScript',
      status: 'EVIDENCED',
      reason: 'SOURCE_MATCH',
      evidence: [{ page: 2, text: 'typescript' }],
    },
    {
      key: 'preferredSkills-2',
      group: 'preferredSkills',
      label: 'Docker',
      status: 'NOT_EVIDENCED',
      reason: 'NO_SOURCE',
      evidence: [],
    },
  ],
};
it('generates and reviews job requirement coverage without a combined score', async () => {
  let writes = 0;
  start(recordUrl, (p, init) => {
    if (p === syntheticAnalysisUrl) return analysisData(null);
    if (p.startsWith(matchUrl)) {
      if (init.method === 'POST') {
        writes += 1;
        expect(JSON.parse(String(init.body))).toEqual(
          p.endsWith('/review')
            ? { ...matchingInput, matchId: matchResult.id, revision: 1 }
            : matchingInput,
        );
      }
      return success({
        applicationId,
        status: writes ? 'CURRENT' : 'READY',
        input: matchingInput,
        result: writes
          ? {
              ...matchResult,
              ...(writes > 1 ? { revision: 2, reviewed: { by: who, at: date } } : {}),
            }
          : null,
      });
    }
    return pipelineFixtures(p, attachedApplication);
  });
  await screen.findByRole('button', { name: 'Run match' });
  click('Run match');
  expect(await screen.findByText('PDF page 2')).toBeVisible();
  expect(screen.getByText('1/1 evidenced')).toBeVisible();
  expect(screen.getByText('0/1 evidenced')).toBeVisible();
  click('Mark match reviewed');
  click('Confirm match review');
  expect(await screen.findByText('Coverage reviewed')).toBeVisible();
  expect(writes).toBe(2);
});

it('hides obsolete evidence and reconciles uncertain matching writes without replay', async () => {
  let writes = 0;
  start(recordUrl, (p, init) => {
    if (p === syntheticAnalysisUrl) return analysisData(null);
    if (p === matchUrl) {
      if (init.method === 'POST') {
        writes += 1;
        return error(503, 'TENANT_COMMIT_UNKNOWN');
      }
      return success({ applicationId, status: 'STALE', input: matchingInput, result: null });
    }
    return pipelineFixtures(p, attachedApplication);
  });
  expect(await screen.findByText(/previous match is out of date/)).toBeVisible();
  expect(screen.queryByText('PDF page 2')).not.toBeInTheDocument();
  click('Run updated match');
  expect(await screen.findByText(/request may have been saved/)).toBeVisible();
  expect(await screen.findByRole('button', { name: 'Run updated match' })).toBeEnabled();
  expect(writes).toBe(1);
});

it('shows per-category coverage in the job applicant list when a current analysis is available', async () => {
  const jobPath = root + '/jobs/' + jobId;
  start(jobPath, (p) =>
    p === jobPath + '/applications'
      ? page([{ ...summary, hasResume: true, matchCoverage: matchCounts }])
      : pipelineFixtures(p),
  );
  await screen.findByRole('button', { name: 'View job applications' });
  click('View job applications');
  expect(await screen.findByRole('columnheader', { name: 'Match coverage' })).toBeVisible();
  expect(screen.getByText('1/1 evidenced')).toBeVisible();
});

const interviewsRoot = root + '/interviews';
const interviewId = '4'.repeat(24);
const interviewFixture = {
  id: interviewId,
  organizationId: org,
  applicationId,
  jobId,
  candidateName: person.fullName,
  jobTitle: job.title,
  round: 1,
  version: 1,
  status: 'SCHEDULED',
  type: 'VIDEO',
  timeZone: 'America/New_York',
  startAt: '2027-11-07T05:30:00.000Z',
  endAt: '2027-11-07T07:00:00.000Z',
  interviewerIds: [who],
  interviewers: [{ id: who, name: 'Tester' }],
  location: null,
  meetingLink: 'https://meet.example.invalid/room',
  createdAt: date,
  updatedAt: date,
};
it('handles daylight-saving gaps and exposes both occurrences of a repeated local time', async () => {
  const { possibleInstants } = await import('../src/features/interviews/time');
  expect(possibleInstants('2026-03-08T02:30', 'America/New_York')).toEqual([]);
  expect(possibleInstants('2026-11-01T01:30', 'America/New_York')).toEqual([
    '2026-11-01T05:30:00.000Z',
    '2026-11-01T06:30:00.000Z',
  ]);
  expect(possibleInstants('2026-06-01T15:30', 'Asia/Kolkata')).toEqual([
    '2026-06-01T10:00:00.000Z',
  ]);
});

it('schedules an application round with explicit DST offset and interviewer assignment', async () => {
  let submitted: unknown;
  start(interviewsRoot + '/new/' + applicationId, (path, init) => {
    if (path.endsWith('/interviewers')) return page([{ id: who, name: 'Tester' }]);
    if (path === interviewsRoot && init.method === 'POST') {
      submitted = JSON.parse(String(init.body));
      expect(new Headers(init.headers).get('X-TalentFlow-Session')).toBe(session);
      return success(interviewFixture);
    }
    if (path === interviewsRoot + '/' + interviewId) return success(interviewFixture);
    if (path.endsWith('/feedback') || path.endsWith('/history')) return page([]);
    return pipelineFixtures(path);
  });
  await screen.findByRole('checkbox', { name: 'Tester' });
  fill('Time zone', 'America/New_York');
  fill('Start time', '2027-11-07T01:30');
  fill('Start time offset', '2027-11-07T05:30:00.000Z');
  fill('End time', '2027-11-07T02:00');
  fill('Meeting link', 'https://meet.example.invalid/room');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tester' }));
  click('Schedule interview');
  expect(await screen.findByRole('heading', { name: 'Interview details' })).toBeVisible();
  expect(submitted).toMatchObject({
    applicationId,
    round: 1,
    startAt: '2027-11-07T05:30:00.000Z',
    endAt: '2027-11-07T07:00:00.000Z',
    timeZone: 'America/New_York',
    interviewerIds: [who],
  });
});

it('changes calendar weeks and distinguishes calendar and upcoming queries', async () => {
  const queries: URLSearchParams[] = [];
  start(interviewsRoot, (path, _, url) => {
    if (path === interviewsRoot) {
      queries.push(url.searchParams);
      return page([]);
    }
    return pipelineFixtures(path);
  });
  await screen.findByText('No scheduled interviews in the next 30 days.');
  expect(queries.some((query) => query.get('status') === 'SCHEDULED')).toBe(true);
  const original = queries.find((query) => !query.has('status'))?.get('from');
  click('Next week');
  await waitFor(() =>
    expect(queries.some((query) => !query.has('status') && query.get('from') !== original)).toBe(
      true,
    ),
  );
});

it('records a cancellation reason and reloads the versioned outcome', async () => {
  let saved = false;
  start(interviewsRoot + '/' + interviewId, (path, init) => {
    if (path === interviewsRoot + '/' + interviewId)
      return success(
        saved ? { ...interviewFixture, status: 'CANCELLED', version: 2 } : interviewFixture,
      );
    if (path.endsWith('/outcome')) {
      expect(JSON.parse(String(init.body))).toEqual({
        version: 1,
        status: 'CANCELLED',
        reason: 'Synthetic scheduling conflict',
      });
      saved = true;
      return success({ ...interviewFixture, status: 'CANCELLED', version: 2 });
    }
    if (path.endsWith('/history') || path.endsWith('/feedback')) return page([]);
    return pipelineFixtures(path);
  });
  await screen.findByRole('button', { name: 'Cancel interview' });
  click('Cancel interview');
  click('Confirm cancellation');
  expect(screen.getByText('Enter a cancellation reason of up to 400 characters.')).toBeVisible();
  expect(saved).toBe(false);
  fill('Cancellation reason', 'Synthetic scheduling conflict');
  click('Confirm cancellation');
  expect(await screen.findByText('Cancelled', { exact: true })).toBeVisible();
});

it('submits assigned job-related feedback and gates the interview workspace for viewers', async () => {
  let record: unknown;
  start(interviewsRoot + '/' + interviewId, (path, init) => {
    if (path === interviewsRoot + '/' + interviewId)
      return success({ ...interviewFixture, status: 'COMPLETED' });
    if (path.endsWith('/history')) return page([]);
    if (path.endsWith('/feedback') && init.method === 'POST') {
      const body = JSON.parse(String(init.body));
      expect(body).toEqual({
        criteria: {
          ROLE_SKILLS: 'EVIDENCE_OBSERVED',
          WORK_SAMPLE: 'NOT_ASSESSED',
          JOB_RELATED_REASONING: 'NOT_ASSESSED',
        },
        observations: 'Explained a transactional update.',
      });
      record = {
        ...body,
        id: '5'.repeat(24),
        interviewId,
        authorId: who,
        authorName: 'Tester',
        version: 1,
        createdAt: date,
        updatedAt: date,
      };
      return success(record);
    }
    if (path.endsWith('/feedback')) return page(record ? [record] : []);
    return pipelineFixtures(path);
  });
  await screen.findByRole('button', { name: 'Add feedback' });
  click('Add feedback');
  fill('Role skills', 'EVIDENCE_OBSERVED');
  fill('Written observations', 'Explained a transactional update.');
  click('Save feedback');
  expect(
    await screen.findByText('Explained a transactional update.', { selector: 'p' }),
  ).toBeVisible();
  cleanup();
  const requests = start(interviewsRoot, () => error(403, 'FORBIDDEN'), 'VIEWER');
  expect(await screen.findByRole('heading', { name: 'Access denied' })).toBeVisible();
  expect(requests.mock.calls.some(([url]) => String(url).includes('/interviews'))).toBe(false);
});

function analyticsFixture(url: URL, empty = false) {
  const count = empty ? 0 : 8;
  const stages = {
    SUBMITTED: count,
    SCREENING: 0,
    SHORTLISTED: 0,
    INTERVIEW: 0,
    OFFER: 0,
    HIRED: 0,
    REJECTED: 0,
    WITHDRAWN: 0,
  };
  const names = ['SUBMITTED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED'];
  return {
    organizationId: org,
    jobId: url.searchParams.get('jobId'),
    asOf: date,
    startAt: date,
    endAt: date,
    timeZone: url.searchParams.get('timeZone'),
    from: url.searchParams.get('from'),
    to: url.searchParams.get('to'),
    kpis: {
      activeJobs: count ? 1 : 0,
      applications: count,
      interviews: count ? 2 : 0,
      hires: count ? 1 : 0,
      averageDaysToHire: count ? 3 : null,
      timedHires: count ? 1 : 0,
    },
    trend: [{ date: url.searchParams.get('from'), applications: count, hires: count ? 1 : 0 }],
    currentStages: stages,
    reachedStages: stages,
    source: { PUBLIC: count, MANUAL: 0 },
    conversion: names.slice(1).map((to, i) => ({
      from: names[i],
      to,
      eligible: i === 0 ? count : 0,
      advanced: 0,
      rate: i === 0 && count ? 0 : null,
    })),
    upcoming: [],
    hiredWithoutHistoryInWindow: 0,
    jobCount: count ? 1 : 0,
    jobs: count
      ? [
          {
            id: jobId,
            title: job.title,
            applications: count,
            interviews: 2,
            hires: 1,
            averageDaysToHire: 3,
            timedHires: 1,
          },
        ]
      : [],
  };
}

it('renders authoritative KPI data, accessible trend data and applies scoped filters', async () => {
  const calls: URLSearchParams[] = [];
  start(root + '/overview', (path, init, url) => {
    if (path.endsWith('/jobs')) return page([job]);
    expect(path).toBe(root + '/analytics');
    expect(new Headers(init.headers).get('X-TalentFlow-Session')).toBe(session);
    calls.push(url.searchParams);
    return success(analyticsFixture(url));
  });
  expect(await screen.findByRole('heading', { name: 'Historical funnel' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Current stage distribution' })).toBeVisible();
  expect(
    screen.getByRole('img', { name: '8 applications and 1 hire across the selected dates' }),
  ).toBeVisible();
  fireEvent.click(screen.getByText('View daily data'));
  expect(screen.getByRole('table', { name: 'Daily applications and hires' })).toBeVisible();
  fill('Start date', '2026-10-01');
  fill('End date', '2026-10-09');
  fill('Time zone', 'UTC');
  fill('Job', jobId);
  click('Apply filters');
  await waitFor(() => expect(calls.at(-1)?.get('jobId')).toBe(jobId));
  expect(calls.at(-1)?.get('from')).toBe('2026-10-01');
  expect(calls.at(-1)?.get('to')).toBe('2026-10-09');
  expect(calls.at(-1)?.get('timeZone')).toBe('UTC');
});

it('retries API failures and shows an explicit empty analytics report with unavailable averages', async () => {
  let reports = 0;
  start(root + '/overview', (path, _, url) => {
    if (path.endsWith('/jobs')) return page([]);
    reports++;
    return reports === 1
      ? error(503, 'DATABASE_UNAVAILABLE')
      : success(analyticsFixture(url, true));
  });
  expect(await screen.findByText(/temporarily unavailable/)).toBeVisible();
  click('Try again');
  expect(
    await screen.findByText('No submissions or first recorded hires in this range.'),
  ).toBeVisible();
  expect(screen.getByText('Unavailable')).toBeVisible();
  expect(screen.getAllByText('No prior-stage arrivals')).toHaveLength(5);
  expect(screen.queryByRole('img', { name: /across the selected dates/ })).not.toBeInTheDocument();
});

it.each(['VIEWER', 'HIRING_MANAGER'])(
  'keeps the limited overview for %s without requesting analytics',
  async (role) => {
    const requests = start(root + '/overview', () => error(403, 'FORBIDDEN'), role);
    expect(await screen.findByText('Your role')).toBeVisible();
    expect(screen.queryByRole('form', { name: 'Report filters' })).not.toBeInTheDocument();
    expect(requests.mock.calls.some(([url]) => String(url).includes('/analytics'))).toBe(false);
  },
);
