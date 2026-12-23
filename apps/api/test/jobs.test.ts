import {
  pairedResumeStorage,
  reconcileResumeStorage,
  resumeCollectionOwner,
} from '../src/modules/candidates/storage-ownership.js';
import { mkdtemp, readdir, rename, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { candidateModels } from '../src/modules/candidates/models.js';
import { localResumeStorage, type ResumeStorage } from '../src/modules/candidates/storage.js';
import { purgeExpiredResumes } from '../src/modules/candidates/retention.js';
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { afterEach, afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  dataUseNoticeVersion,
  careerJobListSchema,
  careerJobResponseSchema,
  jobDetailSchema,
  jobListSchema,
  organizationSchema,
  type ManagedRole,
  type RecruitmentStage,
} from '@talentflow/shared';
import { createApp } from '../src/app.js';
import { interviewModels, type InterviewModels } from '../src/modules/interviews/models.js';
import { analysisModels, type AnalysisModels } from '../src/modules/resume-analysis/models.js';
import { analysisQueue } from '../src/modules/resume-analysis/queue.js';
import { analysisProcessor } from '../src/modules/resume-analysis/processor.js';
import { parseEnvironment } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import { authModels, type AuthModels } from '../src/modules/auth/models.js';
import { jobModels, type JobModels } from '../src/modules/jobs/models.js';
import {
  organizationModels,
  type OrganizationModels,
} from '../src/modules/organizations/models.js';

const prefix = '/api/v1/organizations';
const origin = 'http://localhost:5173';
const password = randomUUID();
type Actor = { id: string; email: string; cookie: string; session: string };
type Workspace = { id: string; publicId: string };
let database: MongoMemoryReplSet;
let connection: mongoose.Connection;
let auth: AuthModels;
let organizations: OrganizationModels;
let jobs: JobModels;
let recruitment: ReturnType<typeof candidateModels>;
let analysis: AnalysisModels;
let interviews: InterviewModels;
let storageRoot: string;
let api: ReturnType<typeof createApp>;
let passwordHash: string;

function application(
  environment: 'development' | 'production' = 'development',
  storage: ResumeStorage = localResumeStorage(storageRoot),
  analysisEnabled = false,
) {
  const config = parseEnvironment({
    MONGODB_URI: database.getUri(),
    WEB_ORIGIN: environment === 'production' ? 'https://example.invalid' : origin,
    NODE_ENV: environment,
    ...(environment === 'production' ? { PRODUCTION_TLS_PROXY_IP: '127.0.0.1' } : {}),
  });
  return createApp({
    config,
    auth: { config, models: auth, available: () => true },
    organizations,
    jobs,
    candidates: { models: recruitment, storage, maxBytes: 1024 },
    ...(analysisEnabled ? { analysis } : {}),
    logger: createLogger('silent'),
    database: { isReady: async () => true },
  });
}

beforeAll(async () => {
  database = await MongoMemoryReplSet.create({
    binary: { version: '8.3.16' },
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ args: ['--setParameter', 'enableTestCommands=1'] }],
  });
  connection = await mongoose
    .createConnection(database.getUri('jobs_isolated'), {
      maxAdaptiveRetries: 0,
      socketTimeoutMS: 5000,
      waitQueueTimeoutMS: 1500,
    })
    .asPromise();
  auth = authModels(connection);
  organizations = organizationModels(connection);
  jobs = jobModels(connection);
  recruitment = candidateModels(connection);
  analysis = analysisModels(connection);
  interviews = interviewModels(connection);
  await interviews.ensureIndexes();
  await analysis.ensureIndexes();
  await recruitment.ensureIndexes();
  await auth.ensureIndexes();
  await organizations.ensureIndexes();
  await jobs.ensureIndexes();
  passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}, 600000);

beforeEach(async () => {
  storageRoot = await mkdtemp(join(tmpdir(), 'talentflow-recruitment-'));
  await Promise.all(
    [
      recruitment.Candidate,
      recruitment.Application,
      recruitment.Resume,
      recruitment.StageEvent,
      recruitment.Note,
      analysis.AnalysisJob,
      analysis.AnalysisQuota,
      analysis.CandidateMatch,
      interviews.Interview,
      interviews.InterviewEvent,
      interviews.InterviewFeedback,
      auth.User,
      auth.Session,
      organizations.Organization,
      organizations.Membership,
      organizations.Invitation,
      organizations.AuditEvent,
      jobs.Job,
    ].map((model) => model.collection.deleteMany({})),
  );
  api = application();
});

afterEach(async () => {
  if (storageRoot) await rm(storageRoot, { recursive: true, force: true });
});

afterAll(async () => {
  await connection?.close();
  await database?.stop();
});

async function actor(name: string): Promise<Actor> {
  const email = name.toLowerCase().replaceAll(' ', '-') + '@example.invalid';
  const row = await auth.User.create({ fullName: name, email, passwordHash });
  const response = await request(api)
    .post('/api/v1/auth/login')
    .set({ Origin: origin, 'X-TalentFlow-CSRF': '1' })
    .send({ email, password })
    .expect(200);
  return {
    id: row._id.toString(),
    email,
    cookie: String(response.headers['set-cookie']?.[0]).split(';')[0]!,
    session: String(response.body.data.sessionId),
  };
}

function privateApi(
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  subject: Actor,
  body?: object,
) {
  const client = request(api);
  const operation = client[method](path).set({
    Origin: origin,
    Cookie: subject.cookie,
    'X-TalentFlow-Session': subject.session,
    'X-TalentFlow-CSRF': '1',
  });
  return body ? operation.send(body) : operation;
}

async function organization(owner: Actor, name = 'Talent Team'): Promise<Workspace> {
  const response = await privateApi('post', prefix, owner, { name }).expect(201);
  const org = organizationSchema.parse(response.body.data);
  expect(org.publicId).toBeDefined();
  return { id: org.id, publicId: org.publicId! };
}

async function add(owner: Actor, org: Workspace, subject: Actor, role: ManagedRole) {
  const path = prefix + '/' + org.id;
  const invitation = await privateApi('post', path + '/invitations', owner, {
    email: subject.email,
    role,
  }).expect(201);
  await privateApi('post', path + '/invitations/accept', subject, {
    token: invitation.body.data.token,
  }).expect(200);
  return (
    await organizations.Membership.findOne({ organizationId: org.id, userId: subject.id }).orFail()
  ).id as string;
}

const workspaceJobs = (org: Workspace) => prefix + '/' + org.id + '/jobs';
const careers = (org: Workspace) => '/api/v1/public/careers/' + org.publicId + '/jobs';
const publishable = {
  title: 'Backend Engineer',
  department: 'Engineering',
  description:
    'Build reliable software for our team and improve the tools customers use every day.',
  employmentType: 'FULL_TIME',
  workplaceArrangement: 'HYBRID',
  location: 'London',
  experience: { minYears: 2, maxYears: 6 },
  salary: { min: 30000, max: 80000, currency: 'gbp', period: 'YEAR' },
  openings: 2,
};

async function draft(owner: Actor, org: Workspace, input: object = { title: 'First draft' }) {
  const response = await privateApi('post', workspaceJobs(org), owner, input).expect(201);
  return jobDetailSchema.parse(response.body.data);
}

it('reconciles concurrent job requests with one receipt, one draft and one audit event', async () => {
  const owner = await actor('Receipt Owner');
  const org = await organization(owner, 'Receipt Workspace');
  const key = randomUUID();
  const submit = (title: string) =>
    privateApi('post', workspaceJobs(org), owner, { title }).set('Idempotency-Key', key);
  const [first, second] = await Promise.all([
    submit('Synthetic receipt').expect(201),
    submit('Synthetic receipt').expect(201),
  ]);
  expect(first.body.data.id).toBe(second.body.data.id);
  await submit('Different draft').expect(409);
  expect(await jobs.Job.countDocuments({ organizationId: org.id })).toBe(1);
  expect(
    await organizations.AuditEvent.countDocuments({
      organizationId: org.id,
      action: 'JOB_CREATED',
    }),
  ).toBe(1);
});

it('backs off failed resume deletion and detaches only the expired managed object', async () => {
  const owner = await actor('Retention Owner');
  const org = await organization(owner, 'Retention Workspace');
  const job = await published(owner, org);
  const appId = await applicationFor(owner, org, job.id, 'retention-fixture@example.invalid');
  const storage = localResumeStorage(storageRoot);
  const key = await storage.put(Buffer.from('%PDF- synthetic fixture'));
  const time = new Date();
  const row = await recruitment.Resume.create({
    organizationId: org.id,
    applicationId: appId,
    key,
    size: 23,
    mediaType: 'application/pdf',
    storageClass: 'S3',
    expiresAt: time,
  });
  await recruitment.Application.updateOne(
    { _id: appId, organizationId: org.id },
    { $set: { resumeId: row._id } },
  );
  const signal = new AbortController().signal;
  const failing = {
    ...storage,
    remove: async () => {
      throw new Error('Synthetic storage outage');
    },
  };
  await expect(
    purgeExpiredResumes(connection, recruitment, failing, signal, time),
  ).resolves.toEqual({ removed: 0, failures: 1 });
  expect(await recruitment.Resume.exists({ _id: row._id })).toBeTruthy();
  await expect(
    purgeExpiredResumes(connection, recruitment, storage, signal, time),
  ).resolves.toEqual({ removed: 0, failures: 0 });
  const later = new Date(time.getTime() + 300_001);
  await expect(
    purgeExpiredResumes(connection, recruitment, storage, signal, later),
  ).resolves.toEqual({ removed: 1, failures: 0 });
  expect(await recruitment.Resume.exists({ _id: row._id })).toBeNull();
  expect(await recruitment.Application.findById(appId).lean()).toMatchObject({ version: 2 });
  expect(
    await recruitment.Application.exists({ _id: appId, resumeId: { $exists: true } }),
  ).toBeNull();
  expect(await readdir(storageRoot)).toEqual([]);
});

function transition(owner: Actor, org: Workspace, id: string, version: number, action: string) {
  return privateApi('post', workspaceJobs(org) + '/' + id + '/transition', owner, {
    action,
    version,
  });
}

async function list(owner: Actor, org: Workspace, query: Record<string, string | number> = {}) {
  const response = await privateApi('get', workspaceJobs(org), owner).query(query).expect(200);
  return jobListSchema.parse(response.body.data);
}

