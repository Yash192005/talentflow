import { randomUUID, createHash } from 'node:crypto';
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import mongoose from 'mongoose';
import argon2 from 'argon2';
import request from 'supertest';
import {
  organizationSchema,
  organizationInvitationCreatedSchema,
  organizationMemberSchema,
  organizationAuditEventSchema,
  paginated,
  type ManagedRole,
} from '@talentflow/shared';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/database/mongo.js';
import { parseEnvironment } from '../src/config/env.js';
import { createLogger } from '../src/lib/logger.js';
import { authModels, type AuthModels } from '../src/modules/auth/models.js';
import { runTenantTransaction } from '../src/modules/organizations/transaction.js';
import {
  organizationModels,
  type OrganizationModels,
} from '../src/modules/organizations/models.js';

let replica: MongoMemoryReplSet;
let connection: mongoose.Connection;
let auth: AuthModels;
let models: OrganizationModels;
let app: ReturnType<typeof createApp>;
let passwordHash: string;
let origin = 'http://localhost:5173';
const password = randomUUID();
const base = '/api/v1/organizations';
type Account = { id: string; email: string; cookie: string; sessionId: string };

function fixture(production = false) {
  origin = production ? 'https://workspace.example' : 'http://localhost:5173';
  const config = parseEnvironment({
    MONGODB_URI: replica.getUri(),
    WEB_ORIGIN: origin,
    NODE_ENV: production ? 'production' : 'test',
    ...(production ? { PRODUCTION_TLS_PROXY_IP: '127.0.0.1' } : {}),
  });
  return createApp({
    config,
    auth: { models: auth, config, available: () => true },
    organizations: models,
    database: { isReady: async () => true },
    logger: createLogger('silent'),
  });
}

beforeAll(async () => {
  replica = await MongoMemoryReplSet.create({
    binary: { version: '8.3.16' },
    replSet: { count: 1, storageEngine: 'wiredTiger' },
    instanceOpts: [{ args: ['--setParameter', 'enableTestCommands=1'] }],
  });
  connection = await mongoose
    .createConnection(replica.getUri('tenant_isolated_test'), {
      monitorCommands: true,
      socketTimeoutMS: 5000,
      maxAdaptiveRetries: 0,
    })
    .asPromise();
  auth = authModels(connection);
  models = organizationModels(connection);
  await auth.ensureIndexes();
  await models.ensureIndexes();
  passwordHash = await argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
}, 600000);
afterAll(async () => {
  await connection?.close();
  await replica?.stop();
});
beforeEach(async () => {
  await Promise.all(
    [
      auth.User,
      auth.Session,
      models.Organization,
      models.Membership,
      models.Invitation,
      models.AuditEvent,
    ].map((model) => model.collection.deleteMany({})),
  );
  app = fixture();
});

function transport() {
  return origin.startsWith('https:')
    ? { Host: new URL(origin).host, 'X-Forwarded-Proto': 'https' }
    : {};
}

async function login(email: string) {
  const r = await request(app)
    .post('/api/v1/auth/login')
    .set({ Origin: origin, 'X-TalentFlow-CSRF': '1', ...transport() })
    .send({ email, password })
    .expect(200);
  return {
    cookie: String(r.headers['set-cookie']?.[0]).split(';')[0]!,
    sessionId: String(r.body.data.sessionId),
  };
}

