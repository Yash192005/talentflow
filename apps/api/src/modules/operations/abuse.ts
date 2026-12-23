import { createHmac } from 'node:crypto';
import type { Connection } from 'mongoose';
import { AppError } from '../../lib/app-error.js';

export function sharedAbuse(connection: Connection, secret: string) {
  const buckets = connection.collection<{ _id: string; count: number; expiresAt: Date }>(
    'auth_abuse_buckets',
  );
  const windowMs = 15 * 60_000;
  async function take(action: string, subject: string, limit: number) {
    const start = Math.floor(Date.now() / windowMs) * windowMs;
    const _id = createHmac('sha256', secret)
      .update(JSON.stringify([action, subject, start]))
      .digest('hex');
    let result;
    try {
      result = await buckets.findOneAndUpdate(
        { _id },
        {
          $inc: { count: 1 },
          $setOnInsert: { expiresAt: new Date(start + windowMs * 2) },
        },
        { upsert: true, returnDocument: 'after', maxTimeMS: 1500 },
      );
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 11000)) throw error;
      result = await buckets.findOneAndUpdate(
        { _id },
        { $inc: { count: 1 } },
        { returnDocument: 'after', maxTimeMS: 1500 },
      );
    }
    if (!result || result.count > limit)
      throw new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.');
  }
  return {
    ensureIndexes: () => buckets.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    async check(action: string, subject: string, limit: number) {
      await take(action, 'workspace-wide-ingress', 300);
      await take(action, subject, limit);
    },
  };
}
export type SharedAbuse = ReturnType<typeof sharedAbuse>;
