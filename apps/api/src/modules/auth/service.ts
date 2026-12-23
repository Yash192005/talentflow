import { randomBytes, createHash } from 'node:crypto';
import argon2 from 'argon2';
import type { Types } from 'mongoose';
import type { Environment } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { withPasswordWork } from './password-work.js';
import type { AuthModels } from './models.js';

const options = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
export const hashPassword = (password: string) =>
  withPasswordWork(() => argon2.hash(password, options));
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const invalid = () => new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
const expired = () => new AppError(401, 'AUTH_REQUIRED', 'Sign in to continue.');
const publicUser = (user: { _id: Types.ObjectId; fullName: string; email: string }) => ({
  id: user._id.toString(),
  fullName: user.fullName,
  email: user.email,
});

export interface Identity {
  user: ReturnType<typeof publicUser>;
  version: number;
  sessionId: string;
}

export function createAuthService(
  { User, Session }: AuthModels,
  config: Pick<Environment, 'SESSION_IDLE_MINUTES' | 'SESSION_ABSOLUTE_HOURS'> &
    Partial<Pick<Environment, 'NODE_ENV'>>,
) {
  const idle = config.SESSION_IDLE_MINUTES * 60000;
  const lifetime = config.SESSION_ABSOLUTE_HOURS * 3600000;
  const touchInterval = Math.min(60000, idle / 10);
  let dummy: Promise<string> | undefined;
  const verified =
    config.NODE_ENV === 'production' ? { emailVerifiedAt: { $type: 'date' as const } } : {};

  function valid(now: Date) {
    return {
      revokedAt: null,
      expiresAt: { $gt: now },
      lastActivityAt: { $gt: new Date(now.getTime() - idle) },
    };
  }
  function owner(identity: Identity) {
    return { userId: identity.user.id, credentialVersion: identity.version };
  }
  function activeAccount(identity: Identity) {
    return {
      _id: identity.user.id,
      credentialVersion: identity.version,
      status: 'active' as const,
      ...verified,
    };
  }

  async function checkActingSession(identity: Identity, maxTimeMS?: () => number) {
    const session = Session.exists({
      _id: identity.sessionId,
      ...owner(identity),
      ...valid(new Date()),
    }).maxTimeMS(2000);
    if (maxTimeMS) session.read('primary').maxTimeMS(maxTimeMS());
    if (!(await session)) throw expired();
  }

  return {
    async assertActive(identity: Identity, maxTimeMS: () => number) {
      // Use fresh primary reads outside the tenant snapshot. A snapshot could retain a revoked session.
      if (!(await User.exists(activeAccount(identity)).read('primary').maxTimeMS(maxTimeMS())))
        throw expired();
      await checkActingSession(identity, maxTimeMS);
    },
    async register(input: { fullName: string; email: string; password: string }) {
      const passwordHash = await hashPassword(input.password);
      try {
        await User.create({ fullName: input.fullName, email: input.email, passwordHash });
      } catch (error) {
        // A concurrent insert can win the unique email index. Keep both responses identical.
        if (!(
          error instanceof Error &&
          'code' in error &&
          error.code === 11000 &&
          'keyPattern' in error &&
          (error.keyPattern as { email?: number })?.email === 1
        ))
          throw error;
      }
    },
    async login(input: { email: string; password: string }, previous?: string) {
      // Every first login waits for the same one-time work, regardless of account existence.
      const fallback = await (dummy ??= withPasswordWork(() =>
        argon2.hash(randomBytes(32), options),
      ).catch((error) => {
        dummy = undefined;
        throw error;
      }));
      const user = await User.findOne({ email: input.email, ...verified })
        .select('+passwordHash')
        .maxTimeMS(2000)
        .lean();
      const correct = await withPasswordWork(() =>
        argon2.verify(user?.passwordHash ?? fallback, input.password),
      );
      if (!correct || !user || user.status !== 'active') throw invalid();
      const token = randomBytes(32).toString('base64url');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + lifetime);
      if (previous)
        await Session.updateOne(
          { tokenHash: digest(previous), revokedAt: null },
          { $set: { revokedAt: now } },
          { maxTimeMS: 2000 },
        );
      const session = await Session.create({
        tokenHash: digest(token),
        userId: user._id,
        credentialVersion: user.credentialVersion,
        createdAt: now,
        lastActivityAt: now,
        expiresAt,
      });
      return {
        token,
        expiresAt,
        data: { user: publicUser(user), sessionId: session._id.toString() },
      };
    },
    async authenticate(token?: string, context?: { expectedSession: string }): Promise<Identity> {
      if (!token || !/^[\w-]{43}$/.test(token)) throw expired();
      const now = new Date();
      const filter = { tokenHash: digest(token), ...valid(now) };
      const session = await Session.findOne(filter).maxTimeMS(2000).lean();
      if (!session) throw expired();
      const user = await User.findOne({
        _id: session.userId,
        status: 'active',
        credentialVersion: session.credentialVersion,
        ...verified,
      })
        .maxTimeMS(2000)
        .lean();
      if (!user) throw expired();
      const sessionId = session._id.toString();
      if (context && context.expectedSession !== sessionId)
        throw new AppError(
          409,
          'SESSION_CONTEXT_CHANGED',
          'Your session changed. Review the current account and try again.',
        );
      if (now.getTime() - session.lastActivityAt.getTime() >= touchInterval) {
        const result = await Session.updateOne(
          filter,
          { $max: { lastActivityAt: now } },
          { maxTimeMS: 2000 },
        );
        if (!result.matchedCount) throw expired();
      }
      return {
        user: publicUser(user),
        version: user.credentialVersion,
        sessionId,
      };
    },
    async update(identity: Identity, fullName: string) {
      await checkActingSession(identity);
      const user = await User.findOneAndUpdate(
        activeAccount(identity),
        { $set: { fullName } },
        { returnDocument: 'after', maxTimeMS: 2000 },
      ).lean();
      if (!user) throw expired();
      return publicUser(user);
    },
    async changePassword(
      identity: Identity,
      input: { currentPassword: string; newPassword: string },
    ) {
      const user = await User.findOne(activeAccount(identity))
        .select('+passwordHash')
        .maxTimeMS(2000)
        .lean();
      if (!user) throw expired();
      if (!(await withPasswordWork(() => argon2.verify(user.passwordHash, input.currentPassword))))
        throw new AppError(403, 'PASSWORD_INCORRECT', 'Current password is incorrect.');
      if (input.currentPassword === input.newPassword)
        throw new AppError(400, 'PASSWORD_REUSED', 'Choose a different password.');
      const passwordHash = await hashPassword(input.newPassword);
      await checkActingSession(identity);
      // Compare and increment in one write. Even a racing login with the old hash loses access.
      const result = await User.updateOne(
        activeAccount(identity),
        {
          $set: { passwordHash },
          $inc: { credentialVersion: 1 },
        },
        { maxTimeMS: 2000 },
      );
      if (!result.matchedCount) throw expired();
    },
    async list(identity: Identity) {
      const rows = await Session.find({ ...owner(identity), ...valid(new Date()) })
        .sort({ lastActivityAt: -1 })
        .limit(100)
        .maxTimeMS(2000)
        .lean();
      return rows.map(({ _id, createdAt, lastActivityAt, expiresAt }) => ({
        id: _id.toString(),
        current: _id.toString() === identity.sessionId,
        createdAt,
        lastActivityAt,
        expiresAt,
      }));
    },
    async revoke(identity: Identity, id: string) {
      if (id !== identity.sessionId) await checkActingSession(identity);
      const now = new Date();
      const result = await Session.updateOne(
        { _id: id, ...owner(identity), ...valid(now) },
        { $set: { revokedAt: now } },
        { maxTimeMS: 2000 },
      );
      if (!result.matchedCount) {
        if (id === identity.sessionId) throw expired();
        throw new AppError(404, 'SESSION_NOT_FOUND', 'Session not found.');
      }
    },
  };
}