async function account(label: string): Promise<Account> {
  const email = label.toLowerCase().replaceAll(' ', '-') + '@example.invalid';
  const user = await auth.User.create({ email, fullName: label, passwordHash });
  return { id: user._id.toString(), email, ...(await login(email)) };
}
function api(
  method: 'get' | 'post' | 'patch' | 'delete',
  path: string,
  actor?: Account,
  body?: object,
) {
  const client = request(app);
  const req = client[method](base + path).set({
    Origin: origin,
    'X-TalentFlow-CSRF': '1',
    ...transport(),
  });
  if (actor) req.set({ Cookie: actor.cookie, 'X-TalentFlow-Session': actor.sessionId });
  return body ? req.send(body) : req;
}
async function create(actor: Account, name = 'Example Team') {
  const r = await api('post', '', actor, { name }).expect(201);
  return organizationSchema.parse(r.body.data).id;
}
async function invite(
  owner: Account,
  id: string,
  recipient: Account,
  role: ManagedRole = 'VIEWER',
) {
  const r = await api('post', '/' + id + '/invitations', owner, {
    email: recipient.email,
    role,
  }).expect(201);
  return organizationInvitationCreatedSchema.parse(r.body.data);
}
function accept(account: Account, id: string, token: string) {
  return api('post', '/' + id + '/invitations/accept', account, { token });
}
async function add(owner: Account, id: string, person: Account, role: ManagedRole) {
  const offer = await invite(owner, id, person, role);
  await accept(person, id, offer.token).expect(200);
  return (
    await models.Membership.findOne({ organizationId: id, userId: person.id }).orFail()
  )._id.toString();
}
async function withValidation(collection: string, validator: object, work: () => Promise<void>) {
  await connection.db!.command({ collMod: collection, validator });
  try {
    await work();
  } finally {
    await connection.db!.command({ collMod: collection, validator: {} });
  }
}

describe('organization lifecycle and isolation', () => {
  it('creates atomic owner membership, permits multiple organizations, and lists only the caller’s organizations', async () => {
    const owner = await account('Owner');
    const outsider = await account('Outsider');
    const a = await create(owner, '   Team A  ');
    const b = await create(owner, 'Team B');
    await create(outsider, 'Private team');
    const list = async (path: string) =>
      paginated(organizationSchema).parse((await api('get', path, owner).expect(200)).body.data);
    const first = await list('?limit=1');
    expect(first.items).toMatchObject([{ id: a, name: 'Team A', role: 'OWNER' }]);
    const second = await list('?limit=1&cursor=' + first.nextCursor);
    expect(second.items).toMatchObject([{ id: b, role: 'OWNER' }]);
    expect(second.nextCursor).toBeNull();
    expect(
      await models.Membership.countDocuments({
        organizationId: a,
        role: 'OWNER',
        userId: owner.id,
        status: 'ACTIVE',
      }),
    ).toBe(1);
    const events = paginated(organizationAuditEventSchema).parse(
      (await api('get', '/' + a + '/audit-events', owner).expect(200)).body.data,
    );
    expect(events.items).toMatchObject([
      { organizationId: a, action: 'ORGANIZATION_CREATED', actorId: owner.id, targetId: a },
    ]);
    await expect(
      models.Membership.create({
        organizationId: a,
        userId: outsider.id,
        role: 'OWNER',
        joinedAt: new Date(),
      }),
    ).rejects.toMatchObject({ code: 11000 });
  });
  it('rolls back the organization if MongoDB rejects the initial owner write', async () => {
    const owner = await account('Owner');
    await withValidation(
      models.Membership.collection.name,
      { role: { $ne: 'OWNER' } },
      async () => {
        await api('post', '', owner, { name: 'Rollback Team' }).expect(500);
        expect(await models.Organization.countDocuments()).toBe(0);
        expect(await models.Membership.countDocuments()).toBe(0);
        expect(await models.AuditEvent.countDocuments()).toBe(0);
      },
    );
    await create(owner);
  });
  it('conceals unrelated organizations, cross-tenant member and invite IDs, and audit events', async () => {
    const a = await account('Owner A');
    const b = await account('Owner B');
    const person = await account('Shared recipient');
    const orgA = await create(a);
    const orgB = await create(b);
    const memberB = await add(b, orgB, person, 'RECRUITER');
    const pendingB = await invite(b, orgB, a);
    const foreign = await api('get', '/' + orgB, a).expect(404);
    const unknown = await api('get', '/' + new mongoose.Types.ObjectId(), a).expect(404);
    expect(foreign.body.error).toEqual(unknown.body.error);
    await api('get', '/' + orgB + '/members', a).expect(404);
    await api('get', '/' + orgB + '/invitations', a).expect(404);
    await api('get', '/' + orgB + '/audit-events', a).expect(404);
    await api('patch', '/' + orgA + '/members/' + memberB, a, { role: 'VIEWER' }).expect(404);
    await api('delete', '/' + orgA + '/members/' + memberB, a).expect(404);
    await api('delete', '/' + orgA + '/invitations/' + pendingB.id, a).expect(404);
    await accept(a, orgA, pendingB.token).expect(404);
    expect((await models.Membership.findById(memberB).orFail()).role).toBe('RECRUITER');
    expect((await models.Invitation.findById(pendingB.id).orFail()).status).toBe('PENDING');
    const events = (await api('get', '/' + orgA + '/audit-events', a).expect(200)).body.data.items;
    expect(events.every((event: { organizationId: string }) => event.organizationId === orgA)).toBe(
      true,
    );
  });
  it('authenticates independently and validates CSRF, expected session, identifiers and mass assignment', async () => {
    const owner = await account('Owner');
    const id = await create(owner);
    await api('get', '').expect(401);
    await api('get', '/' + id, {
      ...owner,
      sessionId: new mongoose.Types.ObjectId().toString(),
    }).expect(409);
    await api('patch', '/' + id, { ...owner, sessionId: '' }, { name: 'Forged' }).expect(409);
    await api('patch', '/' + id, owner, { name: 'Forged' })
      .unset('X-TalentFlow-CSRF')
      .expect(403);
    await api('patch', '/' + id, owner, { name: 'Forged' })
      .set('Origin', 'https://untrusted.example')
      .expect(403);
    await api('get', '/invalid', owner).expect(400);
    await api('get', '?limit=51', owner).expect(400);
    await api('get', '?limit=1&limit=2', owner).expect(400);
    await api('post', '', owner, { name: 'Hidden owner', role: 'OWNER', userId: owner.id }).expect(
      400,
    );
    await api('patch', '/' + id, owner, { name: 'Forged', organizationId: id }).expect(400);
    await api('patch', '/' + id + '/members/bad', owner, { role: 'VIEWER' }).expect(400);
    expect((await models.Organization.findById(id).orFail()).name).toBe('Example Team');
  });
});