describe('job creation, validation and listing', () => {
  it('creates an incomplete versioned draft, records its audit event and initializes a legacy career ID', async () => {
    const owner = await actor('Draft Owner');
    const org = await organization(owner);
    await organizations.Organization.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(org.id) },
      { $unset: { publicId: '' } },
    );
    const initial = await draft(owner, org, {
      title: '  Platform Engineer ',
      requiredSkills: ['TypeScript', 'typescript', ' Node   JS '],
      preferredSkills: ['MongoDB', 'MONGODB'],
    });
    expect(initial).toMatchObject({
      title: 'Platform Engineer',
      status: 'DRAFT',
      version: 1,
      organizationId: org.id,
      createdBy: owner.id,
      updatedBy: owner.id,
      description: null,
      publishedAt: null,
      requiredSkills: ['TypeScript', 'Node JS'],
      preferredSkills: ['MongoDB'],
    });
    const legacy = await organizations.Organization.findById(org.id).orFail();
    expect(legacy.publicId).toEqual(expect.any(String));
    expect(legacy.publicId).not.toBe(org.publicId);
    await draft(owner, org);
    expect((await organizations.Organization.findById(org.id).orFail()).publicId).toBe(
      legacy.publicId,
    );
    expect(
      await organizations.AuditEvent.findOne({
        targetId: initial.id,
        action: 'JOB_CREATED',
      }).lean(),
    ).toMatchObject({
      actorId: new mongoose.Types.ObjectId(owner.id),
      organizationId: new mongoose.Types.ObjectId(org.id),
      requestId: expect.any(String),
    });
    const detail = await privateApi('get', workspaceJobs(org) + '/' + initial.id, owner).expect(
      200,
    );
    expect(jobDetailSchema.parse(detail.body.data)).toEqual(initial);
  });

  it('rejects invalid ranges, markup, enums, oversized arrays and protected fields without persisting changes', async () => {
    const owner = await actor('Validation Owner');
    const org = await organization(owner);
    for (const body of [
      {},
      { title: '' },
      { title: 'Title', description: '<b>Markup</b>' },
      { title: 'Title', experience: { minYears: 10, maxYears: 2 } },
      { title: 'Title', experience: {} },
      { title: 'Title', openings: 0 },
      { title: 'Title', salary: { min: 5, max: 2, currency: 'USD', period: 'YEAR' } },
      { title: 'Title', salary: { min: 2, max: 5, currency: 'NOPE', period: 'YEAR' } },
      { title: 'Title', salary: { min: 2, max: 5, currency: 'USD' } },
      { title: 'Title', employmentType: 'UNKNOWN' },
      { title: 'Title', requiredSkills: Array(25).fill('One skill') },
      { title: 'Title', status: 'PUBLISHED' },
      { title: 'Title', createdBy: owner.id },
      { title: 'Title', organizationId: org.id },
      { title: 'Title', role: 'OWNER' },
    ])
      await privateApi('post', workspaceJobs(org), owner, body).expect(400);
    expect(await jobs.Job.countDocuments()).toBe(0);
    expect(await organizations.AuditEvent.countDocuments({ action: 'JOB_CREATED' })).toBe(0);
  });

  it('normalizes updates, clears optional fields, rejects stale edits and retains a single update audit', async () => {
    const owner = await actor('Edit Owner');
    const org = await organization(owner);
    const job = await draft(owner, org, { title: 'Before', department: 'Engineering' });
    const path = workspaceJobs(org) + '/' + job.id;
    for (const body of [
      { title: 'Missing version' },
      { version: 1 },
      { version: 1, status: 'CLOSED' },
      { version: 1, publicId: randomUUID() },
      { version: 1, updatedBy: owner.id },
    ])
      await privateApi('patch', path, owner, body).expect(400);
    const response = await privateApi('patch', path, owner, {
      version: 1,
      title: ' After ',
      department: null,
    }).expect(200);
    expect(jobDetailSchema.parse(response.body.data)).toMatchObject({
      title: 'After',
      department: null,
      version: 2,
      publicId: job.publicId,
      createdAt: job.createdAt,
    });
    const stale = await privateApi('patch', path, owner, { version: 1, title: 'Stale' }).expect(
      409,
    );
    expect(stale.body.error.code).toBe('JOB_VERSION_CONFLICT');
    expect(
      await organizations.AuditEvent.countDocuments({ targetId: job.id, action: 'JOB_UPDATED' }),
    ).toBe(1);
    expect((await jobs.Job.findById(job.id).orFail()).content.title).toBe('After');
  });

  it('filters normalized literal title prefixes, department and enums and uses stable scoped cursors', async () => {
    const owner = await actor('Search Owner');
    const org = await organization(owner);
    const other = await organization(owner, 'Other team');
    const a = await draft(owner, org, { ...publishable, title: 'Staff.* Engineer' });
    const b = await draft(owner, org, { ...publishable, title: 'Staff.* Engineer' });
    await draft(owner, org, {
      ...publishable,
      title: 'Staff Engineer',
      department: 'People',
      workplaceArrangement: 'REMOTE',
    });
    await draft(owner, org, {
      ...publishable,
      title: 'Intern Engineer',
      employmentType: 'INTERNSHIP',
    });
    await draft(owner, other, { ...publishable, title: 'Staff.* Engineer' });
    await transition(owner, org, b.id, 1, 'PUBLISH').expect(200);
    const params = {
      q: 'STAFF.*',
      department: 'eNgInEeRiNg',
      employmentType: 'FULL_TIME',
      workplaceArrangement: 'HYBRID',
      sort: 'title',
      order: 'asc',
      limit: 1,
    };
    const first = await list(owner, org, params);
    expect(first.items.map((row) => row.id)).toEqual([a.id, b.id].sort().slice(0, 1));
    expect(first.items[0]).not.toHaveProperty('description');
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await list(owner, org, { ...params, cursor: first.nextCursor! });
    expect(second.items.map((row) => row.id)).toEqual([a.id, b.id].sort().slice(1));
    expect(second.nextCursor).toBeNull();
    expect(
      (await list(owner, org, { ...params, status: 'PUBLISHED' })).items.map((row) => row.id),
    ).toEqual([b.id]);
    expect((await list(owner, org, { sort: 'createdAt', order: 'asc' })).items).toHaveLength(4);
    for (const query of [
      { limit: '51' },
      { order: 'other' },
      { unknown: 'value' },
      { cursor: 'invalid' },
    ])
      await privateApi('get', workspaceJobs(org), owner).query(query).expect(400);
    await privateApi('get', workspaceJobs(other), owner)
      .query({ ...params, cursor: first.nextCursor! })
      .expect(400);
    await privateApi('get', workspaceJobs(org), owner)
      .query({ ...params, order: 'desc', cursor: first.nextCursor! })
      .expect(400);
  });
});

describe('job lifecycle and role enforcement', () => {
  it('requires publication details, preserves publication time across resume and makes closed jobs terminal', async () => {
    const owner = await actor('Lifecycle Owner');
    const org = await organization(owner);
    const job = await draft(owner, org);
    const path = workspaceJobs(org) + '/' + job.id;
    const incomplete = await transition(owner, org, job.id, 1, 'PUBLISH').expect(422);
    expect(incomplete.body.error.code).toBe('JOB_PUBLICATION_REQUIREMENTS');
    await transition(owner, org, job.id, 1, 'CLOSE').expect(409);
    await privateApi('patch', path, owner, { ...publishable, location: null, version: 1 }).expect(
      200,
    );
    await transition(owner, org, job.id, 2, 'PUBLISH').expect(422);
    await privateApi('patch', path, owner, { version: 2, workplaceArrangement: 'REMOTE' }).expect(
      200,
    );
    const published = jobDetailSchema.parse(
      (await transition(owner, org, job.id, 3, 'PUBLISH').expect(200)).body.data,
    );
    expect(published).toMatchObject({
      status: 'PUBLISHED',
      version: 4,
      workplaceArrangement: 'REMOTE',
      publishedAt: expect.any(String),
    });
    await privateApi('patch', path, owner, { version: 4, description: null }).expect(422);
    await privateApi('post', path + '/transition', owner, {
      action: 'PUBLISH',
      version: 4,
      status: 'CLOSED',
    }).expect(400);
    const paused = jobDetailSchema.parse(
      (await transition(owner, org, job.id, 4, 'PAUSE').expect(200)).body.data,
    );
    expect(paused.status).toBe('PAUSED');
    await transition(owner, org, job.id, 4, 'RESUME').expect(409);
    const resumed = jobDetailSchema.parse(
      (await transition(owner, org, job.id, 5, 'RESUME').expect(200)).body.data,
    );
    expect(resumed.publishedAt).toBe(published.publishedAt);
    await transition(owner, org, job.id, 6, 'PAUSE').expect(200);
    const closed = jobDetailSchema.parse(
      (await transition(owner, org, job.id, 7, 'CLOSE').expect(200)).body.data,
    );
    expect(closed).toMatchObject({ status: 'CLOSED', version: 8, closedAt: expect.any(String) });
    for (const action of ['PUBLISH', 'PAUSE', 'RESUME', 'CLOSE'])
      await transition(owner, org, job.id, 8, action).expect(409);
    await privateApi('patch', path, owner, { version: 8, title: 'Closed edit' }).expect(409);
    await privateApi('delete', path, owner).expect(404);
    const events = await organizations.AuditEvent.find({ targetId: job.id })
      .sort({ _id: 1 })
      .lean();
    expect(events.map((event) => event.action)).toEqual([
      'JOB_CREATED',
      'JOB_UPDATED',
      'JOB_UPDATED',
      'JOB_PUBLISHED',
      'JOB_PAUSED',
      'JOB_RESUMED',
      'JOB_PAUSED',
      'JOB_CLOSED',
    ]);
    expect(
      events.every(
        (event) => String(event.actorId) === owner.id && String(event.organizationId) === org.id,
      ),
    ).toBe(true);
  });

  it.each(['ADMIN', 'RECRUITER'] as const)(
    'lets %s create, edit, publish, pause, resume and close jobs',
    async (role) => {
      const owner = await actor('Workspace Owner');
      const worker = await actor('Job Manager');
      const org = await organization(owner);
      await add(owner, org, worker, role);
      const job = await draft(worker, org, publishable);
      await privateApi('patch', workspaceJobs(org) + '/' + job.id, worker, {
        version: 1,
        title: 'New title',
      }).expect(200);
      await transition(worker, org, job.id, 2, 'PUBLISH').expect(200);
      await transition(worker, org, job.id, 3, 'PAUSE').expect(200);
      await transition(worker, org, job.id, 4, 'RESUME').expect(200);
      await transition(worker, org, job.id, 5, 'CLOSE').expect(200);
      expect((await list(worker, org)).items[0]?.status).toBe('CLOSED');
    },
  );

  it.each(['HIRING_MANAGER', 'VIEWER'] as const)(
    'allows %s to read but denies all writes and denies access after revocation',
    async (role) => {
      const owner = await actor('Workspace Owner');
      const reader = await actor('Job Reader');
      const org = await organization(owner);
      const membership = await add(owner, org, reader, role);
      const job = await draft(owner, org);
      const path = workspaceJobs(org) + '/' + job.id;
      expect((await list(reader, org)).items).toHaveLength(1);
      await privateApi('get', path, reader).expect(200);
      await privateApi('post', workspaceJobs(org), reader, { title: 'Denied' }).expect(403);
      await privateApi('patch', path, reader, { version: 1, title: 'Denied' }).expect(403);
      await transition(reader, org, job.id, 1, 'PUBLISH').expect(403);
      await privateApi('delete', prefix + '/' + org.id + '/members/' + membership, owner).expect(
        200,
      );
      await privateApi('get', path, reader).expect(404);
      await privateApi('patch', path, reader, { version: 1, title: 'Denied' }).expect(404);
      expect(await organizations.AuditEvent.countDocuments({ targetId: job.id })).toBe(1);
    },
  );

  it('scopes job IDs to tenant and preserves the session and CSRF protections', async () => {
    const ownerA = await actor('First Owner');
    const ownerB = await actor('Second Owner');
    const first = await organization(ownerA);
    const second = await organization(ownerB);
    const job = await draft(ownerB, second);
    const foreign = workspaceJobs(first) + '/' + job.id;
    const normal = workspaceJobs(second) + '/' + job.id;
    await privateApi('get', normal, ownerA).expect(404);
    await privateApi('get', foreign, ownerA).expect(404);
    await privateApi('patch', foreign, ownerA, { version: 1, title: 'Denied' }).expect(404);
    await transition(ownerA, first, job.id, 1, 'PUBLISH').expect(404);
    await privateApi('get', workspaceJobs(second) + '/invalid', ownerB).expect(400);
    await request(api).get(normal).expect(401);
    await privateApi('get', normal, { ...ownerB, session: ownerA.session }).expect(409);
    await privateApi('patch', normal, ownerB, { version: 1, title: 'Denied' })
      .unset('X-TalentFlow-CSRF')
      .expect(403);
    expect(await organizations.AuditEvent.countDocuments({ targetId: job.id })).toBe(1);
  });

  it('admits exactly one concurrent lifecycle action for the same version', async () => {
    const owner = await actor('Concurrency Owner');
    const org = await organization(owner);
    const job = await draft(owner, org, publishable);
    await transition(owner, org, job.id, 1, 'PUBLISH').expect(200);
    const results = await Promise.all([
      transition(owner, org, job.id, 2, 'PAUSE'),
      transition(owner, org, job.id, 2, 'CLOSE'),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)?.body.error.code).toBe(
      'JOB_VERSION_CONFLICT',
    );
    const final = await jobs.Job.findById(job.id).orFail();
    expect(final.version).toBe(3);
    expect(
      await organizations.AuditEvent.countDocuments({
        targetId: job.id,
        action: { $in: ['JOB_PAUSED', 'JOB_CLOSED'] },
      }),
    ).toBe(1);
  });

  it('preserves the winner when two authorized editors concurrently submit the same version', async () => {
    const owner = await actor('Competing Owner');
    const recruiter = await actor('Competing Recruiter');
    const org = await organization(owner);
    await add(owner, org, recruiter, 'RECRUITER');
    const job = await draft(owner, org, publishable);
    const path = workspaceJobs(org) + '/' + job.id;
    const [ownerEdit, recruiterEdit] = await Promise.all([
      privateApi('patch', path, owner, { version: 1, title: 'Owner edit' }),
      privateApi('patch', path, recruiter, { version: 1, title: 'Recruiter edit' }),
    ]);
    expect([ownerEdit.status, recruiterEdit.status].sort()).toEqual([200, 409]);
    const winner =
      ownerEdit.status === 200
        ? { title: 'Owner edit', actor: owner }
        : { title: 'Recruiter edit', actor: recruiter };
    const persisted = await jobs.Job.findById(job.id).orFail();
    expect(persisted.content.title).toBe(winner.title);
    expect(persisted.version).toBe(2);
    expect(String(persisted.updatedBy)).toBe(winner.actor.id);
    expect(
      await organizations.AuditEvent.countDocuments({ targetId: job.id, action: 'JOB_UPDATED' }),
    ).toBe(1);
  });

  it('rolls back the first job and public ID provisioning if the audit write is rejected', async () => {
    const owner = await actor('Creation Rollback');
    const org = await organization(owner);
    await organizations.Organization.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(org.id) },
      { $unset: { publicId: '' } },
    );
    const collMod = organizations.AuditEvent.collection.name;
    await connection.db!.command({ collMod, validator: { action: { $ne: 'JOB_CREATED' } } });
    try {
      await privateApi('post', workspaceJobs(org), owner, publishable).expect(500);
    } finally {
      await connection.db!.command({ collMod, validator: {} });
    }
    expect((await organizations.Organization.findById(org.id).orFail()).publicId).toBeUndefined();
    expect(await jobs.Job.countDocuments({ organizationId: org.id })).toBe(0);
    expect(
      await organizations.AuditEvent.countDocuments({
        organizationId: org.id,
        action: 'JOB_CREATED',
      }),
    ).toBe(0);
  });

  it('rolls back job content and version if the audit write is rejected', async () => {
    const owner = await actor('Rollback Owner');
    const org = await organization(owner);
    const job = await draft(owner, org);
    const collMod = organizations.AuditEvent.collection.name;
    await connection.db!.command({ collMod, validator: { action: { $ne: 'JOB_UPDATED' } } });
    try {
      await privateApi('patch', workspaceJobs(org) + '/' + job.id, owner, {
        version: 1,
        title: 'Rolled back',
      }).expect(500);
    } finally {
      await connection.db!.command({ collMod, validator: {} });
    }
    expect(await jobs.Job.findById(job.id).lean()).toMatchObject({
      version: 1,
      content: { title: job.title },
    });
    expect(await organizations.AuditEvent.countDocuments({ targetId: job.id })).toBe(1);
  });

  it('reports an unconfirmed commit as unknown without replaying the applied job change', async () => {
    const owner = await actor('Commit Owner');
    const org = await organization(owner);
    const job = await draft(owner, org);
    const admin = connection.db!.admin();
    await admin.command({
      configureFailPoint: 'failCommand',
      mode: { times: 1 },
      data: {
        failCommands: ['commitTransaction'],
        writeConcernError: { code: 64, errmsg: 'test acknowledgement' },
      },
    });
    try {
      const response = await privateApi('patch', workspaceJobs(org) + '/' + job.id, owner, {
        version: 1,
        title: 'Committed once',
      }).expect(503);
      expect(response.body.error.code).toBe('TENANT_COMMIT_UNKNOWN');
    } finally {
      await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
    }
    expect(await jobs.Job.findById(job.id).lean()).toMatchObject({
      version: 2,
      content: { title: 'Committed once' },
    });
    expect(
      await organizations.AuditEvent.countDocuments({ targetId: job.id, action: 'JOB_UPDATED' }),
    ).toBe(1);
  });
});

