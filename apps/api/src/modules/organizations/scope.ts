import type { OrganizationRole, AuditAction } from '@talentflow/shared';
import type { Identity } from '../auth/service.js';
import { AppError } from '../../lib/app-error.js';
import type { OrganizationModels } from './models.js';
import { requirePermission, type Permission } from './policy.js';
import {
  runTenantTransaction,
  tenantOperationLimitMs,
  type TenantTransaction,
} from './transaction.js';

export type TenantSelector = { organizationId: string; actor: Identity; requestId: string };
export type TenantContext = TenantSelector & { membershipId: string; role: OrganizationRole };

export const organizationMissing = () =>
  new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');

export function createTenantScope(
  { connection, Organization, Membership, AuditEvent }: OrganizationModels,
  assertActive: (actor: Identity, maxTimeMS: () => number) => Promise<void>,
) {
  async function authorize(
    selector: TenantSelector,
    transaction?: TenantTransaction,
  ): Promise<TenantContext> {
    const query = Membership.findOne({
      organizationId: selector.organizationId,
      userId: selector.actor.user.id,
      status: 'ACTIVE',
    }).lean();
    if (transaction) query.setOptions(transaction.options());
    else query.maxTimeMS(tenantOperationLimitMs);
    const membership = await query;
    if (!membership) throw organizationMissing();
    return { ...selector, membershipId: membership._id.toString(), role: membership.role };
  }

  function transaction<T>(actor: Identity, work: (transaction: TenantTransaction) => Promise<T>) {
    return runTenantTransaction(connection.getClient(), work, (maxTimeMS) =>
      assertActive(actor, maxTimeMS),
    );
  }

  // First operation acquires a real write conflict point for all writes in this tenant.
  // The transaction retries from a fresh snapshot after a competing role or invitation change.
  async function write<T>(selector: TenantSelector, work: (tx: TenantTransaction) => Promise<T>) {
    return transaction(selector.actor, async (tx) => {
      const locked = await Organization.updateOne(
        { _id: selector.organizationId },
        { $inc: { revision: 1 } },
        { ...tx.options(), timestamps: false },
      );
      if (!locked.matchedCount) throw organizationMissing();
      return work(tx);
    });
  }

  async function writeAs<T>(
    ctx: TenantContext,
    permission: Permission,
    work: (tx: TenantTransaction, current: TenantContext) => Promise<T>,
  ) {
    // Reject obviously disallowed requests before acquiring the organization's lock.
    requirePermission(ctx.role, permission);
    return write(ctx, async (tx) => {
      const current = await authorize(ctx, tx);
      requirePermission(current.role, permission);
      return work(tx, current);
    });
  }

  async function audit(
    tx: TenantTransaction,
    selector: TenantSelector,
    action: AuditAction,
    targetId: string,
  ) {
    await AuditEvent.insertMany(
      [
        {
          organizationId: selector.organizationId,
          actorId: selector.actor.user.id,
          action,
          targetId,
          timestamp: new Date(),
          requestId: selector.requestId,
        },
      ],
      tx.options(),
    );
  }

  return { authorize, transaction, write, writeAs, audit };
}
export type TenantScope = ReturnType<typeof createTenantScope>;