describe('organization role boundaries', () => {
  it('serializes role removal and an in-flight administrator write for the same tenant', async () => {
    const owner = await account('Owner');
    const admin = await account('Admin');
    const organizationId = await create(owner);
    const adminId = await add(owner, organizationId, admin, 'ADMIN');
    const [change, removal] = await Promise.all([
      api('patch', '/' + organizationId, admin, { name: 'Contending update' }),
      api('delete', '/' + organizationId + '/members/' + adminId, owner),
    ]);
    expect(removal.status).toBe(200);
    expect([200, 404]).toContain(change.status);
    const events = await models.AuditEvent.find({
      organizationId,
      action: { $in: ['MEMBER_REMOVED', 'ORGANIZATION_UPDATED'] },
    }).sort({ _id: 1 });
    expect(events.map((event) => event.action)).toEqual(
      change.status === 200 ? ['ORGANIZATION_UPDATED', 'MEMBER_REMOVED'] : ['MEMBER_REMOVED'],
    );
    await api('patch', '/' + organizationId, admin, { name: 'After removal' }).expect(404);
  });
  it.each(['RECRUITER', 'HIRING_MANAGER', 'VIEWER'] as const)(
    'limits %s to read-only organization and team access plus leaving',
    async (role) => {
      const owner = await account('Owner');
      const person = await account('Worker');
      const id = await create(owner);
      const member = await add(owner, id, person, role);
      await api('get', '/' + id, person).expect(200);
      const roster = await api('get', '/' + id + '/members', person).expect(200);
      expect(paginated(organizationMemberSchema).parse(roster.body.data).items).toMatchObject([
        { role: 'OWNER' },
        { role },
      ]);
      expect(roster.text).not.toMatch(/@example|userId|passwordHash|credentialVersion/i);
      await api('patch', '/' + id, person, { name: 'Denied' }).expect(403);
      await api('post', '/' + id + '/invitations', person, {
        email: 'next@example.invalid',
        role: 'VIEWER',
      }).expect(403);
      await api('patch', '/' + id + '/members/' + member, person, { role: 'ADMIN' }).expect(403);
      await api('delete', '/' + id + '/members/' + member, person).expect(403);
      await api('get', '/' + id + '/audit-events', person).expect(403);
      await api('post', '/' + id + '/leave', person, {}).expect(200);
      await api('get', '/' + id, person).expect(404);
      expect(
        await models.AuditEvent.exists({
          organizationId: id,
          actorId: person.id,
          action: 'MEMBER_LEFT',
        }),
      ).not.toBeNull();
    },
  );
  it('lets admins manage basic settings and lower roles while protecting owners and admins', async () => {
    const owner = await account('Owner');
    const admin = await account('Admin');
    const peer = await account('Other Admin');
    const low = await account('Worker');
    const id = await create(owner);
    const adminId = await add(owner, id, admin, 'ADMIN');
    const peerId = await add(owner, id, peer, 'ADMIN');
    const lowId = await add(owner, id, low, 'RECRUITER');
    const ownerId = (
      await models.Membership.findOne({ organizationId: id, role: 'OWNER' }).orFail()
    )._id;
    await api('patch', '/' + id, admin, { name: 'New name' }).expect(200);
    await api('get', '/' + id + '/audit-events', admin).expect(200);
    await api('patch', '/' + id + '/members/' + lowId, admin, { role: 'HIRING_MANAGER' }).expect(
      200,
    );
    await api('patch', '/' + id + '/members/' + peerId, admin, { role: 'VIEWER' }).expect(403);
    await api('delete', '/' + id + '/members/' + peerId, admin).expect(403);
    await api('delete', '/' + id + '/members/' + ownerId, admin).expect(403);
    await api('patch', '/' + id + '/members/' + lowId, admin, { role: 'ADMIN' }).expect(403);
    await api('patch', '/' + id + '/members/' + lowId, owner, { role: 'OWNER' }).expect(400);
    await api('patch', '/' + id + '/members/' + ownerId, owner, { role: 'ADMIN' }).expect(403);
    await api('delete', '/' + id + '/members/' + ownerId, owner).expect(403);
    await api('post', '/' + id + '/leave', owner, {}).expect(403);
    await api('post', '/' + id + '/invitations', admin, {
      email: 'next@example.invalid',
      role: 'ADMIN',
    }).expect(403);
    await api('post', '/' + id + '/invitations', admin, {
      email: 'next@example.invalid',
      role: 'RECRUITER',
    }).expect(201);
    await api('patch', '/' + id + '/members/' + adminId, owner, { role: 'VIEWER' }).expect(200);
    await api('patch', '/' + id, admin, { name: 'Denied following demotion' }).expect(403);
    await api('delete', '/' + id + '/members/' + lowId, peer).expect(200);
    await api('get', '/' + id, low).expect(404);
    await api('delete', '/' + id + '/members/' + peerId, owner).expect(200);
    await api('get', '/' + id + '/audit-events', peer).expect(404);
    expect((await models.Membership.findById(ownerId).orFail()).status).toBe('ACTIVE');
    const events = await models.AuditEvent.find({ organizationId: id });
    expect(events.map((event) => event.action)).toEqual(
      expect.arrayContaining(['ORGANIZATION_UPDATED', 'MEMBER_ROLE_CHANGED', 'MEMBER_REMOVED']),
    );
  });
});

