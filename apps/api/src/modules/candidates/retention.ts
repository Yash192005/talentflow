import type { Connection } from 'mongoose';
import { runTenantTransaction } from '../organizations/transaction.js';
import type { CandidateModels } from './models.js';
import type { ResumeStorage } from './storage.js';

export async function purgeExpiredResumes(
  connection: Connection,
  { Resume, Application }: CandidateModels,
  storage: ResumeStorage,
  signal: AbortSignal,
  now = new Date(),
) {
  const expired = { storageClass: 'S3' as const, expiresAt: { $lte: now } };
  const batch = await Resume.find({
    ...expired,
    $or: [{ purgeRetryAt: { $exists: false } }, { purgeRetryAt: { $lte: now } }],
  })
    .select('_id key applicationId organizationId')
    .sort({ expiresAt: 1, _id: 1 })
    .limit(12)
    .maxTimeMS(2000)
    .lean();
  let removed = 0,
    failures = 0;
  for (const row of batch) {
    if (signal.aborted) break;
    const filter = { ...expired, organizationId: row.organizationId, _id: row._id };
    try {
      // Expired objects are already unreadable. Delete by stable key, then atomically detach metadata.
      await storage.remove(row.key);
      await runTenantTransaction(
        connection.getClient(),
        async (tx) => {
          if (!(await Resume.deleteOne(filter, tx.options())).deletedCount) return;
          await Application.updateOne(
            {
              organizationId: row.organizationId,
              _id: row.applicationId,
              resumeId: row._id,
            },
            { $unset: { resumeId: 1 }, $inc: { version: 1 } },
            tx.options(),
          );
        },
        async () => undefined,
      );
      removed++;
    } catch {
      failures++;
      await Resume.updateOne(
        filter,
        { $set: { purgeRetryAt: new Date(now.getTime() + 300_000) } },
        { maxTimeMS: 2000 },
      );
    }
  }
  return { removed, failures };
}
