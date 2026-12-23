import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { mongo, type ClientSession } from 'mongoose';
import { AppError } from '../../lib/app-error.js';

const maxAttempts = 3;
export const tenantOperationLimitMs = 2000;
export const transactionBudgetMs = 8000;

const deadlineError = () =>
  new AppError(
    503,
    'TENANT_TRANSACTION_DEADLINE',
    'The change timed out before commit. No changes were committed.',
  );
const unknownOutcome = () =>
  new AppError(
    503,
    'TENANT_COMMIT_UNKNOWN',
    'The change may have been applied. Check the workspace before submitting again.',
  );

export interface TenantTransaction {
  options(): { session: ClientSession; maxTimeMS: number };
}

export async function runTenantTransaction<T>(
  client: Pick<mongo.MongoClient, 'startSession'>,
  work: (transaction: TenantTransaction) => Promise<T>,
  beforeCommit: (maxTimeMS: () => number) => Promise<void>,
  budgetMs = transactionBudgetMs,
): Promise<T> {
  const deadline = performance.now() + budgetMs;
  const commitLimitMs = Math.max(1, Math.min(1500, Math.floor(budgetMs / 4)));
  const remaining = () => {
    const ms = Math.floor(deadline - commitLimitMs - performance.now());
    if (ms < 1) throw deadlineError();
    return Math.min(tenantOperationLimitMs, ms);
  };

  const session = client.startSession();
  try {
    for (let attempt = 1; ; attempt++) {
      remaining();
      session.startTransaction({
        readPreference: 'primary',
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority', wtimeoutMS: commitLimitMs },
        maxCommitTimeMS: commitLimitMs,
      });

      let value: T;
      try {
        value = await work({ options: () => ({ session, maxTimeMS: remaining() }) });
        await beforeCommit(remaining);
        remaining();
      } catch (error) {
        if (session.inTransaction()) await session.abortTransaction();
        if (error instanceof mongo.MongoServerError && error.code === 20)
          throw new AppError(
            503,
            'TENANT_TRANSACTIONS_REQUIRED',
            'Organization writes require a transaction-capable database.',
          );
        if (error instanceof mongo.MongoServerError && error.code === 50) throw deadlineError();
        if (!(
          error instanceof mongo.MongoError && error.hasErrorLabel('TransientTransactionError')
        ))
          throw error;
        remaining();
        if (attempt === maxAttempts)
          throw new AppError(
            503,
            'TENANT_TRANSACTION_RETRIES_EXHAUSTED',
            'The change was interrupted before commit. No changes were committed.',
          );
        await delay(attempt * 50);
        continue;
      }

      // After commit is handed to the driver, a missing acknowledgement cannot prove rollback.
      // Leave the original transaction body alone, even when the error is labeled transient.
      try {
        await session.commitTransaction();
      } catch {
        throw unknownOutcome();
      }
      return value;
    }
  } finally {
    await session.endSession();
  }
}
