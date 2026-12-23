import { randomUUID, createHash } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import argon2 from 'argon2';
import { createApp } from '../src/app.js';
import { parseEnvironment } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import { createAuthService } from '../src/modules/auth/service.js';
import { withPasswordWork } from '../src/modules/auth/password-work.js';
import { authModels, type AuthModels } from '../src/modules/auth/models.js';

let mongo: MongoMemoryServer;
let connection: mongoose.Connection;
let models: AuthModels;
let app: ReturnType<typeof createApp>;
const origin = 'https://localhost:5173';
const headers = { Origin: origin, 'X-TalentFlow-CSRF': '1' };
const base = '/api/v1/auth';
const proxyHeaders = { Host: 'localhost:5173', 'X-Forwarded-Proto': 'https' };
const contexts = new Map<string, string>();
const context = (cookie: string) => ({ 'X-TalentFlow-Session': contexts.get(cookie) ?? '' });
const password = randomUUID();
const person = { email: 'case@example.invalid', fullName: 'Sam Lee', password };
const credentials = { email: person.email, password };

function fixture(available = true, production = false) {
  const config = parseEnvironment({
    NODE_ENV: production ? 'production' : 'test',
    MONGODB_URI: mongo.getUri(),
    WEB_ORIGIN: origin,
    ...(production ? { PRODUCTION_TLS_PROXY_IP: '127.0.0.1' } : {}),
  });
  return createApp({
    config,
    database: { isReady: async () => available },
    auth: { models, config, available: () => available },
    logger: createLogger('silent'),
  });
}
beforeAll(async () => {
  mongo = await MongoMemoryServer.create({ binary: { version: '8.3.16' } });
  connection = await mongoose.createConnection(mongo.getUri()).asPromise();
  models = authModels(connection);
  await models.ensureIndexes();
}, 600000);
afterAll(async () => {
  await connection?.close();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all([models.User.deleteMany({}), models.Session.deleteMany({})]);
  app = fixture();
  contexts.clear();
});
function post(path: string, body: object, cookie = '') {
  return request(app)
    .post(base + path)
    .set(headers)
    .set(context(cookie))
    .set('Cookie', cookie)
    .send(body);
}
async function signIn(email = person.email) {
  const r = await post('/login', { email, password }).expect(200);
  const cookie = String(r.headers['set-cookie']?.[0]).split(';')[0]!;
  const id = String(r.body.data.sessionId);
  contexts.set(cookie, id);
  return { cookie, id, data: r.body.data };
}
async function account(email = person.email) {
  await post('/register', { ...person, email }).expect(202);
  return signIn(email);
}
function get(path: string, cookie: string) {
  return request(app)
    .get(base + path)
    .set(context(cookie))
    .set('Cookie', cookie);
}
function revoke(id: string, cookie: string) {
  return request(app)
    .delete(base + '/sessions/' + id)
    .set(headers)
    .set(context(cookie))
    .set('Cookie', cookie);
}

