import { createHash, randomBytes } from 'node:crypto';
import type { Types } from 'mongoose';
import type { InvitationStatus, ManagedRole } from '@talentflow/shared';
import type { AuthModels } from '../auth/models.js';
import { AppError } from '../../lib/app-error.js';
import type { OrganizationModels } from './models.js';
import { requireManagedRole, requirePermission } from './policy.js';
import type { TenantScope, TenantContext, TenantSelector } from './scope.js';
import { after, pageResult } from './service.js';
import type { Page } from './validation.js';
import { tenantOperationLimitMs } from './transaction.js';

const lifetimeMs = 24 * 60 * 60 * 1000;
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const unavailable = () => new AppError(404, 'INVITATION_UNAVAILABLE', 'Invitation unavailable.');
const alreadyMember = () =>
  new AppError(409, 'MEMBERSHIP_EXISTS', 'That account is already an active member.');

function publicInvitation(row: {
  _id: Types.ObjectId;
  email: string;
  role: ManagedRole;
  invitedBy: Types.ObjectId;
  createdAt: Date;
  expiresAt: Date;
  status: InvitationStatus;
}) {
  return {
    id: row._id.toString(),
    email: row.email,
    role: row.role,
    invitedBy: row.invitedBy.toString(),
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    status:
      row.status === 'PENDING' && row.expiresAt <= new Date() ? ('EXPIRED' as const) : row.status,
  };
}

export function createInvitationService(
  { Invitation, Membership }: OrganizationModels,
  { User }: Pick<AuthModels, 'User'>,
  scope: TenantScope,
) {
  return {
    create(ctx: TenantContext, input: { email: string; role: ManagedRole }) {
      return scope.writeAs(ctx, 'invite:manage', async (tx, current) => {
        requireManagedRole(current.role, input.role);
        const organizationId = ctx.organizationId;
        const recipient = await User.findOne({ email: input.email })
          .select('_id')
          .setOptions(tx.options())
          .lean();
        if (
          recipient &&
          (await Membership.exists({
            organizationId,
            userId: recipient._id,
            status: 'ACTIVE',
          }).setOptions(tx.options()))
        )
          throw alreadyMember();
        const now = new Date();
        const key = { organizationId, email: input.email, status: 'PENDING' as const };
        await Invitation.updateMany(
          { ...key, expiresAt: { $lte: now } },
          { $set: { status: 'EXPIRED' } },
          tx.options(),
        );
        if (await Invitation.exists(key).setOptions(tx.options()))
          throw new AppError(
            409,
            'PENDING_INVITATION_EXISTS',
            'A pending invitation already exists.',
          );
        const token = randomBytes(32).toString('base64url');
        const [invitation] = await Invitation.insertMany(
          [
            {
              organizationId,
              email: input.email,
              role: input.role,
              invitedBy: ctx.actor.user.id,
              tokenDigest: digest(token),
              createdAt: now,
              expiresAt: new Date(now.getTime() + lifetimeMs),
              status: 'PENDING',
            },
          ],
          tx.options(),
        );
        await scope.audit(tx, ctx, 'INVITATION_CREATED', invitation!._id.toString());
        const fragment = new URLSearchParams({ organizationId, token });
        return {
          ...publicInvitation(invitation!),
          token,
          link: '/invitations/accept#' + fragment.toString(),
        };
      });
    },
    async list(ctx: TenantContext, page: Page) {
      requirePermission(ctx.role, 'invite:manage');
      const rows = await Invitation.find({ organizationId: ctx.organizationId, ...after(page) })
        .sort({ _id: 1 })
        .limit(page.limit + 1)
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      const result = pageResult(rows, page.limit);
      return { items: result.items.map(publicInvitation), nextCursor: result.nextCursor };
    },
    revoke(ctx: TenantContext, id: string) {
      return scope.writeAs(ctx, 'invite:manage', async (tx, current) => {
        const filter = {
          organizationId: ctx.organizationId,
          _id: id,
          status: 'PENDING' as const,
          expiresAt: { $gt: new Date() },
        };
        const row = await Invitation.findOne(filter).setOptions(tx.options()).lean();
        if (!row) throw unavailable();
        requireManagedRole(current.role, row.role);
        const result = await Invitation.updateOne(
          { ...filter, expiresAt: { $gt: new Date() } },
          { $set: { status: 'REVOKED' } },
          tx.options(),
        );
        if (!result.matchedCount) throw unavailable();
        await scope.audit(tx, ctx, 'INVITATION_REVOKED', id);
        return { revoked: true };
      });
    },
    async accept(selector: TenantSelector, token: string) {
      const organizationId = selector.organizationId;
      const key = {
        organizationId,
        tokenDigest: digest(token),
        email: selector.actor.user.email,
        status: 'PENDING' as const,
      };
      // Until a recipient-scoped credential matches, do not even acquire a tenant write lock.
      if (
        !(await Invitation.exists({ ...key, expiresAt: { $gt: new Date() } }).maxTimeMS(
          tenantOperationLimitMs,
        ))
      )
        throw unavailable();
      return scope.write(selector, async (tx) => {
        const row = await Invitation.findOne({ ...key, expiresAt: { $gt: new Date() } })
          .setOptions(tx.options())
          .lean();
        if (!row) throw unavailable();
        const inviter = await Membership.findOne({
          organizationId,
          userId: row.invitedBy,
          status: 'ACTIVE',
        })
          .setOptions(tx.options())
          .lean();
        const inviterAccount = await User.exists({
          _id: row.invitedBy,
          status: 'active',
        }).setOptions(tx.options());
        if (!inviter || !inviterAccount) throw unavailable();
        try {
          requirePermission(inviter.role, 'invite:manage');
          requireManagedRole(inviter.role, row.role);
        } catch (error) {
          if (error instanceof AppError && error.statusCode === 403) throw unavailable();
          throw error;
        }

        const userId = selector.actor.user.id;
        const existing = await Membership.findOne({ organizationId, userId })
          .setOptions(tx.options())
          .lean();
        if (existing?.status === 'ACTIVE' || existing?.role === 'OWNER') throw alreadyMember();
        const claimed = await Invitation.updateOne(
          { ...key, _id: row._id, expiresAt: { $gt: new Date() } },
          { $set: { status: 'ACCEPTED' } },
          tx.options(),
        );
        if (!claimed.matchedCount) throw unavailable();
        const joinedAt = new Date();
        if (existing) {
          const restored = await Membership.updateOne(
            { organizationId, userId, _id: existing._id, status: 'REMOVED' },
            {
              $set: { status: 'ACTIVE', role: row.role, joinedAt },
            },
            tx.options(),
          );
          if (!restored.matchedCount) throw alreadyMember();
        } else
          await Membership.insertMany(
            [{ organizationId, userId, role: row.role, status: 'ACTIVE', joinedAt }],
            tx.options(),
          );
        await scope.audit(tx, selector, 'INVITATION_ACCEPTED', row._id.toString());
        return { organizationId, role: row.role };
      });
    },
  };
}