describe('development career APIs', () => {
  it('lists and returns only published jobs in the correct organization using a public allowlist', async () => {
    const owner = await actor('Career Owner');
    const org = await organization(owner, 'Public Org');
    const other = await organization(owner, 'Other Org');
    const published = await draft(owner, org, publishable);
    const second = await draft(owner, org, { ...publishable, title: 'Second public job' });
    const hidden = await draft(owner, org, publishable);
    const separate = await draft(owner, other, publishable);
    await transition(owner, org, published.id, 1, 'PUBLISH').expect(200);
    await transition(owner, org, second.id, 1, 'PUBLISH').expect(200);
    await transition(owner, other, separate.id, 1, 'PUBLISH').expect(200);
    const listResponse = await request(api).get(careers(org)).query({ limit: 1 }).expect(200);
    expect(listResponse.headers['cache-control']).toBe('no-store');
    const firstPage = careerJobListSchema.parse(listResponse.body.data);
    const next = careerJobListSchema.parse(
      (
        await request(api)
          .get(careers(org))
          .query({ limit: 1, cursor: firstPage.nextCursor })
          .expect(200)
      ).body.data,
    );
    expect([...firstPage.items, ...next.items].map((item) => item.publicId).sort()).toEqual(
      [published.publicId, second.publicId].sort(),
    );
    expect(firstPage.organization).toEqual({ name: 'Public Org', publicId: org.publicId });
    expect(Object.keys(listResponse.body.data.items[0]).sort()).toEqual([
      'department',
      'employmentType',
      'location',
      'publicId',
      'publishedAt',
      'summary',
      'title',
      'workplaceArrangement',
    ]);
    const path = careers(org) + '/' + published.publicId;
    const response = await request(api).get(path).expect(200);
    const parsed = careerJobResponseSchema.parse(response.body.data);
    expect(parsed.job).toMatchObject({
      publicId: published.publicId,
      description: publishable.description,
      salary: { currency: 'GBP' },
    });
    expect(response.body.data).toEqual(parsed);
    for (const key of [
      'id',
      'organizationId',
      'createdBy',
      'updatedBy',
      'version',
      'status',
      'titleKey',
    ])
      expect(response.body.data.job).not.toHaveProperty(key);
    await request(api)
      .get(careers(org) + '/' + hidden.publicId)
      .expect(404);
    await request(api)
      .get(careers(org) + '/' + separate.publicId)
      .expect(404);
    await request(api).get(careers(other)).query({ cursor: firstPage.nextCursor }).expect(400);
    await transition(owner, org, published.id, 2, 'PAUSE').expect(200);
    await request(api).get(path).expect(404);
    const pausedList = await request(api).get(careers(org)).expect(200);
    expect(
      careerJobListSchema.parse(pausedList.body.data).items.map((item) => item.publicId),
    ).toEqual([second.publicId]);
    await transition(owner, org, published.id, 3, 'RESUME').expect(200);
    await request(api).get(path).expect(200);
    await transition(owner, org, published.id, 4, 'CLOSE').expect(200);
    await request(api).get(path).expect(404);
    expect(
      careerJobListSchema
        .parse((await request(api).get(careers(org)).expect(200)).body.data)
        .items.map((item) => item.publicId),
    ).toEqual([second.publicId]);
  });

  it('validates public identifiers and limits, disables careers in production and rejects submission to the listing path', async () => {
    const owner = await actor('Production Fixture');
    const org = await organization(owner);
    const job = await draft(owner, org, publishable);
    await transition(owner, org, job.id, 1, 'PUBLISH').expect(200);
    await request(api)
      .get(careers(org) + '/invalid')
      .expect(400);
    await request(api).get('/api/v1/public/careers/invalid/jobs').expect(400);
    await request(api).get(careers(org)).query({ limit: 51 }).expect(400);
    await request(api)
      .get(careers(org) + '/' + randomUUID())
      .expect(404);
    await request(api)
      .get(careers(org) + '/' + job.publicId)
      .query({ extra: 'no' })
      .expect(400);
    await request(api).post(careers(org)).send({}).expect(404);
    const prod = application('production');
    await request(prod).get(careers(org)).expect(403);
    const disabled = await request(prod)
      .get(careers(org) + '/' + job.publicId)
      .expect(403);
    expect(disabled.body.error.code).toBe('CAREERS_DISABLED');
  });

  it('bounds public requests per socket IP with the development limiter', async () => {
    const owner = await actor('Limited Career Owner');
    const org = await organization(owner);
    for (let i = 0; i < 60; i++) {
      await request(api).get(careers(org)).expect(200);
    }
    const response = await request(api).get(careers(org)).expect(429);
    expect(response.body.error.code).toBe('RATE_LIMITED');
  });
});

it('rejects invalid numeric patches without clearing stored values or writing an audit event', async () => {
  const owner = await actor('Numeric Integrity Owner');
  const org = await organization(owner);
  const numeric = {
    openings: 4,
    experience: { minYears: 2, maxYears: 6 },
    salary: { min: 50, max: 100, currency: 'USD', period: 'YEAR' },
  };
  const job = await draft(owner, org, { title: 'Numeric draft', ...numeric });
  const path = workspaceJobs(org) + '/' + job.id;
  for (const patch of [
    { openings: '1e' },
    { experience: { minYears: '2.', maxYears: 6 } },
    { salary: { ...numeric.salary, max: 100000001 } },
  ])
    await privateApi('patch', path, owner, { version: 1, ...patch }).expect(400);
  const unchanged = await jobs.Job.findById(job.id).lean();
  expect(unchanged).toMatchObject({ version: 1, content: numeric });
  expect(await organizations.AuditEvent.countDocuments({ targetId: job.id })).toBe(1);
  await privateApi('patch', path, owner, {
    version: 1,
    openings: null,
    experience: null,
    salary: null,
  }).expect(200);
  const cleared = await jobs.Job.findById(job.id).lean();
  expect(cleared).toMatchObject({
    version: 2,
    content: { openings: null, experience: null, salary: null },
  });
  expect(await organizations.AuditEvent.countDocuments({ targetId: job.id })).toBe(2);
});

const people = (org: Workspace) => prefix + '/' + org.id + '/candidates';
const applications = (org: Workspace) => prefix + '/' + org.id + '/applications';
const contact = {
  fullName: 'Synthetic Applicant',
  email: 'Case+test@example.invalid',
  phone: '+1 555 0100',
};
const notice = { accepted: true, version: dataUseNoticeVersion };
const publicPost = (org: Workspace, jobPublicId: string, body: object) =>
  request(api)
    .post(careers(org) + '/' + jobPublicId + '/applications')
    .send(body);
async function person(owner: Actor, org: Workspace, input: object = contact) {
  return (await privateApi('post', people(org), owner, input).expect(201)).body.data as {
    id: string;
    version: number;
  };
}
async function published(owner: Actor, org: Workspace) {
  const job = await draft(owner, org, publishable);
  await transition(owner, org, job.id, 1, 'PUBLISH').expect(200);
  return job;
}
function pdfFixture() {
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const item of [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
  ]) {
    offsets.push(pdf.length);
    pdf += String(offsets.length - 1) + ' 0 obj\n' + item + '\nendobj\n';
  }
  const xref = pdf.length;
  pdf +=
    'xref\n0 4\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  return {
    filename: 'synthetic resume.pdf',
    mediaType: 'application/pdf',
    base64: Buffer.from(pdf).toString('base64'),
  };
}

