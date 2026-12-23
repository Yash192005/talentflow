import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { parseEnvironment } from '../src/config/env.js';
import { runtimeConfig } from '../src/config/runtime.js';
import { createLogger } from '../src/lib/logger.js';
import { authModels } from '../src/modules/auth/models.js';
import { accountOwnership } from '../src/modules/auth/ownership.js';
import { privateResumeStorage } from '../src/modules/candidates/private-storage.js';
import { sharedAbuse } from '../src/modules/operations/abuse.js';
import {
  checkProductionIndexes,
  initializeProductionIndexes,
} from '../src/modules/operations/schema.js';
import { organizationModels } from '../src/modules/organizations/models.js';
import type { Mailer } from '../src/modules/auth/mail.js';

const origin = 'https://example.invalid';
const proxy = { NODE_ENV: 'production', WEB_ORIGIN: origin, PRODUCTION_TLS_PROXY_IP: '127.0.0.1' };
const abuseSecret = randomBytes(32).toString('hex');

it('fails closed on incomplete production services, weak Mongo TLS and unsafe AI activation', async () => {
  await using dir = await mkdtempDisposable();
  const mongo = join(dir.path, 'mongo');
  const abuse = join(dir.path, 'abuse');
  await writeFile(mongo, 'mongodb+srv://synthetic:example@cluster.example.invalid/talentflow');
  await writeFile(abuse, abuseSecret);
  const env = { ...proxy, MONGODB_URI_FILE: mongo, ABUSE_SECRET_FILE: abuse };
  expect(runtimeConfig(env).hardening).toMatchObject({
    enrollment: false,
    email: null,
    storage: null,
  });
  expect(() => runtimeConfig({ ...env, PRODUCTION_EMAIL: 'resend' })).toThrow('mail provider');
  expect(() => runtimeConfig({ ...env, PRODUCTION_ENROLLMENT: 'on' })).toThrow('mail provider');
  expect(() => runtimeConfig({ ...env, PRODUCTION_RESUMES: 's3' })).toThrow('private storage');
  expect(() => runtimeConfig({ ...env, AI_RESUME_MODE: 'gemini' })).toThrow('AI processing');
  expect(() => runtimeConfig({ ...env, NODE_TLS_REJECT_UNAUTHORIZED: '0' })).toThrow(
    'certificate verification',
  );
  expect(() => runtimeConfig({ ...env, WEB_ORIGIN: 'http://example.invalid' })).toThrow();
  await writeFile(
    mongo,
    'mongodb+srv://synthetic:example@cluster.example.invalid/talentflow?tlsAllowInvalidHostnames=true',
  );
  expect(() => runtimeConfig(env)).toThrow('verified TLS');
});

async function mkdtempDisposable() {
  const path = await mkdtemp(join(tmpdir(), 'talentflow-production-'));
  return {
    path,
    async [Symbol.asyncDispose]() {
      const { unlink, rmdir } = await import('node:fs/promises');
      for (const name of ['mongo', 'abuse']) await unlink(join(path, name)).catch(() => undefined);
      await rmdir(path);
    },
  };
}

