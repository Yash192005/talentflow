import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/lib/logger.js';
import { authModels } from '../src/modules/auth/models.js';
import { organizationModels } from '../src/modules/organizations/models.js';
import { jobModels } from '../src/modules/jobs/models.js';
import { candidateModels } from '../src/modules/candidates/models.js';
import {
  pairedResumeStorage,
  resumeCollectionOwner,
} from '../src/modules/candidates/storage-ownership.js';
import { portfolioConfig, portfolioEmail } from '../src/modules/portfolio/config.js';
import { portfolioAbuse, seedPortfolio } from '../src/modules/portfolio/seed.js';
import { analysisModels } from '../src/modules/resume-analysis/models.js';
import { analysisQueue } from '../src/modules/resume-analysis/queue.js';
import { analysisProcessor } from '../src/modules/resume-analysis/processor.js';
import { localAnalysisProvider } from '../src/modules/resume-analysis/provider.js';

it('serves only authenticated synthetic reads under production cookies and processes only the seeded PDF', async () => {
  const home = await mkdtemp(join(tmpdir(), 'talentflow-portfolio-test-'));
  const replica = await MongoMemoryReplSet.create({
    binary: { version: '8.3.16' },
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = new URL(replica.getUri('talentflow_portfolio_demo'));
  uri.searchParams.set('directConnection', 'true');
  const connection = mongoose.createConnection(uri.href);
  try {
    await connection.asPromise();
    const password = randomBytes(32).toString('hex');
    const file = join(home, 'reviewer');
    const root = join(home, 'resumes');
    await writeFile(file, password);
    const origin = 'https://portfolio.example.invalid';
    const env = {
      NODE_ENV: 'production',
      TALENTFLOW_PORTFOLIO: 'on',
      MONGODB_URI: uri.href,
      PORTFOLIO_PASSWORD_FILE: file,
      PORTFOLIO_RESUME_ROOT: root,
      WEB_ORIGIN: origin,
      PRODUCTION_TLS_PROXY_IP: '127.0.0.1',
    };
    expect(() => portfolioConfig({ ...env, NODE_ENV: 'development' })).toThrow();
    expect(() =>
      portfolioConfig({ ...env, MONGODB_URI: uri.href.replace('127.0.0.1', 'example.invalid') }),
    ).toThrow();
    expect(() =>
      portfolioConfig({ ...env, MONGODB_URI: uri.href.replace('portfolio_demo', 'private') }),
    ).toThrow();
    expect(() => portfolioConfig({ ...env, AI_RESUME_MODE: 'gemini' })).toThrow();
    const { config } = portfolioConfig(env)!;
    const models = authModels(connection);
    const candidates = candidateModels(connection);
    const analysis = analysisModels(connection);
    const storage = pairedResumeStorage(root, () =>
      resumeCollectionOwner(connection, candidates.Resume.collection.name),
    );
    await seedPortfolio(connection, storage, password);
    await seedPortfolio(connection, storage, password);
    const queue = analysisQueue(analysis);
    const claim = await queue.claim();
    expect(claim).toBeTruthy();
    await analysisProcessor({ candidates, storage, provider: localAnalysisProvider, queue })(
      claim!,
      new AbortController().signal,
    );
    expect(await queue.claim()).toBeNull();
    const api = request(
      createApp({
        config,
        portfolio: true,
        logger: createLogger('silent'),
        database: { isReady: async () => true },
        auth: {
          models,
          config,
          available: () => true,
          abuse: portfolioAbuse(connection, password),
        },
        organizations: organizationModels(connection),
        jobs: jobModels(connection),
        candidates: { models: candidates, storage, maxBytes: 5242880 },
        analysis,
      }),
    );
    const headers = {
      Host: 'portfolio.example.invalid',
      Origin: origin,
      'X-Forwarded-Proto': 'https',
      'X-TalentFlow-CSRF': '1',
    };
    const orgs = '/api/v1/organizations';
    await api.get('/api/v1/health').expect(200);
    await api.get('/api/v1/ready').expect(200);
    await api.get(orgs).set(headers).expect(401);
    const loginPath = '/api/v1/auth/login';
    await api
      .post(loginPath)
      .set({ ...headers, 'X-Forwarded-Proto': 'http' })
      .send({ email: portfolioEmail, password })
      .expect(403);
    const login = await api
      .post(loginPath)
      .set(headers)
      .send({ email: portfolioEmail, password })
      .expect(200);
    const cookie = String(login.headers['set-cookie']?.[0]);
    expect(cookie).toMatch(/__Host-tf_session=.+;.*HttpOnly;.*Secure/);
    const session = {
      ...headers,
      Cookie: cookie.split(';')[0]!,
      'X-TalentFlow-Session': login.body.data.sessionId as string,
    };
    const tenant = await api.get(orgs).set(session).expect(200);
    const scope = orgs + '/' + tenant.body.data.items[0].id;
    const rows = await api
      .get(scope + '/jobs')
      .set(session)
      .expect(200);
    expect(rows.body.data.items).toHaveLength(3);
    const job = rows.body.data.items.find(
      (item: { title: string }) => item.title === 'Platform Engineer',
    );
    await api
      .get(scope + '/jobs/' + job.id + '/pipeline')
      .set(session)
      .expect(200);
    await api
      .get(scope + '/candidates')
      .set(session)
      .expect(200);
    const app = scope + '/applications/' + claim!.applicationId;
    const evidence = await api
      .get(app + '/resume-analysis')
      .set(session)
      .expect(200);
    expect(evidence.body.data.job).toMatchObject({
      status: 'SUCCEEDED',
      result: { skills: [{ page: 1, text: 'TypeScript and MongoDB' }] },
    });
    await api
      .get(app + '/resume')
      .set(headers)
      .expect(401);
    await api
      .get(app + '/resume')
      .set(session)
      .expect(200)
      .expect('Content-Type', 'application/pdf');
    await api
      .get(app + '/interviews')
      .set(session)
      .expect(200);
    const day = (offset: number) =>
      new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    await api
      .get(scope + '/analytics')
      .query({ from: day(-30), to: day(0), timeZone: 'UTC' })
      .set(session)
      .expect(200);
    const writes = [
      scope + '/candidates',
      scope + '/applications',
      app + '/resume',
      app + '/resume-analysis',
      app + '/resume-analysis/retry',
      '/api/v1/auth/register',
      '/api/v1/public/careers/synthetic/jobs/synthetic/applications',
    ];
    for (const path of writes) {
      const answer = await api.post(path).set(session).send({}).expect(403);
      expect(answer.body.error.code).toBe('PORTFOLIO_READ_ONLY');
    }
    await api.patch(app).set(session).send({}).expect(403);
    await api
      .delete(app + '/resume')
      .set(session)
      .expect(403);
    await api.post('/api/v1/auth/logout').set(session).expect(200);
    await api
      .get(scope + '/candidates')
      .set(session)
      .expect(401);
    expect(await candidates.Candidate.countDocuments()).toBe(6);
    expect(await candidates.Resume.countDocuments()).toBe(1);
  } finally {
    await connection.close();
    await replica.stop();
    await rm(home, { recursive: true, force: true });
  }
}, 120_000);