describe('database-backed authentication', () => {
  it('serializes duplicate registrations at the unique index with indistinguishable replies', async () => {
    const responses = await Promise.all([
      post('/register', person),
      post('/register', { ...person, email: ' CASE@EXAMPLE.INVALID ' }),
    ]);
    expect(responses.map((r) => r.status)).toEqual([202, 202]);
    expect(responses[0].body.data).toEqual(responses[1].body.data);
    await post('/register', person).expect(202);
    expect(await models.User.countDocuments()).toBe(1);
    const user = await models.User.findOne().select('+passwordHash').orFail();
    expect(user.email).toBe(person.email);
    expect(user.passwordHash.startsWith('$argon2id$v=19$m=19456,t=2,p=1$')).toBe(true);
    expect(await argon2.verify(user.passwordHash, password)).toBe(true);
  });
  it.each([
    { password: 'short' },
    { password: 'a'.repeat(129) },
    { role: 'admin' },
    { status: 'disabled' },
    { email: { $ne: null } },
    { fullName: ' ' },
  ])('rejects unsafe signup fields %#', async (fields) => {
    await post('/register', { ...person, ...fields }).expect(400);
    expect(await models.User.countDocuments()).toBe(0);
  });
  it('does not truncate long Unicode passwords', async () => {
    const long = '🌿'.repeat(128);
    await post('/register', { ...person, password: long }).expect(202);
    await post('/login', { ...credentials, password: long.slice(0, -2) }).expect(401);
    await post('/login', { ...credentials, password: long }).expect(200);
  });
  it('uses a generic invalid credentials response for unknown, wrong and disabled accounts', async () => {
    const missing = await post('/login', credentials).expect(401);
    const session = await account();
    const wrong = await post('/login', { ...credentials, password: randomUUID() }).expect(401);
    await models.User.updateOne({ email: person.email }, { status: 'disabled' });
    const disabled = await post('/login', credentials).expect(401);
    expect(wrong.body.error).toEqual(missing.body.error);
    expect(disabled.body.error).toEqual(missing.body.error);
    await get('/me', session.cookie).expect(401);
  });
  it('issues a host-only HttpOnly production cookie and stores only its hash', async () => {
    await post('/register', person).expect(202);
    await models.User.updateOne({ email: person.email }, { $set: { emailVerifiedAt: new Date() } });
    app = fixture(true, true);
    const reply = await post('/login', credentials).set(proxyHeaders).expect(200);
    const raw = String(reply.headers['set-cookie']?.[0]);
    expect(/^__Host-tf_session=[\w-]{43};/.test(raw)).toBe(true);
    for (const attr of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Expires='])
      expect(raw.includes(attr)).toBe(true);
    expect(raw.includes('Domain=')).toBe(false);
    const hash = createHash('sha256').update(raw.split(';')[0]!.split('=')[1]!).digest('hex');
    const row = await models.Session.findOne().select('+tokenHash').orFail();
    expect(row.tokenHash === hash).toBe(true);
    expect(Object.keys(reply.body.data.user).sort()).toEqual(['email', 'fullName', 'id']);
    expect(reply.headers['cache-control']).toBe('no-store');
    const indexes = await models.Session.collection.indexes();
    expect(indexes.some((i) => i.key.expiresAt === 1 && i.expireAfterSeconds === 0)).toBe(true);
  });
  it('replaces the presented cookie on login and prevents replay after logout', async () => {
    const first = await account();
    const r = await post('/login', credentials, first.cookie).expect(200);
    const next = String(r.headers['set-cookie']?.[0]).split(';')[0]!;
    contexts.set(next, String(r.body.data.sessionId));
    expect(next.startsWith('tf_session=') && next !== first.cookie).toBe(true);
    await get('/me', first.cookie).expect(401);
    await get('/me', next).expect(200);
    const logout = await post('/logout', {}, next).expect(200);
    expect(String(logout.headers['set-cookie']).includes('1970')).toBe(true);
    await get('/me', next).expect(401);
  });
  it('requires authentication on every account and session action', async () => {
    await get('/me', '').expect(401);
    await get('/sessions', '').expect(401);
    await revoke('a'.repeat(24), '').expect(401);
    await post('/logout', {}).expect(401);
    await post('/change-password', {}).expect(401);
    await request(app)
      .patch(base + '/me')
      .set(headers)
      .send({ fullName: 'New' })
      .expect(401);
  });
  it.each(['expiresAt', 'lastActivityAt', 'revokedAt'])(
    'enforces %s independently of TTL cleanup',
    async (key) => {
      const { cookie, id } = await account();
      await models.Session.updateOne(
        { _id: id },
        { $set: { [key]: new Date(Date.now() - 3600000) } },
      );
      await get('/me', cookie).expect(401);
    },
  );
  it('coalesces activity updates and refreshes older sessions', async () => {
    const { cookie, id } = await account();
    const at = async () => (await models.Session.findById(id).orFail()).lastActivityAt.getTime();
    const first = await at();
    await get('/me', cookie).expect(200);
    expect(await at()).toBe(first);
    await models.Session.updateOne({ _id: id }, { lastActivityAt: new Date(first - 120000) });
    await get('/me', cookie).expect(200);
    expect(await at()).toBeGreaterThanOrEqual(first);
  });
  it('limits profile edits to full name', async () => {
    const { cookie } = await account();
    const patch = () =>
      request(app)
        .patch(base + '/me')
        .set(headers)
        .set(context(cookie))
        .set('Cookie', cookie);
    await patch().send({ fullName: 'Eva', role: 'admin' }).expect(400);
    await patch().send({ fullName: ' Eva ' }).expect(200);
    const r = await get('/me', cookie).expect(200);
    expect(r.body.data.user.fullName).toBe('Eva');
    expect(Object.keys(r.body.data.user).sort()).toEqual(['email', 'fullName', 'id']);
  });
  it('scopes session listing and revocation to the authenticated owner', async () => {
    const first = await account();
    const other = await signIn();
    const stranger = await account('stranger@example.invalid');
    const result = await get('/sessions', first.cookie).expect(200);
    const sessions = result.body.data.sessions as { id: string; current: boolean }[];
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((x) => x.current).map((x) => x.id)).toEqual([first.id]);
    expect(result.text).not.toMatch(/token|hash|credentialVersion/i);
    await revoke(stranger.id, first.cookie).expect(404);
    await get('/me', stranger.cookie).expect(200);
    await revoke(other.id, first.cookie).expect(200);
    await get('/me', other.cookie).expect(401);
    await revoke(first.id, first.cookie).expect(200);
    await get('/me', first.cookie).expect(401);
  });
  it('requires current credentials and invalidates all existing sessions on password change', async () => {
    const a = await account();
    const b = await signIn();
    const newPassword = randomUUID();
    await post('/change-password', { currentPassword: randomUUID(), newPassword }, a.cookie).expect(
      403,
    );
    await post('/change-password', { currentPassword: password, newPassword }, a.cookie).expect(
      200,
    );
    for (const { cookie } of [a, b]) await get('/me', cookie).expect(401);
    await post('/login', credentials).expect(401);
    await post('/login', { ...credentials, password: newPassword }).expect(200);
  });
  it('blocks login CSRF, missing origins, foreign origins and simple forms', async () => {
    const login = () => request(app).post(base + '/login');
    await login().set('Origin', origin).send(credentials).expect(403);
    await login().set('X-TalentFlow-CSRF', '1').send(credentials).expect(403);
    await login()
      .set(headers)
      .set('Origin', 'https://foreign.example')
      .send(credentials)
      .expect(403);
    await login().set(headers).type('form').send(credentials).expect(415);
    await login()
      .set(headers)
      .type('json')
      .send('{')
      .expect('Cache-Control', 'no-store')
      .expect(400);
    const { cookie } = await account();
    await request(app)
      .post(base + '/logout')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({})
      .expect(403);
    await get('/me', cookie).expect(200);
  });
  it('allows credentialed preflight only for exact origins', async () => {
    const preflight = () =>
      request(app)
        .options(base + '/me')
        .set('Access-Control-Request-Method', 'PATCH')
        .set(
          'Access-Control-Request-Headers',
          'Content-Type, X-TalentFlow-CSRF, X-TalentFlow-Session',
        );
    await preflight()
      .set('Origin', origin)
      .expect('Access-Control-Allow-Origin', origin)
      .expect('Access-Control-Allow-Credentials', 'true')
      .expect('Access-Control-Allow-Headers', 'Content-Type,X-TalentFlow-CSRF,X-TalentFlow-Session')
      .expect(204);
    await preflight().set('Origin', 'https://foreign.example').expect(403);
  });
  it.each([
    ['/login', 10],
    ['/register', 5],
  ] as const)('rate limits %s even with spoofed forwarding headers', async (path, count) => {
    for (let i = 0; i < count; i++)
      await post(path, {})
        .set('X-Forwarded-For', '192.0.2.' + i)
        .expect(400);
    const r = await post(path, {}).expect(429);
    expect(r.body.error.code).toBe('RATE_LIMITED');
  });
  it('allows a bodyless logout with CSRF checks and rejects malformed path encoding', async () => {
    const { cookie } = await account();
    await revoke('%ZZ', cookie).expect(400);
    await request(app)
      .post(base + '/logout')
      .set('Cookie', cookie)
      .expect(403);
    await request(app)
      .post(base + '/logout')
      .set(headers)
      .set(context(cookie))
      .set('Cookie', cookie)
      .expect(200);
    await get('/me', cookie).expect(401);
  });
  it('accepts only one concurrent password change for a given credential version', async () => {
    const { cookie } = await account();
    const attempts = await Promise.all(
      [randomUUID(), randomUUID()].map((newPassword) =>
        post('/change-password', { currentPassword: password, newPassword }, cookie),
      ),
    );
    expect(attempts.map((r) => r.status).sort()).toEqual([200, 401]);
    await get('/me', cookie).expect(401);
  });
  it('requires the approved TLS assertion and Host before issuing any production cookie', async () => {
    await post('/register', person).expect(202);
    await models.User.updateOne({ email: person.email }, { $set: { emailVerifiedAt: new Date() } });
    app = fixture(true, true);
    for (const proxy of [
      { Host: 'localhost:5173' },
      { ...proxyHeaders, 'X-Forwarded-Proto': 'https, http' },
      { ...proxyHeaders, Host: 'other.example' },
    ]) {
      const response = await post('/login', credentials).set(proxy).expect(403);
      expect(response.body.error.code).toBe('HTTPS_REQUIRED');
      expect(response.headers['set-cookie']).toBeUndefined();
    }
    const login = await post('/login', credentials).set(proxyHeaders).expect(200);
    const cookie = String(login.headers['set-cookie']?.[0]).split(';')[0]!;
    contexts.set(cookie, String(login.body.data.sessionId));
    const logout = await post('/logout', {}, cookie).set(proxyHeaders).expect(200);
    expect(String(logout.headers['set-cookie'])).toMatch(
      /__Host-tf_session=;.*HttpOnly; Secure; SameSite=Lax/,
    );
    await get('/me', cookie).set(proxyHeaders).expect(401);
  });

  it('blocks production registration even behind the approved TLS proxy', async () => {
    app = fixture(true, true);
    const response = await post('/register', person).set(proxyHeaders).expect(403);
    expect(response.body.error.code).toBe('REGISTRATION_DISABLED');
    expect(await models.User.countDocuments()).toBe(0);
  });

  it('requires the same session as the visible browser context for all sensitive account actions', async () => {
    const first = await account();
    const second = await account('other@example.invalid');
    const current = { Cookie: second.cookie };
    const stale = { ...headers, ...current, 'X-TalentFlow-Session': first.id };
    const profile = () =>
      request(app)
        .patch(base + '/me')
        .send({ fullName: 'Updated' });
    await profile()
      .set({ ...headers, ...current })
      .expect(409);
    for (const response of await Promise.all([
      profile().set(stale),
      request(app)
        .get(base + '/sessions')
        .set(stale),
      request(app)
        .post(base + '/change-password')
        .set(stale)
        .send({ currentPassword: password, newPassword: randomUUID() }),
      request(app)
        .delete(base + '/sessions/' + second.id)
        .set(stale),
      request(app)
        .post(base + '/logout')
        .set(stale),
    ])) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SESSION_CONTEXT_CHANGED');
      expect(response.headers['set-cookie']).toBeUndefined();
    }
    const unchanged = await get('/me', second.cookie).expect(200);
    expect(unchanged.body.data.user.fullName).toBe(person.fullName);
    await profile()
      .set({ ...headers, ...current, 'X-TalentFlow-Session': second.id })
      .expect(200);
  });

  it('checks validity again before a write using an already authenticated identity', async () => {
    const { cookie, id } = await account();
    const service = createAuthService(models, {
      SESSION_IDLE_MINUTES: 30,
      SESSION_ABSOLUTE_HOURS: 12,
    });
    const identity = await service.authenticate(cookie.slice(cookie.indexOf('=') + 1));
    await models.Session.updateOne({ _id: id }, { $set: { revokedAt: new Date() } });
    await expect(service.update(identity, 'Changed')).rejects.toMatchObject({
      code: 'AUTH_REQUIRED',
    });
    expect((await models.User.findById(identity.user.id).orFail()).fullName).toBe(person.fullName);
  });

  it('runs the same one-time dummy initialization for known and unknown login paths', async () => {
    await post('/register', person).expect(202);
    const hash = vi.spyOn(argon2, 'hash');
    try {
      const known = await post('/login', { ...credentials, password: randomUUID() }).expect(401);
      expect(hash).toHaveBeenCalledTimes(1);
      app = fixture();
      hash.mockClear();
      const unknown = await post('/login', {
        ...credentials,
        email: 'absent@example.invalid',
      }).expect(401);
      expect(hash).toHaveBeenCalledTimes(1);
      expect(known.body.error).toEqual(unknown.body.error);
    } finally {
      hash.mockRestore();
    }
  });

  it('bounds password work while keeping new attempts available after completion', async () => {
    let release: () => void = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const work = Array.from({ length: 4 }, () => withPasswordWork(() => pending));
    try {
      await expect(withPasswordWork(() => Promise.resolve())).rejects.toMatchObject({
        code: 'AUTH_BUSY',
        statusCode: 503,
      });
    } finally {
      release();
      await Promise.all(work);
    }
    await expect(withPasswordWork(() => Promise.resolve('available'))).resolves.toBe('available');
  });

  it('fails closed when persistence is unavailable', async () => {
    app = fixture(false);
    const r = await post('/login', credentials).expect(503);
    expect(r.body.error.code).toBe('DATABASE_UNAVAILABLE');
    expect(r.headers['set-cookie']).toBeUndefined();
  });
});
