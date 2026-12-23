import { createHash, randomBytes } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { Schema, type Connection } from 'mongoose';
import { AppError } from '../../lib/app-error.js';
import { runTenantTransaction } from '../organizations/transaction.js';
import type { AuthModels } from './models.js';
import type { Mailer } from './mail.js';
import { hashPassword } from './service.js';

const schema = new Schema(
  {
    digest: { type: String, required: true },
    email: { type: String, required: true },
    purpose: { type: String, enum: ['enroll', 'recover'], required: true },
    userId: Schema.Types.ObjectId,
    credentialVersion: Number,
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
  },
  { bufferCommands: false, autoCreate: false, autoIndex: false },
);
schema.index({ digest: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const invalid = () =>
  new AppError(400, 'EMAIL_LINK_INVALID', 'This email link is invalid or has expired.');

export function accountOwnership(
  connection: Connection,
  { User }: AuthModels,
  settings: {
    mail: Mailer;
    origin: string;
    enrollment: boolean;
    deliveryFailed: () => void;
  },
) {
  const Link = connection.model('AccountEmailLink', schema);
  let delivering = 0;
  return {
    enrollment: settings.enrollment,
    async ensureIndexes() {
      await Link.createCollection();
      await Link.createIndexes();
    },
    async request(email: string, purpose: 'enroll' | 'recover') {
      const responseFloor = wait(200);
      try {
        const user = await User.findOne({ email })
          .select('status credentialVersion emailVerifiedAt')
          .maxTimeMS(2000)
          .lean();
        if (
          purpose === 'enroll' ? !!user : !user || user.status !== 'active' || !user.emailVerifiedAt
        )
          return;
        if (delivering >= 8) {
          settings.deliveryFailed();
          return;
        }
        const token = randomBytes(32).toString('base64url');
        await Link.create({
          email,
          purpose,
          digest: digest(token),
          expiresAt: new Date(Date.now() + 20 * 60_000),
          ...(user ? { userId: user._id, credentialVersion: user.credentialVersion } : {}),
        });
        const link = new URL('/account-email', settings.origin);
        link.hash = new URLSearchParams({ token, purpose }).toString();
        if (delivering >= 8) {
          settings.deliveryFailed();
          return;
        }
        delivering++;
        void Promise.resolve()
          .then(() =>
            settings.mail({
              to: email,
              subject:
                purpose === 'enroll'
                  ? 'Verify your TalentFlow email'
                  : 'Reset your TalentFlow password',
              link: link.toString(),
            }),
          )
          .catch(settings.deliveryFailed)
          .finally(() => delivering--);
      } finally {
        await responseFloor;
      }
    },
    async complete(input: {
      token: string;
      purpose: 'enroll' | 'recover';
      password: string;
      fullName?: string;
    }) {
      const where = {
        digest: digest(input.token),
        purpose: input.purpose,
        consumedAt: null,
        expiresAt: { $gt: new Date() },
      };
      if (!(await Link.exists(where).maxTimeMS(2000))) throw invalid();
      const passwordHash = await hashPassword(input.password);
      try {
        await runTenantTransaction(
          connection.getClient(),
          async (tx) => {
            const now = new Date();
            const link = await Link.findOneAndUpdate(
              { ...where, expiresAt: { $gt: now } },
              { $set: { consumedAt: now } },
              { ...tx.options(), returnDocument: 'before' },
            ).lean();
            if (!link) throw invalid();
            if (input.purpose === 'enroll' && settings.enrollment && input.fullName) {
              await User.insertMany(
                [
                  {
                    email: link.email,
                    fullName: input.fullName,
                    passwordHash,
                    emailVerifiedAt: now,
                  },
                ],
                tx.options(),
              );
            } else if (
              input.purpose === 'recover' &&
              link.userId &&
              link.credentialVersion !== null &&
              link.credentialVersion !== undefined
            ) {
              const updated = await User.updateOne(
                {
                  _id: link.userId,
                  email: link.email,
                  status: 'active',
                  credentialVersion: link.credentialVersion,
                  emailVerifiedAt: { $type: 'date' },
                },
                { $set: { passwordHash }, $inc: { credentialVersion: 1 } },
                tx.options(),
              );
              if (!updated.matchedCount) throw invalid();
            } else throw invalid();
          },
          async () => undefined,
        );
      } catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 11000) throw invalid();
        throw error;
      }
    },
  };
}
export type AccountOwnership = ReturnType<typeof accountOwnership>;