describe('candidate and application management', () => {
  it('versions candidate changes, keeps email aliases separate, and enforces tenant uniqueness under concurrency', async () => {
    const owner = await actor('Candidate Owner');
    const other = await actor('Other Candidate Owner');
    const org = await organization(owner),
      second = await organization(other);
    const [a, b] = await Promise.all([
      privateApi('post', people(org), owner, contact),
      privateApi('post', people(org), owner, { ...contact, email: contact.email.toLowerCase() }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    const candidate = a.status === 201 ? a.body.data : b.body.data;
    await person(other, second);
    await person(owner, org, {
      ...contact,
      email: 'case@example.invalid',
      fullName: 'Different Alias',
    });
    const path = people(org) + '/' + String(candidate.id);
    await privateApi('patch', path, owner, { version: 1, headline: 'Engineer' }).expect(200);
    await privateApi('patch', path, owner, { version: 1, headline: 'Stale' }).expect(409);
    await privateApi('patch', path, owner, { version: 2, organizationId: second.id }).expect(400);
    await privateApi('patch', path, owner, {
      version: 2,
      linkedinUrl: 'javascript:placeholder',
    }).expect(400);
    await privateApi('get', path, owner)
      .expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ headline: 'Engineer', version: 2 }));
    await privateApi('get', people(second) + '/' + String(candidate.id), other).expect(404);
    const list = await privateApi('get', people(org), owner).query({ q: 'case+' }).expect(200);
    expect(list.body.data.items).toHaveLength(1);
    expect(list.body.data.items[0]).not.toHaveProperty('emailKey');
    expect(
      (await privateApi('get', people(org), owner).query({ q: 'sYnThEtIc' })).body.data.items,
    ).toHaveLength(1);
  });
  it('associates separate job applications with one candidate and filters safe list projections', async () => {
    const owner = await actor('Manual Owner');
    const org = await organization(owner);
    const candidate = await person(owner, org);
    const first = await draft(owner, org),
      second = await draft(owner, org);
    const a = await privateApi('post', applications(org), owner, {
      candidateId: candidate.id,
      jobId: first.id,
      coverLetter: 'Synthetic letter',
    }).expect(201);
    await privateApi('post', applications(org), owner, {
      candidateId: candidate.id,
      jobId: second.id,
    }).expect(201);
    await privateApi('post', applications(org), owner, {
      candidateId: candidate.id,
      jobId: first.id,
    }).expect(409);
    const page = await privateApi('get', applications(org), owner)
      .query({ source: 'MANUAL', status: 'SUBMITTED', from: '2000-01-01T00:00:00.000Z', limit: 1 })
      .expect(200);
    expect(page.body.data.items).toHaveLength(1);
    expect(page.body.data.items[0]).not.toHaveProperty('snapshot');
    const next = await privateApi('get', applications(org), owner)
      .query({
        source: 'MANUAL',
        status: 'SUBMITTED',
        from: '2000-01-01T00:00:00.000Z',
        limit: 1,
        cursor: page.body.data.nextCursor,
      })
      .expect(200);
    expect(next.body.data.items).toHaveLength(1);
    const filtered = await privateApi(
      'get',
      people(org) + '/' + candidate.id + '/applications',
      owner,
    )
      .query({ jobId: first.id })
      .expect(200);
    expect(filtered.body.data.items).toHaveLength(1);
    await privateApi('get', workspaceJobs(org) + '/' + first.id + '/applications', owner)
      .expect(200)
      .expect(({ body }) => expect(body.data.items).toHaveLength(1));
    await privateApi('patch', people(org) + '/' + candidate.id, owner, {
      version: 1,
      fullName: 'New Profile Name',
    }).expect(200);
    const detail = await privateApi(
      'get',
      applications(org) + '/' + String(a.body.data.id),
      owner,
    ).expect(200);
    expect(detail.body.data.snapshot.fullName).toBe(contact.fullName);
  });
  it('never overwrites a private candidate from an anonymous submission and deduplicates concurrent requests', async () => {
    const owner = await actor('Anonymous Owner');
    const org = await organization(owner);
    const candidate = await person(owner, org);
    const job = await published(owner, org);
    const otherJob = await draft(owner, org);
    const input = {
      ...contact,
      fullName: 'Submitted Contact',
      acknowledgement: notice,
      resume: pdfFixture(),
    };
    await publicPost(org, otherJob.publicId, input).expect(404);
    await publicPost(org, job.publicId, {
      ...input,
      acknowledgement: { accepted: true, version: 'wrong' },
    }).expect(400);
    const responses = await Promise.all([
      publicPost(org, job.publicId, input),
      publicPost(org, job.publicId, input),
    ]);
    expect(responses.map((response) => [response.status, response.body.data])).toEqual([
      [202, { accepted: true }],
      [202, { accepted: true }],
    ]);
    expect(await recruitment.Candidate.findById(candidate.id).lean()).toMatchObject({
      fullName: contact.fullName,
      version: 1,
    });
    expect(await recruitment.Application.countDocuments()).toBe(1);
    expect(await recruitment.Resume.countDocuments()).toBe(1);
    expect(await readdir(storageRoot)).toHaveLength(1);
    const app = await recruitment.Application.findOne().lean().orFail();
    expect(app).toMatchObject({
      source: 'PUBLIC',
      status: 'SUBMITTED',
      noticeVersion: dataUseNoticeVersion,
      snapshot: { fullName: 'Submitted Contact' },
    });
    const audit = await organizations.AuditEvent.findOne({ action: 'APPLICATION_SUBMITTED' })
      .lean()
      .orFail();
    expect(audit.actorId).toBeNull();
    expect(JSON.stringify(audit)).not.toContain(contact.email);
    const events = await privateApi('get', prefix + '/' + org.id + '/audit-events', owner).expect(
      200,
    );
    expect(events.body.data.items).toContainEqual(
      expect.objectContaining({ actorId: null, action: 'APPLICATION_SUBMITTED' }),
    );
  });
  it.each(['HIRING_MANAGER', 'VIEWER', 'ADMIN', 'RECRUITER'] as const)(
    'enforces candidate and resume permissions for %s',
    async (role) => {
      const owner = await actor('Resume Owner');
      const member = await actor('Resume Member');
      const stranger = await actor('Resume Stranger');
      const org = await organization(owner),
        other = await organization(stranger);
      const candidate = await person(owner, org),
        job = await draft(owner, org);
      const created = await privateApi('post', applications(org), owner, {
        candidateId: candidate.id,
        jobId: job.id,
      }).expect(201);
      const appId = String(created.body.data.id);
      const path = applications(org) + '/' + appId + '/resume';
      await privateApi('post', path, owner, { version: 1, resume: pdfFixture() })
        .expect(201)
        .expect(({ body }) => expect(body.data.resume).not.toHaveProperty('key'));
      const memberId = await add(owner, org, member, role);
      const permitted = role === 'ADMIN' || role === 'RECRUITER';
      await privateApi('get', people(org), member).expect(permitted ? 200 : 403);
      const download = await privateApi('get', path, member).expect(permitted ? 200 : 403);
      if (permitted)
        expect(download.headers['content-disposition']).toBe('attachment; filename="resume.pdf"');
      await privateApi('get', applications(other) + '/' + appId + '/resume', stranger).expect(404);
      await privateApi('post', applications(other), stranger, {
        candidateId: candidate.id,
        jobId: job.id,
      }).expect(404);
      await privateApi('get', path, { ...owner, session: stranger.session }).expect(409);
      await privateApi('delete', prefix + '/' + org.id + '/members/' + memberId, owner).expect(200);
      await privateApi('get', path, member).expect(404);
      await privateApi('post', '/api/v1/auth/logout', owner).expect(200);
      await privateApi('get', path, owner).expect(401);
    },
  );
  it('rejects invalid uploads, sanitized filenames are never served, and posture stays fail-closed', async () => {
    const owner = await actor('File Validation Owner');
    const org = await organization(owner);
    const job = await published(owner, org);
    const good = pdfFixture();
    const input = { ...contact, acknowledgement: notice };
    for (const bad of [
      { ...good, filename: '../resume.pdf' },
      { ...good, mediaType: 'text/plain' },
      { ...good, filename: 'resume.txt' },
      { ...good, base64: '' },
      { ...good, base64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64') },
    ])
      await publicPost(org, job.publicId, { ...input, resume: bad }).expect(400);
    await publicPost(org, job.publicId, {
      ...input,
      resume: { ...good, base64: Buffer.alloc(1025).toString('base64') },
    }).expect(413);
    await publicPost(org, job.publicId, {
      ...input,
      resume: { ...good, base64: 'A'.repeat(40000) },
    }).expect(413);
    const response = await request(application('production'))
      .post(careers(org) + '/' + job.publicId + '/applications')
      .send(input)
      .expect(403);
    expect(response.body.error.code).toBe('CAREERS_DISABLED');
    expect(await recruitment.Application.countDocuments()).toBe(0);
    expect(await readdir(storageRoot)).toHaveLength(0);
    await publicPost(org, job.publicId, input).expect(202);
    await publicPost(org, job.publicId, input).expect(429);
  });
  it('rechecks publication after staging when a competing job closes', async () => {
    const owner = await actor('Closure Owner');
    const org = await organization(owner);
    const job = await published(owner, org);
    const storage = localResumeStorage(storageRoot);
    let signalStaged!: () => void, release!: () => void;
    const staging = new Promise<void>((resolve) => {
      signalStaged = resolve;
    });
    const unblock = new Promise<void>((resolve) => {
      release = resolve;
    });
    api = application('development', {
      ...storage,
      async put(bytes) {
        const key = await storage.put(bytes);
        signalStaged();
        await unblock;
        return key;
      },
    });
    const pending = publicPost(org, job.publicId, {
      ...contact,
      acknowledgement: notice,
      resume: pdfFixture(),
    })
      .expect(404)
      .then((response) => response);
    await staging;
    try {
      await transition(owner, org, job.id, 2, 'CLOSE').expect(200);
    } finally {
      release();
    }
    await pending;
    expect(await recruitment.Application.countDocuments()).toBe(0);
    expect(await recruitment.Candidate.countDocuments()).toBe(0);
    expect(await readdir(storageRoot)).toHaveLength(0);
  });
  it('cleans files on a rejected audit write and retains files when commit acknowledgement is uncertain', async () => {
    const owner = await actor('Application Rollback Owner');
    const org = await organization(owner);
    const job = await published(owner, org);
    const input = { ...contact, acknowledgement: notice, resume: pdfFixture() };
    const collMod = organizations.AuditEvent.collection.name;
    await connection.db!.command({
      collMod,
      validator: { action: { $ne: 'APPLICATION_SUBMITTED' } },
    });
    try {
      await publicPost(org, job.publicId, input).expect(500);
    } finally {
      await connection.db!.command({ collMod, validator: {} });
    }
    expect(await recruitment.Application.countDocuments()).toBe(0);
    expect(await recruitment.Candidate.countDocuments()).toBe(0);
    expect(await recruitment.Resume.countDocuments()).toBe(0);
    expect(await readdir(storageRoot)).toHaveLength(0);
    const admin = connection.db!.admin();
    await admin.command({
      configureFailPoint: 'failCommand',
      mode: { times: 1 },
      data: {
        failCommands: ['commitTransaction'],
        writeConcernError: { code: 64, errmsg: 'synthetic' },
      },
    });
    try {
      const uncertain = await publicPost(org, job.publicId, input).expect(503);
      expect(uncertain.body.error.code).toBe('TENANT_COMMIT_UNKNOWN');
    } finally {
      await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
    }
    expect(await recruitment.Application.countDocuments()).toBe(1);
    expect(await recruitment.Resume.countDocuments()).toBe(1);
    expect(await organizations.AuditEvent.countDocuments({ action: 'APPLICATION_SUBMITTED' })).toBe(
      1,
    );
    expect(await readdir(storageRoot)).toHaveLength(1);
  });
  it('reconciles only old unreferenced local files and keeps a dry-run option', async () => {
    const storage = localResumeStorage(storageRoot);
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const [orphan, referenced, fresh] = await Promise.all([
      storage.put(Buffer.from('orphan')),
      storage.put(Buffer.from('referenced')),
      storage.put(Buffer.from('fresh')),
    ]);
    await Promise.all(
      [orphan, referenced].map((key) => utimes(join(storageRoot, key + '.pdf'), old, old)),
    );
    const isReferenced = async (key: string) => key === referenced;
    expect(await storage.reconcile(isReferenced)).toBe(1);
    expect(await readdir(storageRoot)).toHaveLength(3);
    expect(await storage.reconcile(isReferenced, true)).toBe(1);
    expect((await readdir(storageRoot)).sort()).toEqual(
      [referenced + '.pdf', fresh + '.pdf'].sort(),
    );
  });
});

it('cleans a staged resume if membership is revoked while the upload is pending', async () => {
  const owner = await actor('Upload Owner');
  const recruiter = await actor('Upload Recruiter');
  const org = await organization(owner);
  const memberId = await add(owner, org, recruiter, 'RECRUITER');
  const candidate = await person(owner, org);
  const job = await draft(owner, org);
  const response = await privateApi('post', applications(org), owner, {
    candidateId: candidate.id,
    jobId: job.id,
  }).expect(201);
  const appId = String(response.body.data.id);
  const storage = localResumeStorage(storageRoot);
  let stage!: () => void, unblock!: () => void;
  const staged = new Promise<void>((resolve) => {
    stage = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  api = application('development', {
    ...storage,
    async put(bytes) {
      const key = await storage.put(bytes);
      stage();
      await hold;
      return key;
    },
  });
  const uploading = privateApi('post', applications(org) + '/' + appId + '/resume', recruiter, {
    version: 1,
    resume: pdfFixture(),
  })
    .expect(404)
    .then((result) => result);
  await staged;
  try {
    await privateApi('delete', prefix + '/' + org.id + '/members/' + memberId, owner).expect(200);
  } finally {
    unblock();
  }
  await uploading;
  expect(await recruitment.Application.findById(appId).lean()).toMatchObject({ version: 1 });
  expect(await recruitment.Resume.countDocuments()).toBe(0);
  expect(await readdir(storageRoot)).toHaveLength(0);
  expect(await organizations.AuditEvent.countDocuments({ action: 'RESUME_ASSOCIATED' })).toBe(0);
});
it('leaves no database changes when storage cannot stage a resume', async () => {
  const owner = await actor('Storage Failure Owner');
  const org = await organization(owner),
    job = await published(owner, org);
  const fileInsteadOfDirectory = join(storageRoot, 'blocked');
  const store = localResumeStorage(storageRoot);
  const key = await store.put(Buffer.from('fixture'));
  const file = join(storageRoot, key + '.pdf');
  await rename(file, fileInsteadOfDirectory);
  api = application('development', localResumeStorage(fileInsteadOfDirectory));
  const result = await publicPost(org, job.publicId, {
    ...contact,
    acknowledgement: notice,
    resume: pdfFixture(),
  }).expect(503);
  expect(result.body.error.code).toBe('RESUME_STORAGE_UNAVAILABLE');
  expect(await recruitment.Application.countDocuments()).toBe(0);
  expect(await recruitment.Candidate.countDocuments()).toBe(0);
  expect(await organizations.AuditEvent.countDocuments({ action: 'APPLICATION_SUBMITTED' })).toBe(
    0,
  );
});

it('only reconciles a paired resume collection with explicit deletion confirmation', async () => {
  const foreignConnection = connection.useDb('other_storage_metadata_isolated');
  const foreign = candidateModels(foreignConnection);
  await foreign.Resume.createCollection();
  const owner = () => resumeCollectionOwner(connection, recruitment.Resume.collection.name);
  const otherOwner = () => resumeCollectionOwner(foreignConnection, foreign.Resume.collection.name);
  const lookup = (key: string) => recruitment.Resume.findOne({ key }).select('size').lean();
  const foreignLookup = (key: string) => foreign.Resume.findOne({ key }).select('size').lean();
  const storage = pairedResumeStorage(storageRoot, owner);
  const bytes = Buffer.from('synthetic fixture');
  const orphan = await storage.put(bytes),
    kept = await storage.put(bytes),
    recent = await storage.put(bytes);
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
  await Promise.all([orphan, kept].map((key) => utimes(join(storageRoot, key + '.pdf'), old, old)));
  await recruitment.Resume.create({
    organizationId: new mongoose.Types.ObjectId(),
    applicationId: new mongoose.Types.ObjectId(),
    key: kept,
    size: bytes.length,
    mediaType: 'application/pdf',
  });
  const original = (await readdir(storageRoot)).sort();
  const deletion = ['--apply', '--confirm-delete-orphan-resumes'];
  await expect(
    reconcileResumeStorage(storageRoot, otherOwner, foreignLookup, deletion),
  ).rejects.toThrow(/ownership/);
  await expect(pairedResumeStorage(storageRoot, otherOwner).put(bytes)).rejects.toThrow(
    /ownership/,
  );
  await expect(reconcileResumeStorage(storageRoot, owner, lookup, ['--apply'])).rejects.toThrow(
    /confirm-delete/,
  );
  await expect(reconcileResumeStorage(storageRoot, owner, lookup, [])).resolves.toEqual({
    mode: 'inspect',
    count: 1,
  });
  expect((await readdir(storageRoot)).sort()).toEqual(original);
  await expect(reconcileResumeStorage(storageRoot, owner, lookup, deletion)).resolves.toEqual({
    mode: 'delete',
    count: 1,
  });
  expect((await readdir(storageRoot)).filter((name) => name.endsWith('.pdf')).sort()).toEqual(
    [kept + '.pdf', recent + '.pdf'].sort(),
  );
  await expect(storage.read(kept, bytes.length)).resolves.toEqual(bytes);
});
it('requires a verified legacy adoption before cleanup of an unpaired resume directory', async () => {
  const owner = () => resumeCollectionOwner(connection, recruitment.Resume.collection.name);
  const lookup = (key: string) => recruitment.Resume.findOne({ key }).select('size').lean();
  const bytes = Buffer.from('legacy synthetic fixture');
  const key = await localResumeStorage(storageRoot).put(bytes);
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
  await utimes(join(storageRoot, key + '.pdf'), old, old);
  await expect(
    reconcileResumeStorage(storageRoot, owner, lookup, [
      '--apply',
      '--confirm-delete-orphan-resumes',
    ]),
  ).rejects.toThrow(/ownership/);
  await expect(
    reconcileResumeStorage(storageRoot, owner, lookup, ['--adopt-existing']),
  ).rejects.toThrow(/ownership/);
  await expect(pairedResumeStorage(storageRoot, owner).put(bytes)).rejects.toThrow(/ownership/);
  expect(await readdir(storageRoot)).toEqual([key + '.pdf']);
  await recruitment.Resume.create({
    organizationId: new mongoose.Types.ObjectId(),
    applicationId: new mongoose.Types.ObjectId(),
    key,
    size: bytes.length,
    mediaType: 'application/pdf',
  });
  await expect(
    reconcileResumeStorage(storageRoot, owner, lookup, ['--adopt-existing']),
  ).resolves.toEqual({ mode: 'adopt', count: 0 });
  await expect(reconcileResumeStorage(storageRoot, owner, lookup, ['--dry-run'])).resolves.toEqual({
    mode: 'inspect',
    count: 0,
  });
  await expect(pairedResumeStorage(storageRoot, owner).read(key, bytes.length)).resolves.toEqual(
    bytes,
  );
});

const pipelineBase = (org: Workspace, applicationId: string) =>
  applications(org) + '/' + applicationId;
async function applicationFor(owner: Actor, org: Workspace, jobId: string, email: string) {
  const candidate = await person(owner, org, { fullName: 'Synthetic Candidate', email });
  const result = await privateApi('post', applications(org), owner, {
    candidateId: candidate.id,
    jobId,
  }).expect(201);
  return String(result.body.data.id);
}
const move = (actor: Actor, base: string, status: string, version: number, reason?: string) =>
  privateApi('post', base + '/transition', actor, {
    status,
    version,
    ...(reason ? { reason } : {}),
  });

describe('Phase 6A recruitment pipeline', () => {
  it('enforces explicit transitions, requires backward reasons and freezes terminal applications', async () => {
    const owner = await actor('Phase Six Path Owner'),
      org = await organization(owner);
    const job = await published(owner, org),
      id = await applicationFor(owner, org, job.id, 'path@example.invalid');
    const base = pipelineBase(org, id);
    await privateApi('get', base + '/stage-history', owner)
      .expect(200)
      .expect(({ body }) => expect(body.data.items).toEqual([]));
    await move(owner, base, 'INTERVIEW', 1)
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('INVALID_STAGE_TRANSITION'));
    await move(owner, base, 'SCREENING', 1).expect(200);
    await move(owner, base, 'SCREENING', 2).expect(409);
    await move(owner, base, 'SHORTLISTED', 2).expect(200);
    await move(owner, base, 'SCREENING', 3)
      .expect(400)
      .expect(({ body }) => expect(body.error.code).toBe('STAGE_REASON_REQUIRED'));
    await move(owner, base, 'SCREENING', 3, 'Additional screening').expect(200);
    await move(owner, base, 'SHORTLISTED', 3)
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('VERSION_CONFLICT'));
    for (const [stage, version] of [
      ['SHORTLISTED', 4],
      ['INTERVIEW', 5],
      ['OFFER', 6],
      ['HIRED', 7],
    ] as const)
      await move(owner, base, stage, version).expect(200);
    await move(owner, base, 'WITHDRAWN', 8, 'Synthetic withdrawal')
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('APPLICATION_TERMINAL'));
    await privateApi('post', base + '/notes', owner, { body: 'Forbidden terminal note' }).expect(
      409,
    );
    await privateApi('post', base + '/resume', owner, { version: 8, resume: pdfFixture() }).expect(
      409,
    );
    await privateApi('get', base, owner)
      .expect(200)
      .expect(({ body }) => expect(body.data).toMatchObject({ status: 'HIRED', version: 8 }));
    expect(await readdir(storageRoot)).toEqual([]);
    expect(await recruitment.StageEvent.countDocuments({ applicationId: id })).toBe(7);
  });
  it('permits documented dispositions on draft and paused jobs and freezes closed jobs', async () => {
    const owner = await actor('Job State Pipeline Owner'),
      org = await organization(owner);
    const draftJob = await draft(owner, org);
    const draftId = await applicationFor(owner, org, draftJob.id, 'draft-stage@example.invalid');
    const draftPath = pipelineBase(org, draftId);
    await move(owner, draftPath, 'SCREENING', 1)
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('JOB_NOT_PUBLISHED'));
    await move(owner, draftPath, 'WITHDRAWN', 1).expect(400);
    await move(owner, draftPath, 'WITHDRAWN', 1, 'Applicant requested withdrawal').expect(200);
    const live = await published(owner, org),
      first = await applicationFor(owner, org, live.id, 'pause-stage@example.invalid');
    const second = await applicationFor(owner, org, live.id, 'close-stage@example.invalid');
    await transition(owner, org, live.id, 2, 'PAUSE').expect(200);
    await move(owner, pipelineBase(org, first), 'SCREENING', 1).expect(409);
    await move(
      owner,
      pipelineBase(org, first),
      'REJECTED',
      1,
      'Eligibility requirements not met',
    ).expect(200);
    await transition(owner, org, live.id, 3, 'CLOSE').expect(200);
    await move(owner, pipelineBase(org, second), 'WITHDRAWN', 1, 'Applicant requested withdrawal')
      .expect(409)
      .expect(({ body }) => expect(body.error.code).toBe('JOB_CLOSED'));
    const candidate = await person(owner, org, {
      fullName: 'Synthetic Extra',
      email: 'closed-create@example.invalid',
    });
    await privateApi('post', applications(org), owner, {
      candidateId: candidate.id,
      jobId: live.id,
    }).expect(409);
    await privateApi('post', pipelineBase(org, second) + '/notes', owner, {
      body: 'Locked job',
    }).expect(409);
    await privateApi('get', workspaceJobs(org) + '/' + live.id + '/pipeline', owner).expect(200);
  });
  it('counts all stages independently of filtering and paginates private history and applications', async () => {
    const owner = await actor('Pipeline Counts Owner'),
      org = await organization(owner);
    const job = await published(owner, org);
    const another = await published(owner, org);
    const a = await applicationFor(owner, org, job.id, 'counts-a@example.invalid');
    const b = await applicationFor(owner, org, job.id, 'counts-b@example.invalid');
    const c = await applicationFor(owner, org, job.id, 'counts-c@example.invalid');
    await applicationFor(owner, org, another.id, 'counts-other@example.invalid');
    const base = pipelineBase(org, a);
    await move(owner, base, 'SCREENING', 1).expect(200);
    await move(owner, base, 'SHORTLISTED', 2).expect(200);
    const route = workspaceJobs(org) + '/' + job.id + '/pipeline';
    const first = await privateApi('get', route, owner)
      .query({ status: 'SUBMITTED', limit: 1 })
      .expect(200);
    expect(first.body.data.counts).toEqual({
      SUBMITTED: 2,
      SCREENING: 0,
      SHORTLISTED: 1,
      INTERVIEW: 0,
      OFFER: 0,
      HIRED: 0,
      REJECTED: 0,
      WITHDRAWN: 0,
    });
    expect(first.body.data.items[0]).not.toHaveProperty('snapshot');
    const next = await privateApi('get', route, owner)
      .query({ status: 'SUBMITTED', limit: 1, cursor: first.body.data.nextCursor })
      .expect(200);
    expect(next.body.data.counts).toEqual(first.body.data.counts);
    expect([first.body.data.items[0].id, next.body.data.items[0].id].sort()).toEqual([b, c].sort());
    await privateApi('get', route, owner)
      .query({ status: 'SHORTLISTED', cursor: first.body.data.nextCursor })
      .expect(400);
    const history = await privateApi('get', base + '/stage-history', owner)
      .query({ limit: 1 })
      .expect(200);
    expect(history.body.data.items[0]).toMatchObject({
      actorId: owner.id,
      from: 'SCREENING',
      to: 'SHORTLISTED',
      applicationVersion: 3,
      reason: null,
    });
    expect(Date.parse(String(history.body.data.items[0].createdAt))).not.toBeNaN();
    const old = await privateApi('get', base + '/stage-history', owner)
      .query({ limit: 1, cursor: history.body.data.nextCursor })
      .expect(200);
    expect(old.body.data.items[0].from).toBe('SUBMITTED');
    await privateApi('get', pipelineBase(org, b) + '/stage-history', owner)
      .query({ cursor: history.body.data.nextCursor })
      .expect(400);
    const list = await privateApi('get', workspaceJobs(org) + '/' + job.id + '/applications', owner)
      .query({ status: 'SHORTLISTED' })
      .expect(200);
    expect(list.body.data.items).toHaveLength(1);
  });
  it('rejects foreign identifiers and read-only roles on every pipeline surface', async () => {
    const owner = await actor('Pipeline Scope Owner'),
      outsider = await actor('Pipeline Foreign Owner');
    const reader = await actor('Pipeline Viewer'),
      manager = await actor('Pipeline Hiring Manager');
    const org = await organization(owner),
      foreign = await organization(outsider);
    await add(owner, org, reader, 'VIEWER');
    await add(owner, org, manager, 'HIRING_MANAGER');
    const job = await published(owner, org);
    const id = await applicationFor(owner, org, job.id, 'scope@example.invalid'),
      base = pipelineBase(org, id);
    const note = await privateApi('post', base + '/notes', owner, {
      body: 'Synthetic private note',
    }).expect(201);
    const noteId = String(note.body.data.id);
    const endpoints = [
      ['get', workspaceJobs(org) + '/' + job.id + '/pipeline', undefined],
      ['post', base + '/transition', { status: 'SCREENING', version: 1 }],
      ['get', base + '/stage-history', undefined],
      ['get', base + '/notes', undefined],
      ['post', base + '/notes', { body: 'Denied' }],
      ['patch', base + '/notes/' + noteId, { body: 'Denied', version: 1 }],
    ] as const;
    for (const [method, path, body] of endpoints) {
      await privateApi(method, path, reader, body).expect(403);
      await privateApi(method, path, manager, body).expect(403);
      await privateApi(method, path.replace(org.id, foreign.id), outsider, body).expect(404);
    }
    await move({ ...owner, session: outsider.session }, base, 'SCREENING', 1).expect(409);
    await privateApi('post', '/api/v1/auth/logout', owner).expect(200);
    await move(owner, base, 'SCREENING', 1).expect(401);
    expect(await recruitment.StageEvent.countDocuments({ applicationId: id })).toBe(0);
    expect(await recruitment.Note.countDocuments({ applicationId: id })).toBe(1);
  });
  it('attributes notes, restricts edits to their author, and enforces independent note versions', async () => {
    const owner = await actor('Pipeline Notes Owner'),
      org = await organization(owner);
    const recruiter = await actor('Pipeline Note Author'),
      admin = await actor('Pipeline Admin Reader');
    await add(owner, org, recruiter, 'RECRUITER');
    await add(owner, org, admin, 'ADMIN');
    const job = await published(owner, org),
      id = await applicationFor(owner, org, job.id, 'notes@example.invalid'),
      base = pipelineBase(org, id);
    const notes = base + '/notes';
    await privateApi('post', notes, recruiter, { body: '<markup>' }).expect(400);
    await privateApi('post', notes, recruiter, { body: 'text', authorId: admin.id }).expect(400);
    const created = await privateApi('post', notes, recruiter, {
      body: 'Synthetic recruiter note',
    }).expect(201);
    expect(created.body.data).toMatchObject({ authorId: recruiter.id, version: 1 });
    const noteId = String(created.body.data.id),
      target = notes + '/' + noteId;
    await privateApi('patch', target, admin, { body: 'Not the author', version: 1 }).expect(403);
    const updates = await Promise.all([
      privateApi('patch', target, recruiter, { body: 'First update', version: 1 }),
      privateApi('patch', target, recruiter, { body: 'Second update', version: 1 }),
    ]);
    expect(updates.map((response) => response.status).sort()).toEqual([200, 409]);
    await privateApi('post', notes, admin, { body: 'Second reviewer note' }).expect(201);
    const page = await privateApi('get', notes, owner).query({ limit: 1 }).expect(200);
    const next = await privateApi('get', notes, owner)
      .query({ limit: 1, cursor: page.body.data.nextCursor })
      .expect(200);
    expect(next.body.data.items[0]).toMatchObject({
      id: noteId,
      version: 2,
      authorId: recruiter.id,
    });
    expect((await recruitment.Application.findById(id).lean())?.version).toBe(1);
    const events = await organizations.AuditEvent.find({
      organizationId: org.id,
      targetId: noteId,
    }).lean();
    expect(events.map((event) => event.action).sort()).toEqual([
      'RECRUITER_NOTE_CREATED',
      'RECRUITER_NOTE_UPDATED',
    ]);
    expect(JSON.stringify(events)).not.toContain('Synthetic recruiter note');
  });
  it('serializes competing transitions and retains one event when commit acknowledgement is lost', async () => {
    const owner = await actor('Pipeline Concurrency Owner'),
      org = await organization(owner);
    const job = await published(owner, org),
      id = await applicationFor(owner, org, job.id, 'pipeline-race@example.invalid');
    const base = pipelineBase(org, id);
    const responses = await Promise.all([
      move(owner, base, 'SCREENING', 1),
      move(owner, base, 'SCREENING', 1),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const admin = connection.db!.admin();
    await admin.command({
      configureFailPoint: 'failCommand',
      mode: { times: 1 },
      data: {
        failCommands: ['commitTransaction'],
        writeConcernError: { code: 64, errmsg: 'synthetic acknowledgement' },
      },
    });
    try {
      await move(owner, base, 'SHORTLISTED', 2)
        .expect(503)
        .expect(({ body }) => expect(body.error.code).toBe('TENANT_COMMIT_UNKNOWN'));
    } finally {
      await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
    }
    await move(owner, base, 'SHORTLISTED', 2).expect(409);
    expect(await recruitment.Application.findById(id).lean()).toMatchObject({
      status: 'SHORTLISTED',
      version: 3,
    });
    expect(await recruitment.StageEvent.countDocuments({ applicationId: id })).toBe(2);
    expect(
      await organizations.AuditEvent.countDocuments({
        targetId: id,
        action: 'APPLICATION_STAGE_CHANGED',
      }),
    ).toBe(2);
  });
  it('rolls back candidate stage, history, note writes and tenant revision when auditing fails', async () => {
    const owner = await actor('Pipeline Audit Owner'),
      org = await organization(owner);
    const job = await published(owner, org),
      id = await applicationFor(owner, org, job.id, 'pipeline-rollback@example.invalid'),
      base = pipelineBase(org, id);
    const before = await organizations.Organization.findById(org.id).select('+revision').lean();
    const collMod = organizations.AuditEvent.collection.name;
    await connection.db!.command({
      collMod,
      validator: { action: { $nin: ['APPLICATION_STAGE_CHANGED', 'RECRUITER_NOTE_CREATED'] } },
    });
    try {
      await move(owner, base, 'SCREENING', 1).expect(500);
      await privateApi('post', base + '/notes', owner, { body: 'Should not persist' }).expect(500);
    } finally {
      await connection.db!.command({ collMod, validator: {} });
    }
    expect(await recruitment.Application.findById(id).lean()).toMatchObject({
      status: 'SUBMITTED',
      version: 1,
    });
    expect(await recruitment.StageEvent.countDocuments({ applicationId: id })).toBe(0);
    expect(await recruitment.Note.countDocuments({ applicationId: id })).toBe(0);
    const after = await organizations.Organization.findById(org.id).select('+revision').lean();
    expect(after).toEqual(before);
  });
});

it('orders job closure against a competing stage move without writing after closure', async () => {
  const owner = await actor('Pipeline Closure Race Owner'),
    org = await organization(owner);
  const job = await published(owner, org),
    id = await applicationFor(owner, org, job.id, 'close-race@example.invalid');
  const base = pipelineBase(org, id);
  const [closing, moving] = await Promise.all([
    transition(owner, org, job.id, 2, 'CLOSE'),
    move(owner, base, 'SCREENING', 1),
  ]);
  expect(closing.status).toBe(200);
  const row = await recruitment.Application.findById(id).lean();
  if (moving.status === 200) {
    expect(row).toMatchObject({ status: 'SCREENING', version: 2 });
    expect(await recruitment.StageEvent.countDocuments({ applicationId: id })).toBe(1);
  } else {
    expect(moving.status).toBe(409);
    expect(moving.body.error.code).toBe('JOB_CLOSED');
    expect(row).toMatchObject({ status: 'SUBMITTED', version: 1 });
    expect(await recruitment.StageEvent.countDocuments({ applicationId: id })).toBe(0);
  }
  await move(owner, base, 'REJECTED', row!.version, 'Synthetic disposition').expect(409);
});
it('gates all pipeline routes for an authenticated production session', async () => {
  const owner = await actor('Production Pipeline Owner'),
    org = await organization(owner);
  const job = await published(owner, org),
    id = await applicationFor(owner, org, job.id, 'production-pipeline@example.invalid');
  const prod = request(application('production'));
  await auth.User.updateOne({ _id: owner.id }, { $set: { emailVerifiedAt: new Date() } });
  const headers = {
    Host: 'example.invalid',
    Origin: 'https://example.invalid',
    'X-Forwarded-Proto': 'https',
    Cookie: owner.cookie.replace('tf_session=', '__Host-tf_session='),
    'X-TalentFlow-Session': owner.session,
    'X-TalentFlow-CSRF': '1',
  };
  const base = pipelineBase(org, id);
  for (const [method, path, body] of [
    ['get', workspaceJobs(org) + '/' + job.id + '/pipeline', undefined],
    ['post', base + '/transition', { status: 'SCREENING', version: 1 }],
    ['get', base + '/stage-history', undefined],
    ['get', base + '/notes', undefined],
    ['post', base + '/notes', { body: 'Synthetic note' }],
    ['patch', base + '/notes/' + id, { body: 'Synthetic update', version: 1 }],
  ] as const) {
    const call = prod[method](path).set(headers);
    if (body) call.send(body);
    await call.expect(403).expect(({ body }) => expect(body.error.code).toBe('PIPELINE_DISABLED'));
  }
  expect(await recruitment.StageEvent.countDocuments({ applicationId: id })).toBe(0);
  expect(await recruitment.Note.countDocuments({ applicationId: id })).toBe(0);
});

async function analysisFixture() {
  const owner = await actor('Synthetic Analysis Owner');
  const org = await organization(owner, 'Synthetic Analysis Studio');
  const job = await published(owner, org);
  const id = await applicationFor(owner, org, job.id, 'analysis-candidate@example.invalid');
  const appPath = pipelineBase(org, id);
  const attached = await privateApi('post', appPath + '/resume', owner, {
    version: 1,
    resume: pdfFixture(),
  }).expect(201);
  return {
    owner,
    org,
    id,
    appPath,
    path: appPath + '/resume-analysis',
    resumeId: String(attached.body.data.resume.id),
  };
}

describe('Phase 7 persistent resume analysis', () => {
  it('atomically deduplicates queueing and fences expired leases through crash recovery', async () => {
    api = application('development', localResumeStorage(storageRoot), true);
    const { owner, path, resumeId, id } = await analysisFixture();
    const enqueued = await Promise.all(
      [0, 1].map(() => privateApi('post', path, owner, { resumeId })),
    );
    expect(enqueued.map((response) => response.status)).toEqual([202, 202]);
    expect(await analysis.AnalysisJob.countDocuments({ applicationId: id })).toBe(1);
    expect(
      await organizations.AuditEvent.countDocuments({
        targetId: id,
        action: 'RESUME_ANALYSIS_QUEUED',
      }),
    ).toBe(1);
    const queue = analysisQueue(analysis);
    const now = new Date();
    const leases = await Promise.all([queue.claim(now), queue.claim(now)]);
    expect(leases.filter(Boolean)).toHaveLength(1);
    const first = leases.find((lease) => lease !== null)!;
    const second = (await queue.claim(new Date(now.valueOf() + 61_000)))!;
    expect(second.attempts).toBe(2);
    expect(second.leaseToken).not.toBe(first.leaseToken);
    expect(
      await queue.finish(first, { error: 'PDF_NO_TEXT' }, new Date(now.valueOf() + 61_100)),
    ).toBe(false);
    const third = (await queue.claim(new Date(now.valueOf() + 122_000)))!;
    expect(third.attempts).toBe(3);
    expect(await queue.claim(new Date(now.valueOf() + 183_000))).toBeNull();
    const failed = await privateApi('get', path, owner).expect(200);
    expect(failed.body.data.job).toMatchObject({
      status: 'FAILED',
      error: 'LEASE_EXHAUSTED',
      canRetry: true,
    });
    const revision = Number(failed.body.data.job.revision);
    await privateApi('post', path + '/retry', owner, { resumeId, revision }).expect(202);
    await privateApi('post', path + '/retry', owner, { resumeId, revision }).expect(409);
    expect(await analysis.AnalysisJob.findOne({ applicationId: id }).lean()).toMatchObject({
      attempts: 0,
      manualRetries: 1,
    });
  });

  it('stores evidence only, records review atomically and enforces existing tenant and role boundaries', async () => {
    api = application('development', localResumeStorage(storageRoot), true);
    const { owner, org, path, appPath, resumeId, id } = await analysisFixture();
    const other = await actor('Synthetic Analysis Outsider'),
      viewer = await actor('Synthetic Analysis Viewer');
    await add(owner, org, viewer, 'VIEWER');
    await privateApi('get', path, other).expect(404);
    await privateApi('get', path, viewer).expect(403);
    await privateApi('post', path, viewer, { resumeId }).expect(403);
    await privateApi('post', path, owner, { resumeId: 'f'.repeat(24) }).expect(409);
    await privateApi('post', path, owner, { resumeId }).expect(202);
    const before = await privateApi('get', appPath, owner).expect(200);
    const queue = analysisQueue(analysis);
    const worker = analysisProcessor({
      candidates: recruitment,
      storage: localResumeStorage(storageRoot),
      queue,
      extract: async () => ['Synthetic Candidate\nSkills\nTypeScript\nsynthetic@example.invalid'],
      provider: {
        async select(source) {
          expect(source.map((line) => line.text)).toEqual(['Skills', 'TypeScript']);
          return {
            headline: null,
            skills: [2],
            experience: null,
            education: null,
            certifications: null,
            projects: null,
            summary: null,
          };
        },
      },
    });
    await worker((await queue.claim())!, new AbortController().signal);
    const result = await privateApi('get', path, owner).expect(200);
    expect(result.body.data.job).toMatchObject({
      status: 'SUCCEEDED',
      result: { skills: [{ page: 1, text: 'TypeScript' }], education: null },
    });
    expect(JSON.stringify(result.body.data)).not.toContain('synthetic@example.invalid');
    const revision = Number(result.body.data.job.revision);
    const reviewed = await privateApi('post', path + '/review', owner, {
      resumeId,
      revision,
    }).expect(200);
    expect(reviewed.body.data.job.reviewed.by).toBe(owner.id);
    await privateApi('post', path + '/review', owner, { resumeId, revision }).expect(409);
    const after = await privateApi('get', appPath, owner).expect(200);
    expect(after.body.data).toEqual(before.body.data);
    expect(
      await organizations.AuditEvent.countDocuments({
        targetId: id,
        action: 'RESUME_ANALYSIS_REVIEWED',
      }),
    ).toBe(1);
  });

  it('blocks unapproved external files, caps persistent requests and supersedes an obsolete resume', async () => {
    api = application('development', localResumeStorage(storageRoot), true);
    const { owner, id, path, resumeId } = await analysisFixture();
    await privateApi('post', path, owner, { resumeId }).expect(202);
    const queue = analysisQueue(analysis);
    const process = analysisProcessor({
      candidates: recruitment,
      storage: localResumeStorage(storageRoot),
      queue,
      external: { hashes: ['0'.repeat(64)], dailyLimit: 2 },
      provider: {
        async select() {
          throw new Error('Provider must not be called');
        },
      },
    });
    const claimed = (await queue.claim())!;
    await process(claimed, new AbortController().signal);
    const failed = await privateApi('get', path, owner).expect(200);
    expect(failed.body.data.job).toMatchObject({
      status: 'FAILED',
      error: 'SYNTHETIC_REQUIRED',
      canRetry: false,
    });
    expect(await analysis.AnalysisQuota.countDocuments()).toBe(0);
    const reserved = await Promise.all(
      Array.from({ length: 5 }, () => queue.reserveGeminiRequest(2)),
    );
    expect(reserved.filter(Boolean)).toHaveLength(2);
    await analysis.AnalysisJob.updateOne(
      { _id: claimed._id },
      { $set: { status: 'QUEUED', availableAt: new Date(0) } },
    );
    const obsolete = (await queue.claim())!;
    await recruitment.Application.updateOne({ _id: id }, { $unset: { resumeId: 1 } });
    await process(obsolete, new AbortController().signal);
    expect(await analysis.AnalysisJob.findById(obsolete._id).lean()).toMatchObject({
      status: 'SUPERSEDED',
    });
    await privateApi('get', path, owner).expect(404);
  });
});

async function matchingFixture() {
  api = application('development', localResumeStorage(storageRoot), true);
  const fixture = await analysisFixture();
  const detail = await privateApi('get', fixture.appPath, fixture.owner).expect(200);
  const jobId = String(detail.body.data.jobId);
  const jobPath = workspaceJobs(fixture.org) + '/' + jobId;
  await privateApi('patch', jobPath, fixture.owner, {
    version: 2,
    requiredSkills: ['TypeScript'],
    preferredSkills: ['Docker'],
    qualifications: ["Bachelor's degree in computer science"],
  }).expect(200);
  const analysisJob = await analysis.AnalysisJob.create({
    organizationId: fixture.org.id,
    applicationId: fixture.id,
    resumeId: fixture.resumeId,
    engineVersion: 1,
    status: 'SUCCEEDED',
    availableAt: new Date(),
    result: {
      headline: null,
      skills: [{ page: 1, text: 'TypeScript' }],
      experience: null,
      education: [{ page: 2, text: 'BS Computer Science' }],
      certifications: null,
      projects: null,
      summary: null,
    },
  });
  const matchPath = fixture.appPath + '/match';
  return { ...fixture, jobId, jobPath, matchPath, analysisJob };
}

describe('Phase 8 persistent candidate matching', () => {
  it('deduplicates concurrent comparison, records review atomically, and adds coverage only to scoped job applicants', async () => {
    const { owner, id, jobPath, matchPath, appPath } = await matchingFixture();
    const original = await privateApi('get', appPath, owner).expect(200);
    const ready = await privateApi('get', matchPath, owner).expect(200);
    expect(ready.body.data.status).toBe('READY');
    const input = ready.body.data.input;
    const created = await Promise.all(
      [0, 1].map(() => privateApi('post', matchPath, owner, input)),
    );
    expect(created.map((response) => response.status)).toEqual([200, 200]);
    const match = created[0]!.body.data.result;
    expect(match.id).toBe(created[1]!.body.data.result.id);
    expect(match.coverage.requiredSkills.evidenced).toBe(1);
    expect(
      match.requirements.find((row: { group: string }) => row.group === 'qualifications')
        .evidence[0].page,
    ).toBe(2);
    expect(
      await organizations.AuditEvent.countDocuments({
        targetId: id,
        action: 'CANDIDATE_MATCH_CREATED',
      }),
    ).toBe(1);
    const review = { ...input, matchId: match.id, revision: match.revision };
    await privateApi('post', matchPath + '/review', owner, review).expect(200);
    await privateApi('post', matchPath + '/review', owner, review).expect(409);
    const list = await privateApi('get', jobPath + '/applications', owner).expect(200);
    expect(list.body.data.items[0].matchCoverage).toEqual(match.coverage);
    expect(JSON.stringify(list.body.data)).not.toContain('Computer Science');
    expect((await privateApi('get', appPath, owner)).body.data).toEqual(original.body.data);
  });
  it('hides stale results on job edits or changed evidence and refuses stale review and input versions', async () => {
    const { owner, jobPath, matchPath, analysisJob } = await matchingFixture();
    const initial = await privateApi('get', matchPath, owner).expect(200);
    const input = initial.body.data.input;
    const saved = (await privateApi('post', matchPath, owner, input).expect(200)).body.data.result;
    await privateApi('patch', jobPath, owner, {
      version: input.jobVersion,
      requiredSkills: ['Docker'],
    }).expect(200);
    expect((await privateApi('get', matchPath, owner).expect(200)).body.data).toMatchObject({
      status: 'STALE',
      result: null,
    });
    expect(
      (await privateApi('get', jobPath + '/applications', owner).expect(200)).body.data.items[0]
        .matchCoverage,
    ).toBeUndefined();
    await privateApi('post', matchPath + '/review', owner, {
      ...input,
      matchId: saved.id,
      revision: saved.revision,
    }).expect(409);
    await privateApi('post', matchPath, owner, input).expect(409);
    const liveInput = (await privateApi('get', matchPath, owner).expect(200)).body.data.input;
    await privateApi('post', matchPath, owner, liveInput).expect(200);
    await analysis.AnalysisJob.updateOne(
      { _id: analysisJob._id },
      { $inc: { revision: 1 }, $set: { reviewedAt: new Date() } },
    );
    expect((await privateApi('get', matchPath, owner).expect(200)).body.data.status).toBe(
      'CURRENT',
    );
    await analysis.AnalysisJob.updateOne(
      { _id: analysisJob._id },
      { $set: { 'result.skills': [{ page: 1, text: 'Docker' }] } },
    );
    expect((await privateApi('get', matchPath, owner).expect(200)).body.data.status).toBe('STALE');
    expect(
      (await privateApi('get', jobPath + '/applications', owner).expect(200)).body.data.items[0]
        .matchCoverage,
    ).toBeUndefined();
  });
  it('preserves tenant and candidate permission checks for detail, writes and coverage', async () => {
    const { owner, org, matchPath, jobPath } = await matchingFixture();
    const outsider = await actor('Matching Outsider'),
      viewer = await actor('Matching Viewer'),
      manager = await actor('Matching Manager');
    await add(owner, org, viewer, 'VIEWER');
    await add(owner, org, manager, 'HIRING_MANAGER');
    const input = (await privateApi('get', matchPath, owner).expect(200)).body.data.input;
    for (const subject of [viewer, manager, outsider]) {
      const status = subject === outsider ? 404 : 403;
      await privateApi('get', matchPath, subject).expect(status);
      await privateApi('get', jobPath + '/applications', subject).expect(status);
      await privateApi('post', matchPath, subject, input).expect(status);
    }
    await privateApi('post', matchPath, owner, { ...input, score: 100 }).expect(400);
    expect(await analysis.CandidateMatch.countDocuments()).toBe(0);
  });
});

async function interviewFixture() {
  const owner = await actor('Synthetic Interview Owner');
  const slot = await actor('Synthetic Interview Recruiter');
  const org = await organization(owner);
  await add(owner, org, slot, 'RECRUITER');
  const job = await published(owner, org);
  const applicationId = await applicationFor(owner, org, job.id, 'interview@example.invalid');
  const start = Date.now() + 86_400_000;
  const body = {
    applicationId,
    round: 1,
    type: 'VIDEO',
    timeZone: 'Asia/Kolkata',
    interviewerIds: [slot.id],
    startAt: new Date(start).toISOString(),
    endAt: new Date(start + 3600_000).toISOString(),
    location: null,
    meetingLink: 'https://meet.example.invalid/synthetic',
  };
  return { owner, slot, org, job, body, path: prefix + '/' + org.id + '/interviews' };
}
const interviewFeedback = {
  criteria: {
    ROLE_SKILLS: 'EVIDENCE_OBSERVED',
    WORK_SAMPLE: 'NOT_ASSESSED',
    JOB_RELATED_REASONING: 'EVIDENCE_INCOMPLETE',
  },
  observations: 'Explained a versioned update and provided a relevant work sample.',
};

describe('Phase 9 interview management', () => {
  it('stores UTC dates and atomically prevents parallel overlapping bookings for the same interviewer', async () => {
    const { owner, org, path, body } = await interviewFixture();
    const parallel = await Promise.all(
      [1, 2].map((round) => privateApi('post', path, owner, { ...body, round })),
    );
    expect(parallel.map((value) => value.status).sort()).toEqual([201, 409]);
    expect(parallel.find((value) => value.status === 409)?.body.error.code).toBe(
      'INTERVIEW_CONFLICT',
    );
    const saved = parallel.find((value) => value.status === 201)!.body.data;
    expect(saved).toMatchObject({
      startAt: body.startAt,
      endAt: body.endAt,
      timeZone: body.timeZone,
      status: 'SCHEDULED',
    });
    const start = body.endAt;
    const second = await privateApi('post', path, owner, {
      ...body,
      round: 3,
      startAt: start,
      endAt: new Date(Date.parse(start) + 3600_000).toISOString(),
    }).expect(201);
    expect(second.body.data.round).toBe(3);
    const query = {
      from: body.startAt,
      to: new Date(Date.parse(start) + 7200_000).toISOString(),
      limit: '1',
    };
    const firstPage = await privateApi('get', path, owner).query(query).expect(200);
    expect(firstPage.body.data.items).toHaveLength(1);
    expect(firstPage.body.data.items[0].id).toBe(saved.id);
    await privateApi('get', path, owner)
      .query({ ...query, cursor: firstPage.body.data.nextCursor })
      .expect(200)
      .expect(({ body: { data } }) => expect(data.items[0].id).toBe(second.body.data.id));
    expect(
      await organizations.AuditEvent.countDocuments({
        organizationId: org.id,
        action: 'INTERVIEW_SCHEDULED',
      }),
    ).toBe(2);
  });

  it('versions rescheduling and outcomes, writes cancellation history and frees the booked slot', async () => {
    const { owner, path, body } = await interviewFixture();
    const created = (await privateApi('post', path, owner, body).expect(201)).body.data;
    const { applicationId, round, ...schedule } = body;
    const reschedule = {
      ...schedule,
      version: 1,
      startAt: new Date(Date.parse(body.startAt) + 3_600_000).toISOString(),
      endAt: new Date(Date.parse(body.endAt) + 3_600_000).toISOString(),
      timeZone: 'America/New_York',
    };
    await privateApi('patch', path + '/' + created.id, owner, reschedule).expect(200);
    await privateApi('patch', path + '/' + created.id, owner, reschedule).expect(409);
    const outcome = path + '/' + created.id + '/outcome';
    await privateApi('post', outcome, owner, { version: 2, status: 'COMPLETED' }).expect(409);
    await privateApi('post', outcome, owner, { version: 2, status: 'CANCELLED' }).expect(400);
    await privateApi('post', outcome, owner, {
      version: 2,
      status: 'CANCELLED',
      reason: 'Synthetic calendar change',
    }).expect(200);
    await privateApi('post', path, owner, {
      ...body,
      ...schedule,
      startAt: reschedule.startAt,
      endAt: reschedule.endAt,
      round: 2,
    }).expect(201);
    const history = await privateApi('get', path + '/' + created.id + '/history', owner).expect(
      200,
    );
    expect(history.body.data.items.map((item: { action: string }) => item.action)).toEqual([
      'CANCELLED',
      'RESCHEDULED',
      'SCHEDULED',
    ]);
    expect(history.body.data.items[0].reason).toBe('Synthetic calendar change');
    expect(history.body.data.items[1]).toMatchObject({
      previous: { startAt: body.startAt, timeZone: body.timeZone },
      next: { startAt: reschedule.startAt },
    });
    expect(await recruitment.Application.findById(applicationId).lean()).toMatchObject({
      status: 'SUBMITTED',
      version: 1,
    });
    expect(round).toBe(1);
  });

  it('rejects invalid zones and link credentials, inaccessible users, closed jobs, and terminal applications', async () => {
    const { owner, org, job, path, body } = await interviewFixture();
    const outsider = await actor('Synthetic Interview Outsider'),
      viewer = await actor('Synthetic Interview Viewer');
    const manager = await actor('Synthetic Interview Manager');
    await add(owner, org, viewer, 'VIEWER');
    await add(owner, org, manager, 'HIRING_MANAGER');
    const initial = (await privateApi('post', path, owner, body).expect(201)).body.data;
    for (const person of [outsider, viewer, manager]) {
      await privateApi('get', path + '/' + initial.id, person).expect(
        person === outsider ? 404 : 403,
      );
      await privateApi('post', path, owner, {
        ...body,
        round: 2,
        interviewerIds: [person.id],
      }).expect(400);
    }
    await privateApi('post', path, owner, { ...body, round: 2, timeZone: 'Bad/Zone' }).expect(400);
    await privateApi('post', path, owner, {
      ...body,
      round: 2,
      meetingLink: 'https://user:pass@example.invalid/meeting',
    }).expect(400);
    await recruitment.Application.updateOne(
      { _id: body.applicationId },
      { $set: { status: 'REJECTED' } },
    );
    await privateApi('post', path, owner, { ...body, round: 2 })
      .expect(409)
      .expect(({ body: { error } }) => expect(error.code).toBe('INTERVIEW_NOT_SCHEDULABLE'));
    await recruitment.Application.updateOne(
      { _id: body.applicationId },
      { $set: { status: 'SUBMITTED' } },
    );
    await transition(owner, org, job.id, 2, 'CLOSE').expect(200);
    await privateApi('post', path, owner, { ...body, round: 2 })
      .expect(409)
      .expect(({ body: { error } }) => expect(error.code).toBe('INTERVIEW_NOT_SCHEDULABLE'));
    expect(await interviews.Interview.countDocuments({ organizationId: org.id })).toBe(1);
  });

  it('allows only currently authorized assigned authors to create or version-edit completed feedback', async () => {
    const { owner, slot, org, path, body } = await interviewFixture();
    const created = (
      await privateApi('post', path, owner, {
        ...body,
        interviewerIds: [slot.id, owner.id],
      }).expect(201)
    ).body.data;
    const pathTo = path + '/' + created.id;
    await privateApi('post', pathTo + '/feedback', slot, interviewFeedback).expect(409);
    await interviews.Interview.updateOne(
      { _id: created.id },
      {
        $set: { startAt: new Date(Date.now() - 7200_000), endAt: new Date(Date.now() - 3600_000) },
      },
    );
    await privateApi('post', pathTo + '/outcome', owner, {
      version: 1,
      status: 'COMPLETED',
    }).expect(200);
    const recorded = (
      await privateApi('post', pathTo + '/feedback', slot, interviewFeedback).expect(201)
    ).body.data;
    expect(recorded.authorId).toBe(slot.id);
    await privateApi('post', pathTo + '/feedback', slot, interviewFeedback).expect(409);
    await privateApi('patch', pathTo + '/feedback/' + recorded.id, owner, {
      ...interviewFeedback,
      version: 1,
    }).expect(409);
    await privateApi('patch', pathTo + '/feedback/' + recorded.id, slot, {
      ...interviewFeedback,
      version: 1,
    })
      .expect(200)
      .expect(({ body: { data } }) => expect(data.version).toBe(2));
    await privateApi('patch', pathTo + '/feedback/' + recorded.id, slot, {
      ...interviewFeedback,
      version: 1,
    }).expect(409);
    await organizations.Membership.updateOne(
      { organizationId: org.id, userId: slot.id },
      { $set: { status: 'REMOVED' } },
    );
    await privateApi('get', pathTo + '/feedback', slot).expect(404);
    expect(await interviews.InterviewFeedback.countDocuments({ interviewId: created.id })).toBe(1);
  });

  it('rolls back the reservation and history when the atomic audit write fails', async () => {
    const { owner, org, path, body } = await interviewFixture();
    const original = organizations.AuditEvent.insertMany;
    const { vi } = await import('vitest');
    const audit = vi
      .spyOn(organizations.AuditEvent, 'insertMany')
      .mockRejectedValueOnce(new Error('Synthetic rollback'));
    try {
      await privateApi('post', path, owner, body).expect(500);
      expect(await interviews.Interview.countDocuments({ organizationId: org.id })).toBe(0);
      expect(await interviews.InterviewEvent.countDocuments({ organizationId: org.id })).toBe(0);
    } finally {
      audit.mockRestore();
    }
    expect(organizations.AuditEvent.insertMany).toBe(original);
    await privateApi('post', path, owner, body).expect(201);
  });
});

async function metricsApplication(
  owner: Actor,
  org: Workspace,
  jobId: string,
  label: string,
  date: string,
  status: 'SUBMITTED' | 'SCREENING' | 'REJECTED' | 'HIRED' = 'SUBMITTED',
  source: 'MANUAL' | 'PUBLIC' = 'MANUAL',
) {
  const id = await applicationFor(owner, org, jobId, label + '@example.invalid');
  await recruitment.Application.collection.updateOne(
    { _id: new mongoose.Types.ObjectId(id) },
    { $set: { submittedAt: new Date(date), status, source } },
  );
  return id;
}
async function metricsStage(
  org: Workspace,
  owner: Actor,
  applicationId: string,
  version: number,
  from: RecruitmentStage,
  to: RecruitmentStage,
  at: string,
) {
  await recruitment.StageEvent.create({
    organizationId: org.id,
    applicationId,
    actorId: owner.id,
    applicationVersion: version,
    from,
    to,
    createdAt: new Date(at),
    reason: 'private historical reason',
  });
}
const dstReport = { from: '2026-03-08', to: '2026-03-09', timeZone: 'America/New_York' };

describe('Phase 10 recruitment analytics', () => {
  it('uses exact civil boundaries, cohort transitions and the first hire independently of submission date', async () => {
    const owner = await actor('Synthetic Analytics Owner'),
      org = await organization(owner);
    const job = await published(owner, org);
    const before = await metricsApplication(
      owner,
      org,
      job.id,
      'old-submission',
      '2026-03-06T04:00:00Z',
      'HIRED',
    );
    const included = await metricsApplication(
      owner,
      org,
      job.id,
      'on-boundary',
      '2026-03-08T05:00:00Z',
      'HIRED',
      'PUBLIC',
    );
    const legacy = await metricsApplication(
      owner,
      org,
      job.id,
      'legacy-without-history',
      '2026-03-09T15:00:00Z',
      'HIRED',
    );
    const rejected = await metricsApplication(
      owner,
      org,
      job.id,
      'rejected-cohort',
      '2026-03-09T18:00:00Z',
      'REJECTED',
    );
    const duplicate = await metricsApplication(
      owner,
      org,
      job.id,
      'duplicate-hire',
      '2026-03-05T10:00:00Z',
      'HIRED',
    );
    await metricsApplication(owner, org, job.id, 'exclude-before', '2026-03-08T04:59:59.999Z');
    await metricsApplication(owner, org, job.id, 'exclude-end', '2026-03-10T04:00:00Z');
    await metricsStage(org, owner, before, 2, 'OFFER', 'HIRED', '2026-03-08T04:00:00-04:00');
    await metricsStage(org, owner, included, 2, 'SUBMITTED', 'SCREENING', '2026-03-08T06:00:00Z');
    await metricsStage(org, owner, included, 3, 'SCREENING', 'SHORTLISTED', '2026-03-08T09:00:00Z');
    await metricsStage(org, owner, included, 4, 'SHORTLISTED', 'SCREENING', '2026-03-08T10:00:00Z');
    await metricsStage(org, owner, included, 5, 'SCREENING', 'SHORTLISTED', '2026-03-08T11:00:00Z');
    await metricsStage(org, owner, included, 6, 'SHORTLISTED', 'INTERVIEW', '2026-03-08T13:00:00Z');
    await metricsStage(org, owner, included, 7, 'INTERVIEW', 'OFFER', '2026-03-08T20:00:00Z');
    await metricsStage(org, owner, included, 8, 'OFFER', 'HIRED', '2026-03-09T05:00:00Z');
    await metricsStage(org, owner, rejected, 2, 'SUBMITTED', 'REJECTED', '2026-03-09T19:00:00Z');
    await metricsStage(org, owner, duplicate, 2, 'OFFER', 'HIRED', '2026-03-07T12:00:00Z');
    await metricsStage(org, owner, duplicate, 3, 'OFFER', 'HIRED', '2026-03-09T12:00:00Z');
    const result = (
      await privateApi('get', prefix + '/' + org.id + '/analytics', owner)
        .query(dstReport)
        .expect(200)
    ).body.data;
    expect(result).toMatchObject({
      startAt: '2026-03-08T05:00:00.000Z',
      endAt: '2026-03-10T04:00:00.000Z',
      kpis: {
        activeJobs: 1,
        applications: 3,
        hires: 2,
        timedHires: 2,
        averageDaysToHire: (52 / 24 + 1) / 2,
      },
      source: { PUBLIC: 1, MANUAL: 2 },
      currentStages: { HIRED: 2, REJECTED: 1, SCREENING: 0 },
      reachedStages: { SUBMITTED: 3, SCREENING: 1, SHORTLISTED: 1, HIRED: 1, REJECTED: 1 },
      hiredWithoutHistoryInWindow: 1,
      trend: [
        { date: '2026-03-08', applications: 1, hires: 1 },
        { date: '2026-03-09', applications: 2, hires: 1 },
      ],
    });
    expect(result.conversion[0]).toMatchObject({ eligible: 3, advanced: 1, rate: 1 / 3 });
    expect(result.conversion[1]).toMatchObject({ eligible: 1, advanced: 1, rate: 1 });
    expect(result.jobs[0]).toMatchObject({ id: job.id, applications: 3, hires: 2 });
    expect(JSON.stringify(result)).not.toMatch(
      new RegExp(legacy + '|private historical reason|example\\.invalid'),
    );
  });

  it('filters interview schedule, upcoming activity and job metrics and returns null for undefined denominators', async () => {
    const owner = await actor('Synthetic Filter Owner'),
      org = await organization(owner);
    const first = await published(owner, org),
      second = await draft(owner, org, { title: 'Other job' });
    const applicant = await metricsApplication(
      owner,
      org,
      first.id,
      'interview-metric',
      '2026-03-08T17:00:00Z',
    );
    const other = await metricsApplication(
      owner,
      org,
      second.id,
      'outside-job',
      '2026-03-08T17:00:00Z',
    );
    const record = (id: string, job: string, round: number, startAt: Date, status: string) => ({
      organizationId: org.id,
      applicationId: id,
      jobId: job,
      round,
      type: 'VIDEO',
      status,
      startAt,
      endAt: new Date(startAt.valueOf() + 3600_000),
      timeZone: 'UTC',
      interviewerIds: [owner.id],
      meetingLink: 'https://private.example.invalid',
    });
    await interviews.Interview.insertMany([
      record(applicant, first.id, 1, new Date('2026-03-08T15:00:00Z'), 'COMPLETED'),
      record(applicant, first.id, 2, new Date('2026-03-08T16:00:00Z'), 'CANCELLED'),
      record(applicant, first.id, 3, new Date(Date.now() + 86_400_000), 'SCHEDULED'),
      record(other, second.id, 1, new Date('2026-03-09T16:00:00Z'), 'NO_SHOW'),
      record(other, second.id, 2, new Date(Date.now() + 86_400_000), 'SCHEDULED'),
    ]);
    const path = prefix + '/' + org.id + '/analytics';
    const result = (
      await privateApi('get', path, owner)
        .query({ ...dstReport, jobId: first.id })
        .expect(200)
    ).body.data;
    expect(result.kpis).toEqual({
      activeJobs: 1,
      applications: 1,
      interviews: 1,
      hires: 0,
      timedHires: 0,
      averageDaysToHire: null,
    });
    expect(result.conversion[0]).toMatchObject({ eligible: 1, rate: 0 });
    expect(result.conversion[1]).toMatchObject({ eligible: 0, rate: null });
    expect(result.jobs.map((row: { id: string }) => row.id)).toEqual([first.id]);
    expect(result.upcoming).toHaveLength(1);
    expect(result.upcoming[0]).toMatchObject({ jobId: first.id, type: 'VIDEO' });
    expect(JSON.stringify(result)).not.toMatch(
      /meetingLink|interviewerIds|candidateName|private\.example/,
    );
    const empty = (
      await privateApi('get', path, owner)
        .query({ from: '2026-01-01', to: '2026-01-01', timeZone: 'UTC' })
        .expect(200)
    ).body.data;
    expect(empty.trend).toEqual([{ date: '2026-01-01', applications: 0, hires: 0 }]);
    expect(empty.conversion[0].rate).toBeNull();
  });

  it('prevents cross-tenant and restricted-role reports and validates dates, jobs and time zones', async () => {
    const owner = await actor('Synthetic Analytics Authorized'),
      org = await organization(owner);
    const outsider = await actor('Synthetic Analytics Outsider'),
      external = await organization(outsider);
    const viewer = await actor('Synthetic Analytics Viewer'),
      manager = await actor('Synthetic Analytics Manager');
    await add(owner, org, viewer, 'VIEWER');
    await add(owner, org, manager, 'HIRING_MANAGER');
    const foreignJob = await published(outsider, external);
    const path = prefix + '/' + org.id + '/analytics';
    await privateApi('get', path, viewer).query(dstReport).expect(403);
    await privateApi('get', path, manager).query(dstReport).expect(403);
    await privateApi('get', path, outsider).query(dstReport).expect(404);
    await privateApi('get', path, owner)
      .query({ ...dstReport, jobId: foreignJob.id })
      .expect(404);
    await privateApi('get', path, owner)
      .query({ ...dstReport, timeZone: 'Invalid/Zone' })
      .expect(400);
    await privateApi('get', path, owner)
      .query({ ...dstReport, to: '2026-08-01' })
      .expect(400);
    await privateApi('get', path, owner)
      .query({ ...dstReport, from: '2026-03-10' })
      .expect(400);
  });
});
