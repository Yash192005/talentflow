import { Schema, type Connection } from 'mongoose';

const userSchema = new Schema(
  {
    fullName: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    status: { type: String, enum: ['active', 'disabled'], default: 'active', required: true },
    credentialVersion: { type: Number, default: 0, required: true },
    emailVerifiedAt: Date,
  },
  { timestamps: true, bufferCommands: false, autoCreate: false, autoIndex: false },
);

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    tokenHash: { type: String, unique: true, required: true, select: false },
    credentialVersion: { type: Number, required: true },
    createdAt: { type: Date, required: true },
    lastActivityAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { bufferCommands: false, autoCreate: false, autoIndex: false },
);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
sessionSchema.index({ userId: 1, credentialVersion: 1, revokedAt: 1, lastActivityAt: -1 });

export function authModels(connection: Connection) {
  const User = connection.model('User', userSchema);
  const Session = connection.model('Session', sessionSchema);
  return {
    User,
    Session,
    async ensureIndexes() {
      await User.createIndexes();
      await Session.createIndexes();
    },
  };
}
export type AuthModels = ReturnType<typeof authModels>;
