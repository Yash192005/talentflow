import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import type { ManagedRole, OrganizationRole } from '@talentflow/shared';
import type { Identity } from '../auth/service.js';
import type { AuthModels } from '../auth/models.js';
import { AppError } from '../../lib/app-error.js';
import type { OrganizationModels } from './models.js';
import { requireManagedRole, requirePermission } from './policy.js';
import { organizationMissing, type TenantContext, type TenantScope } from './scope.js';
import type { Page } from './validation.js';
import { tenantOperationLimitMs, type TenantTransaction } from './transaction.js';

const memberMissing = () => new AppError(404, 'MEMBER_NOT_FOUND', 'Member not found.');
const ownerProtected = () =>
  new AppError(403, 'OWNER_PROTECTED', 'The organization owner cannot leave or be removed.');
const scoped = (ctx: TenantContext) => ({ organizationId: ctx.organizationId });
const organizationView = (
  row: {
    _id: Types.ObjectId;
    name: string;
    publicId?: string | null | undefined;
    createdAt: Date;
    updatedAt: Date;
  },
  role: OrganizationRole,
) => ({
  id: row._id.toString(),
  ...(row.publicId ? { publicId: row.publicId } : {}),
  name: row.name,
  role,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export function pageResult<T extends { _id: Types.ObjectId }>(rows: T[], limit: number) {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? items.at(-1)!._id.toString() : null };
}
export function after(page: Page, descending = false) {
  if (!page.cursor) return {};
  return { _id: descending ? { $lt: page.cursor } : { $gt: page.cursor } };
}

export function createOrganizationService(
  { Organization, Membership, AuditEvent }: OrganizationModels,
  { User }: Pick<AuthModels, 'User'>,
  scope: TenantScope,
) {
  async function target(ctx: TenantContext, id: string, tx: TenantTransaction) {
    const member = await Membership.findOne({ ...scoped(ctx), _id: id, status: 'ACTIVE' })
      .setOptions(tx.options())
      .lean();
    if (!member) throw memberMissing();
    return member;
  }

  return {
    create(actor: Identity, name: string, requestId: string) {
      return scope.transaction(actor, async (tx) => {
        const [organization] = await Organization.insertMany(
          [{ name, publicId: randomUUID() }],
          tx.options(),
        );
        const organizationId = organization!._id.toString();
        await Membership.insertMany(
          [
            {
              organizationId,
              userId: actor.user.id,
              role: 'OWNER',
              status: 'ACTIVE',
              joinedAt: new Date(),
            },
          ],
          tx.options(),
        );
        await scope.audit(
          tx,
          { organizationId, actor, requestId },
          'ORGANIZATION_CREATED',
          organizationId,
        );
        return organizationView(organization!, 'OWNER');
      });
    },
    async list(actor: Identity, page: Page) {
      const rows = await Membership.find({
        userId: actor.user.id,
        status: 'ACTIVE',
        ...after(page),
      })
        .sort({ _id: 1 })
        .limit(page.limit + 1)
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      const result = pageResult(rows, page.limit);
      const organizations = await Organization.find({
        _id: { $in: result.items.map((item) => item.organizationId) },
      })
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      const byId = new Map(organizations.map((row) => [row._id.toString(), row]));
      return {
        items: result.items.flatMap((item) => {
          const row = byId.get(item.organizationId.toString());
          return row ? [organizationView(row, item.role)] : [];
        }),
        nextCursor: result.nextCursor,
      };
    },
    async get(ctx: TenantContext) {
      requirePermission(ctx.role, 'organization:read');
      const organization = await Organization.findById(ctx.organizationId)
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      if (!organization) throw organizationMissing();
      return organizationView(organization, ctx.role);
    },
    update(ctx: TenantContext, name: string) {
      return scope.writeAs(ctx, 'organization:update', async (tx, current) => {
        const row = await Organization.findOneAndUpdate(
          { _id: ctx.organizationId },
          { $set: { name } },
          { ...tx.options(), returnDocument: 'after' },
        ).lean();
        if (!row) throw organizationMissing();
        await scope.audit(tx, ctx, 'ORGANIZATION_UPDATED', ctx.organizationId);
        return organizationView(row, current.role);
      });
    },
    async members(ctx: TenantContext, page: Page) {
      requirePermission(ctx.role, 'team:read');
      const rows = await Membership.find({ ...scoped(ctx), status: 'ACTIVE', ...after(page) })
        .sort({ _id: 1 })
        .limit(page.limit + 1)
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      const result = pageResult(rows, page.limit);
      const users = await User.find({
        _id: { $in: result.items.map((item) => item.userId) },
        status: 'active',
      })
        .select('fullName')
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      const names = new Map(users.map((user) => [user._id.toString(), user.fullName]));
      return {
        items: result.items.map((item) => ({
          id: item._id.toString(),
          fullName: names.get(item.userId.toString()) ?? null,
          role: item.role,
          joinedAt: item.joinedAt,
        })),
        nextCursor: result.nextCursor,
      };
    },
    changeRole(ctx: TenantContext, id: string, role: ManagedRole) {
      return scope.writeAs(ctx, 'team:manage', async (tx, current) => {
        const member = await target(ctx, id, tx);
        requireManagedRole(current.role, member.role, role);
        if (member.role !== role) {
          await Membership.updateOne(
            { ...scoped(ctx), _id: id, status: 'ACTIVE' },
            { $set: { role } },
            tx.options(),
          );
          await scope.audit(tx, ctx, 'MEMBER_ROLE_CHANGED', id);
        }
        return { id, role };
      });
    },
    remove(ctx: TenantContext, id: string) {
      return scope.writeAs(ctx, 'team:manage', async (tx, current) => {
        const member = await target(ctx, id, tx);
        if (member.role === 'OWNER') throw ownerProtected();
        requireManagedRole(current.role, member.role);
        await Membership.updateOne(
          { ...scoped(ctx), _id: id, status: 'ACTIVE' },
          { $set: { status: 'REMOVED' } },
          tx.options(),
        );
        await scope.audit(tx, ctx, 'MEMBER_REMOVED', id);
        return { removed: true };
      });
    },
    leave(ctx: TenantContext) {
      if (ctx.role === 'OWNER') throw ownerProtected();
      return scope.writeAs(ctx, 'leave', async (tx, current) => {
        await Membership.updateOne(
          {
            ...scoped(ctx),
            _id: current.membershipId,
            userId: ctx.actor.user.id,
            status: 'ACTIVE',
          },
          { $set: { status: 'REMOVED' } },
          tx.options(),
        );
        await scope.audit(tx, ctx, 'MEMBER_LEFT', current.membershipId);
        return { left: true };
      });
    },
    async events(ctx: TenantContext, page: Page) {
      requirePermission(ctx.role, 'audit:read');
      const rows = await AuditEvent.find({ ...scoped(ctx), ...after(page, true) })
        .sort({ _id: -1 })
        .limit(page.limit + 1)
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      const result = pageResult(rows, page.limit);
      return {
        items: result.items.map(
          ({ _id, organizationId, actorId, action, targetId, timestamp, requestId }) => ({
            id: _id.toString(),
            organizationId: organizationId.toString(),
            actorId: actorId?.toString() ?? null,
            action,
            targetId: targetId.toString(),
            timestamp,
            requestId,
          }),
        ),
        nextCursor: result.nextCursor,
      };
    },
  };
}