it('uses verified enrollment and single-use password recovery, with schema and shared limits on a replica set', async () => {
  const replica = await MongoMemoryReplSet.create({
    binary: { version: '8.3.16' },
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const connection = mongoose.createConnection(replica.getUri('production_isolated'), {
    autoIndex: false,
    autoCreate: false,
  });
  try {
    await connection.asPromise();
    await expect(checkProductionIndexes(connection)).rejects.toThrow();
    await initializeProductionIndexes(connection, abuseSecret);
    await checkProductionIndexes(connection);
    const models = authModels(connection);
    const deliveries: Array<{ to: string; link: string }> = [];
    const mail: Mailer = async (delivery) => {
      deliveries.push(delivery);
    };
    const ownership = accountOwnership(connection, models, {
      origin,
      enrollment: true,
      deliveryFailed: () => undefined,
      mail,
    });
    const config = parseEnvironment({ ...proxy, MONGODB_URI: replica.getUri() });
    const abuse = sharedAbuse(connection, abuseSecret);
    const otherProcess = sharedAbuse(connection, abuseSecret);
    const common = {
      config,
      logger: createLogger('silent'),
      database: { isReady: async () => true },
    };
    let scannerReady = false;
    const api = request(
      createApp({
        ...common,
        organizations: organizationModels(connection),
        auth: { models, config, available: () => true, ownership, abuse, mail },
        privateResumesReady: async () => scannerReady,
      }),
    );
    await api.get('/api/v1/health').expect(200);
    await api.get('/api/v1/ready').expect(503);
    scannerReady = true;
    await api.get('/api/v1/ready').expect(200);
    const headers = {
      Host: 'example.invalid',
      Origin: origin,
      'X-Forwarded-Proto': 'https',
      'X-TalentFlow-CSRF': '1',
    };
    const post = (url: string, body: object) =>
      api
        .post('/api/v1/auth/' + url)
        .set(headers)
        .send(body);
    const email = 'verified-fixture@example.invalid';
    const password = randomUUID();
    const replacement = randomUUID();
    await post('register', { email, password, fullName: 'Synthetic Talent' }).expect(403);
    const unverified = 'unverified-fixture@example.invalid';
    await api
      .post('/api/v1/auth/email/request')
      .set({ ...headers, 'X-Forwarded-Proto': 'http' })
      .send({ email, purpose: 'enroll' })
      .expect(403);
    await post('email/request', { email, purpose: 'enroll' }).expect(202);
    expect(await models.User.exists({ email })).toBeNull();
    const delivered = new URL(deliveries[0]!.link);
    expect(delivered.search).toBe('');
    expect(deliveries[0]?.to).toBe(email);
    const token = new URLSearchParams(delivered.hash.slice(1)).get('token');
    const credentials = { token, purpose: 'enroll', fullName: 'Synthetic Talent', password };
    const enrollment = await Promise.all([
      post('email/complete', credentials),
      post('email/complete', credentials),
    ]);
    expect(enrollment.map((res) => res.status).sort()).toEqual([200, 400]);
    expect(await models.User.countDocuments({ email })).toBe(1);
    const record = await models.User.findOne({ email }).select('+passwordHash').lean();
    expect(record?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(record?.passwordHash).toMatch(/^\$argon2id\$/);
    await models.User.create({
      email: unverified,
      fullName: 'Unverified Fixture',
      passwordHash: record!.passwordHash,
    });
    await post('login', { email: unverified, password }).expect(401);
    const loggedIn = await post('login', { email, password }).expect(200);
    const cookie = String(loggedIn.headers['set-cookie']?.[0]);
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('HttpOnly');
    const profile = () =>
      api.get('/api/v1/auth/me').set(headers).set('Cookie', cookie.split(';')[0]!);
    await profile().expect(200);
    const unknown = await post('email/request', {
      email: 'unknown@example.invalid',
      purpose: 'recover',
    }).expect(202);
    const known = await post('email/request', { email, purpose: 'recover' }).expect(202);
    expect(known.body.data).toEqual(unknown.body.data);
    const reset = new URLSearchParams(new URL(deliveries[1]!.link).hash.slice(1)).get('token');
    await post('email/complete', {
      token: reset,
      purpose: 'recover',
      password: replacement,
    }).expect(200);
    await post('email/complete', { token: reset, purpose: 'recover', password }).expect(400);
    await profile().expect(401);
    await post('login', { email, password }).expect(401);
    const restored = await post('login', { email, password: replacement }).expect(200);
    function withSession(reply: typeof restored) {
      return {
        ...headers,
        Cookie: String(reply.headers['set-cookie']?.[0]).split(';')[0]!,
        'X-TalentFlow-Session': reply.body.data.sessionId as string,
      };
    }
    const orgs = '/api/v1/organizations';
    const workspace = await api
      .post(orgs)
      .set(withSession(restored))
      .send({ name: 'Synthetic verification' })
      .expect(201);
    const invitePath = orgs + '/' + workspace.body.data.id + '/invitations';
    const invite = await api
      .post(invitePath)
      .set(withSession(restored))
      .send({ email: unverified, role: 'VIEWER' })
      .expect(201);
    expect(invite.body.data.delivered).toBe(true);
    expect(invite.body.data).not.toHaveProperty('token');
    expect(invite.body.data).not.toHaveProperty('link');
    expect(deliveries[2]?.to).toBe(unverified);
    const invitation = new URL(deliveries[2]!.link);
    expect(invitation.search).toBe('');
    const inviteToken = new URLSearchParams(invitation.hash.slice(1)).get('token');
    expect(inviteToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    await models.User.updateOne({ email: unverified }, { $set: { emailVerifiedAt: new Date() } });
    const recipient = await post('login', { email: unverified, password }).expect(200);
    await api
      .post(invitePath + '/accept')
      .set(withSession(recipient))
      .send({ token: inviteToken })
      .expect(200);
    const outcomes = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) =>
        (index % 2 ? abuse : otherProcess).check('synthetic-shared-limit', email, 3),
      ),
    );
    expect(outcomes.filter(({ status }) => status === 'fulfilled')).toHaveLength(3);
  } finally {
    await connection.close();
    await replica.stop();
  }
}, 120_000);

it('quarantines before scanning and only promotes a confirmed clean resume', async () => {
  type Command = { input: { Key: string; ServerSideEncryption?: string } };
  const steps: string[] = [];
  const send = vi.fn(async (command: Command) => {
    steps.push(command.constructor.name + ':' + command.input.Key.split('/')[1]);
    if (command.constructor.name === 'PutObjectCommand')
      expect(command.input.ServerSideEncryption).toBe('aws:kms');
  });
  const scan = vi.fn(async (): Promise<'clean' | 'infected'> => {
    steps.push('scan');
    return 'clean';
  });
  const storage = privateResumeStorage(
    { bucket: 'synthetic-bucket', region: 'us-east-1', kmsKey: 'fixture', scanner: '/unused' },
    { send } as never,
    { scan, ready: async () => true },
  );
  const bytes = Buffer.from('%PDF- synthetic fixture');
  await expect(storage.put(bytes)).resolves.toMatch(/^[a-f0-9-]+$/);
  expect(steps).toEqual([
    'PutObjectCommand:quarantine',
    'scan',
    'PutObjectCommand:private',
    'DeleteObjectCommand:quarantine',
  ]);
  steps.length = 0;
  scan.mockResolvedValueOnce('infected');
  await expect(storage.put(bytes)).rejects.toMatchObject({ statusCode: 422 });
  expect(steps).not.toContain('PutObjectCommand:private');
  expect(steps).toContain('DeleteObjectCommand:quarantine');
  scan.mockRejectedValueOnce(new Error('scanner unavailable'));
  await expect(storage.put(bytes)).rejects.toMatchObject({ statusCode: 503 });
});