describe('organization invitations', () => {
  it('issues a 24-hour body-only credential, excludes secrets from lists, and accepts exactly once concurrently', async () => {
    const owner = await account('Owner');
    const recipient = await account('Recipient');
    const wrong = await account('Different Account');
    const id = await create(owner);
    const r = await api('post', '/' + id + '/invitations', owner, {
      email: ' RECIPIENT@EXAMPLE.INVALID ',
      role: 'RECRUITER',
    }).expect(201);
    const invitation = organizationInvitationCreatedSchema.parse(r.body.data);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(new URL(invitation.link, 'http://localhost').search).toBe('');
    expect(new URL(invitation.link, 'http://localhost').hash).toContain(
      'token=' + invitation.token,
    );
    expect(Date.parse(invitation.expiresAt) - Date.parse(invitation.createdAt)).toBe(86400000);
    const stored = await models.Invitation.findById(invitation.id).select('+tokenDigest').orFail();
    expect(stored.tokenDigest).toBe(createHash('sha256').update(invitation.token).digest('hex'));
    expect(JSON.stringify(stored)).not.toContain(invitation.token);
    const list = await api('get', '/' + id + '/invitations', owner).expect(200);
    expect(list.text).not.toMatch(/token|digest/i);
    expect(list.text).not.toContain(invitation.token);
    await api('post', '/' + id + '/invitations', owner, {
      email: recipient.email,
      role: 'VIEWER',
    }).expect(409);
    await accept(wrong, id, invitation.token).expect(404);
    const results = await Promise.all([
      accept(recipient, id, invitation.token),
      accept(recipient, id, invitation.token),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
    await accept(recipient, id, invitation.token).expect(404);
    expect(
      await models.Membership.countDocuments({
        organizationId: id,
        userId: recipient.id,
        status: 'ACTIVE',
      }),
    ).toBe(1);
    expect(
      await models.AuditEvent.countDocuments({ organizationId: id, action: 'INVITATION_ACCEPTED' }),
    ).toBe(1);
    await api('post', '/' + id + '/invitations', owner, {
      email: recipient.email,
      role: 'VIEWER',
    }).expect(409);
    await api('post', '/' + id + '/leave', recipient, {}).expect(200);
    const newOffer = await invite(owner, id, recipient, 'VIEWER');
    await accept(recipient, id, newOffer.token).expect(200);
    expect(
      await models.Membership.countDocuments({ organizationId: id, userId: recipient.id }),
    ).toBe(1);
  });
  it('serializes concurrent duplicate offers and records only the committed creation', async () => {
    const owner = await account('Owner');
    const recipient = await account('Recipient');
    const organizationId = await create(owner);
    const requests = await Promise.all([
      api('post', '/' + organizationId + '/invitations', owner, {
        email: recipient.email,
        role: 'VIEWER',
      }),
      api('post', '/' + organizationId + '/invitations', owner, {
        email: recipient.email.toUpperCase(),
        role: 'RECRUITER',
      }),
    ]);
    expect(requests.map((reply) => reply.status).sort()).toEqual([201, 409]);
    expect(
      await models.Invitation.countDocuments({
        organizationId,
        email: recipient.email,
        status: 'PENDING',
      }),
    ).toBe(1);
    expect(
      await models.AuditEvent.countDocuments({ organizationId, action: 'INVITATION_CREATED' }),
    ).toBe(1);
  });
  it('rejects expired and revoked invitations and permits replacement of an expired pending invite', async () => {
    const owner = await account('Owner');
    const recipient = await account('Recipient');
    const id = await create(owner);
    const expired = await invite(owner, id, recipient);
    await models.Invitation.updateOne(
      { _id: expired.id, organizationId: id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    await accept(recipient, id, expired.token).expect(404);
    const list = (await api('get', '/' + id + '/invitations', owner).expect(200)).body.data.items;
    expect(list[0].status).toBe('EXPIRED');
    const pending = await invite(owner, id, recipient);
    await api('delete', '/' + id + '/invitations/' + pending.id, owner).expect(200);
    await accept(recipient, id, pending.token).expect(404);
    expect(
      await models.AuditEvent.exists({
        organizationId: id,
        action: 'INVITATION_REVOKED',
        targetId: pending.id,
      }),
    ).not.toBeNull();
  });
  it('rechecks revoked or demoted inviters and cannot turn an invitation into ownership', async () => {
    const owner = await account('Owner');
    const admin = await account('Admin');
    const recipient = await account('Recipient');
    const id = await create(owner);
    const adminId = await add(owner, id, admin, 'ADMIN');
    const adminOffer = await invite(admin, id, recipient, 'RECRUITER');
    await api('patch', '/' + id + '/members/' + adminId, owner, { role: 'VIEWER' }).expect(200);
    await accept(recipient, id, adminOffer.token).expect(404);
    await api('patch', '/' + id + '/members/' + adminId, owner, { role: 'ADMIN' }).expect(200);
    await api('delete', '/' + id + '/members/' + adminId, owner).expect(200);
    await accept(recipient, id, adminOffer.token).expect(404);
    await api('post', '/' + id + '/invitations', owner, {
      email: recipient.email,
      role: 'OWNER',
    }).expect(400);
  });
  it('rolls back consumption and membership if MongoDB rejects the acceptance audit write', async () => {
    const owner = await account('Owner');
    const recipient = await account('Recipient');
    const id = await create(owner);
    const offer = await invite(owner, id, recipient);
    await withValidation(
      models.AuditEvent.collection.name,
      { action: { $ne: 'INVITATION_ACCEPTED' } },
      async () => {
        await accept(recipient, id, offer.token).expect(500);
        expect(
          await models.Membership.exists({ organizationId: id, userId: recipient.id }),
        ).toBeNull();
        expect((await models.Invitation.findById(offer.id).orFail()).status).toBe('PENDING');
      },
    );
    await accept(recipient, id, offer.token).expect(200);
  });
  it('honors current inviter authority when permissions are restored in development', async () => {
    const owner = await account('Policy owner');
    const admin = await account('Policy admin');
    const recipient = await account('Policy recipient');
    const id = await create(owner);
    const memberId = await add(owner, id, admin, 'ADMIN');
    const invitation = await invite(admin, id, recipient);
    await api('patch', '/' + id + '/members/' + memberId, owner, { role: 'VIEWER' }).expect(200);
    await accept(recipient, id, invitation.token).expect(404);
    await api('patch', '/' + id + '/members/' + memberId, owner, { role: 'ADMIN' }).expect(200);
    await accept(recipient, id, invitation.token).expect(200);
    await accept(recipient, id, invitation.token).expect(404);
  });

  it('gates creation, listing, revocation and acceptance in production even for valid accounts', async () => {
    const owner = await account('Owner');
    const recipient = await account('Recipient');
    const id = await create(owner);
    const offer = await invite(owner, id, recipient);
    await auth.User.updateMany(
      { email: { $in: [owner.email, recipient.email] } },
      { $set: { emailVerifiedAt: new Date() } },
    );
    app = fixture(true);
    const secureOwner = { ...owner, ...(await login(owner.email)) };
    const secureRecipient = { ...recipient, ...(await login(recipient.email)) };
    await api('post', '/' + id + '/invitations', secureOwner, {
      email: recipient.email,
      role: 'VIEWER',
    }).expect(403);
    await api('get', '/' + id + '/invitations', secureOwner).expect(403);
    await api('delete', '/' + id + '/invitations/' + offer.id, secureOwner).expect(403);
    const response = await accept(secureRecipient, id, offer.token).expect(403);
    expect(response.body.error.code).toBe('INVITATIONS_DISABLED');
    expect((await models.Invitation.findById(offer.id).orFail()).status).toBe('PENDING');
  });
});

async function withDatabaseFault(
  data: object,
  mode: 'alwaysOn' | { times: number },
  run: () => Promise<void>,
) {
  const admin = connection.db!.admin();
  await admin.command({ configureFailPoint: 'failCommand', mode, data });
  try {
    await run();
  } finally {
    await admin.command({ configureFailPoint: 'failCommand', mode: 'off' });
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function commandTrace() {
  const commands: mongoose.mongo.CommandStartedEvent[] = [];
  const record = (event: mongoose.mongo.CommandStartedEvent) => commands.push(event);
  connection.getClient().on('commandStarted', record);
  return { commands, close: () => connection.getClient().off('commandStarted', record) };
}

describe('transaction deadlines and session revocation', () => {
  it('cancels a delayed readiness command using the installed driver', async () => {
    const database = createDatabase(replica.getUri('tenant_isolated_test'), createLogger('silent'));
    try {
      await database.start();
      expect(await database.isReady()).toBe(true);
      await withDatabaseFault(
        { failCommands: ['ping'], blockConnection: true, blockTimeMS: 3500 },
        { times: 1 },
        async () => {
          const start = performance.now();
          expect(await database.isReady()).toBe(false);
          expect(performance.now() - start).toBeLessThan(3000);
        },
      );
      expect(await database.isReady()).toBe(true);
    } finally {
      await database.stop();
    }
  });
  it('rolls back earlier writes and never sends commit when a real database operation crosses the work deadline', async () => {
    const name = 'Deadline fixture';
    const client = connection.getClient();
    const trace = commandTrace();
    try {
      await withDatabaseFault(
        { failCommands: ['update'], blockConnection: true, blockTimeMS: 650 },
        { times: 1 },
        async () => {
          await expect(
            runTenantTransaction(
              client,
              async (tx) => {
                const [org] = await models.Organization.insertMany([{ name }], tx.options());
                await models.Organization.updateOne(
                  { _id: org!._id },
                  { $set: { name: 'Delayed fixture' } },
                  tx.options(),
                );
                return true;
              },
              async () => {},
              500,
            ),
          ).rejects.toMatchObject({ code: 'TENANT_TRANSACTION_DEADLINE' });
        },
      );
      const commands = trace.commands.filter((event) => event.command.autocommit === false);
      expect(commands.map((event) => event.commandName)).toEqual([
        'insert',
        'update',
        'abortTransaction',
      ]);
      for (const event of commands.slice(0, 2)) {
        expect(event.command.maxTimeMS).toBeGreaterThan(0);
        expect(event.command.maxTimeMS).toBeLessThan(500);
      }
      expect(await models.Organization.countDocuments()).toBe(0);
    } finally {
      trace.close();
    }
  });

  it('caps retries of transient failures before commit at three attempts', async () => {
    const owner = await account('Retry fixture');
    const id = await create(owner);
    const trace = commandTrace();
    try {
      await withDatabaseFault(
        { failCommands: ['update'], errorCode: 112, errorLabels: ['TransientTransactionError'] },
        'alwaysOn',
        async () => {
          const response = await api('patch', '/' + id, owner, { name: 'Retry fixture' }).expect(
            503,
          );
          expect(response.body.error.code).toBe('TENANT_TRANSACTION_RETRIES_EXHAUSTED');
        },
      );
      expect(
        trace.commands.filter(
          (event) => event.commandName === 'update' && event.command.autocommit === false,
        ),
      ).toHaveLength(3);
      expect(trace.commands.some((event) => event.commandName === 'commitTransaction')).toBe(false);
      expect((await models.Organization.findById(id).orFail()).name).toBe('Example Team');
      expect(
        await models.AuditEvent.exists({ organizationId: id, action: 'ORGANIZATION_UPDATED' }),
      ).toBeNull();
    } finally {
      trace.close();
    }
  });

  it('reports uncertainty without replay when MongoDB applies a commit but reports a write concern error', async () => {
    const owner = await account('Commit fixture');
    const id = await create(owner);
    const trace = commandTrace();
    try {
      await withDatabaseFault(
        {
          failCommands: ['commitTransaction'],
          writeConcernError: { code: 64, errmsg: 'fixture acknowledgement delay' },
        },
        { times: 1 },
        async () => {
          const response = await api('patch', '/' + id, owner, {
            name: 'Committed fixture',
          }).expect(503);
          expect(response.body.error.code).toBe('TENANT_COMMIT_UNKNOWN');
        },
      );
      const commits = trace.commands.filter((event) => event.commandName === 'commitTransaction');
      expect(commits).toHaveLength(1);
      expect(commits[0]?.command.maxTimeMS).toBe(1500);
      expect(commits[0]?.command.writeConcern.wtimeout).toBe(1500);
      expect(trace.commands.some((event) => event.commandName === 'abortTransaction')).toBe(false);
      expect((await models.Organization.findById(id).orFail()).name).toBe('Committed fixture');
      expect(
        await models.AuditEvent.countDocuments({
          organizationId: id,
          action: 'ORGANIZATION_UPDATED',
        }),
      ).toBe(1);
    } finally {
      trace.close();
    }
  });

  function logout(actor: Account) {
    return request(app)
      .post('/api/v1/auth/logout')
      .set({
        Origin: origin,
        Cookie: actor.cookie,
        'X-TalentFlow-CSRF': '1',
        'X-TalentFlow-Session': actor.sessionId,
      })
      .expect(200);
  }

  it('rolls back a tenant mutation when logout completes before the final session check', async () => {
    const owner = await account('Before commit fixture');
    const org = await create(owner);
    const entered = deferred<void>();
    const release = deferred<void>();
    const insertMany = models.AuditEvent.insertMany.bind(models.AuditEvent);
    const pause = vi
      .spyOn(models.AuditEvent, 'insertMany')
      .mockImplementationOnce(async (...args) => {
        const result = await insertMany(...args);
        entered.resolve();
        await release.promise;
        return result;
      });
    const pending = api('patch', '/' + org, owner, { name: 'Uncommitted fixture' }).then(
      (result) => result,
    );
    try {
      await entered.promise;
      await logout(owner);
    } finally {
      release.resolve();
      pause.mockRestore();
    }
    expect((await pending).status).toBe(401);
    await api('patch', '/' + org, owner, { name: 'After logout' }).expect(401);
    const replacement = await login('before-commit-fixture@example.invalid');
    await api(
      'patch',
      '/' + org,
      { ...owner, cookie: replacement.cookie },
      { name: 'Stale session' },
    ).expect(409);
    expect((await models.Organization.findById(org).orFail()).name).toBe('Example Team');
    expect(
      await models.AuditEvent.exists({ organizationId: org, action: 'ORGANIZATION_UPDATED' }),
    ).toBeNull();
  });

  it('allows an already admitted commit to complete and denies subsequent requests after logout', async () => {
    const owner = await account('Commit admission fixture');
    const org = await create(owner);
    const entered = deferred<void>();
    const release = deferred<void>();
    const original = mongoose.mongo.ClientSession.prototype.commitTransaction;
    const pause = vi
      .spyOn(mongoose.mongo.ClientSession.prototype, 'commitTransaction')
      .mockImplementationOnce(async function (this: mongoose.mongo.ClientSession) {
        entered.resolve();
        await release.promise;
        await original.call(this);
      });
    const pending = api('patch', '/' + org, owner, { name: 'Admitted fixture' }).then(
      (result) => result,
    );
    try {
      await entered.promise;
      await logout(owner);
    } finally {
      release.resolve();
      pause.mockRestore();
    }
    expect((await pending).status).toBe(200);
    await api('get', '/' + org, owner).expect(401);
    expect((await models.Organization.findById(org).orFail()).name).toBe('Admitted fixture');
    expect(
      await models.AuditEvent.countDocuments({
        organizationId: org,
        action: 'ORGANIZATION_UPDATED',
      }),
    ).toBe(1);
  });
});
