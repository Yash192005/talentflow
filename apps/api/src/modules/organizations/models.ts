import { Schema, type Connection } from 'mongoose';
import {
  auditActions,
  invitationStatuses,
  managedRoles,
  organizationRoles,
} from '@talentflow/shared';

const options = { bufferCommands: false, autoCreate: false, autoIndex: false } as const;
const organizationSchema = new Schema(
  {
    name: { type: String, required: true },
    publicId: { type: String },
    // Every tenant write acquires this document before reading roles in its transaction.
    revision: { type: Number, required: true, default: 0, select: false },
  },
  { ...options, timestamps: true },
);
organizationSchema.index(
  { publicId: 1 },
  { unique: true, partialFilterExpression: { publicId: { $type: 'string' } } },
);

const membershipSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, ref: 'Organization' },
    userId: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    role: { type: String, enum: organizationRoles, required: true },
    status: { type: String, enum: ['ACTIVE', 'REMOVED'], required: true, default: 'ACTIVE' },
    joinedAt: { type: Date, required: true },
  },
  { ...options, timestamps: { createdAt: false, updatedAt: true } },
);
membershipSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
membershipSchema.index(
  { organizationId: 1 },
  { unique: true, partialFilterExpression: { role: 'OWNER' }, name: 'one_owner_per_organization' },
);
membershipSchema.index({ userId: 1, status: 1, _id: 1 });
membershipSchema.index({ organizationId: 1, status: 1, _id: 1 });

const invitationSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, ref: 'Organization' },
    email: { type: String, required: true },
    role: { type: String, enum: managedRoles, required: true },
    invitedBy: { type: Schema.Types.ObjectId, required: true, ref: 'User' },
    tokenDigest: { type: String, required: true, select: false },
    createdAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    status: { type: String, enum: invitationStatuses, required: true },
  },
  options,
);
invitationSchema.index({ organizationId: 1, tokenDigest: 1 }, { unique: true });
invitationSchema.index(
  { organizationId: 1, email: 1 },
  {
    unique: true,
    partialFilterExpression: { status: 'PENDING' },
    name: 'one_pending_invitation_per_email',
  },
);
invitationSchema.index({ organizationId: 1, _id: 1 });

const auditSchema = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true, ref: 'Organization' },
    actorId: { type: Schema.Types.ObjectId, default: null, ref: 'User' },
    action: { type: String, enum: auditActions, required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    timestamp: { type: Date, required: true },
    requestId: { type: String, required: true },
  },
  options,
);
auditSchema.index({ organizationId: 1, _id: -1 });

export function organizationModels(connection: Connection) {
  const Organization = connection.model('Organization', organizationSchema);
  const Membership = connection.model('Membership', membershipSchema);
  const Invitation = connection.model('OrganizationInvitation', invitationSchema);
  const AuditEvent = connection.model('OrganizationAuditEvent', auditSchema);
  return {
    connection,
    Organization,
    Membership,
    Invitation,
    AuditEvent,
    async ensureIndexes() {
      // Create before using transactions, including against empty development databases.
      await Promise.all([
        Organization.createCollection(),
        Membership.createCollection(),
        Invitation.createCollection(),
        AuditEvent.createCollection(),
      ]);
      await Promise.all([
        Organization.createIndexes(),
        Membership.createIndexes(),
        Invitation.createIndexes(),
        AuditEvent.createIndexes(),
      ]);
    },
  };
}
export type OrganizationModels = ReturnType<typeof organizationModels>;
