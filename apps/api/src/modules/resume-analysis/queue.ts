import { randomUUID } from 'node:crypto';
import type { ResumeAnalysisError, ResumeAnalysisResult } from '@talentflow/shared';
import { leaseMs, maxAttempts } from './config.js';
import { canRetryAnalysis } from './errors.js';
import type { AnalysisModels } from './models.js';

const timeLimit = 2000;
const write = { maxTimeMS: timeLimit, writeConcern: { w: 'majority' as const } };
export function analysisQueue({ AnalysisJob, AnalysisQuota }: AnalysisModels) {
  async function claim(now = new Date()) {
    // A worker that died on its final attempt leaves a terminal failure when its lease expires.
    await AnalysisJob.updateOne(
      { status: 'PROCESSING', leaseUntil: { $lte: now }, attempts: { $gte: maxAttempts } },
      {
        $set: { status: 'FAILED', error: 'LEASE_EXHAUSTED' },
        $unset: { leaseToken: 1, leaseUntil: 1 },
        $inc: { revision: 1 },
      },
      write,
    );
    const update = {
      $set: {
        status: 'PROCESSING' as const,
        leaseToken: randomUUID(),
        leaseUntil: new Date(now.valueOf() + leaseMs),
      },
      $unset: { error: 1 },
      $inc: { attempts: 1, revision: 1 },
    };
    const options = { ...write, returnDocument: 'after' as const };
    // Recover expired work first, using the dedicated lease index.
    return (
      (await AnalysisJob.findOneAndUpdate(
        { status: 'PROCESSING', leaseUntil: { $lte: now }, attempts: { $lt: maxAttempts } },
        update,
        { ...options, sort: { leaseUntil: 1, _id: 1 } },
      ).lean()) ??
      AnalysisJob.findOneAndUpdate(
        { status: 'QUEUED', availableAt: { $lte: now }, attempts: { $lt: maxAttempts } },
        update,
        { ...options, sort: { availableAt: 1, _id: 1 } },
      ).lean()
    );
  }
  async function finish(
    job: NonNullable<Awaited<ReturnType<typeof claim>>>,
    outcome:
      { result: ResumeAnalysisResult } | { error: ResumeAnalysisError } | { superseded: true },
    now = new Date(),
  ) {
    if (!job.leaseToken) return false;
    const change =
      'result' in outcome
        ? { status: 'SUCCEEDED', result: outcome.result }
        : 'superseded' in outcome
          ? { status: 'SUPERSEDED' }
          : canRetryAnalysis(outcome.error) &&
              outcome.error !== 'PROVIDER_LIMIT' &&
              job.attempts < maxAttempts
            ? {
                status: 'QUEUED',
                error: outcome.error,
                availableAt: new Date(now.valueOf() + 5000 * 2 ** (job.attempts - 1)),
              }
            : { status: 'FAILED', error: outcome.error };
    const updated = await AnalysisJob.updateOne(
      {
        _id: job._id,
        organizationId: job.organizationId,
        applicationId: job.applicationId,
        resumeId: job.resumeId,
        revision: job.revision,
        status: 'PROCESSING',
        leaseToken: job.leaseToken,
        leaseUntil: { $gt: now },
      },
      { $set: change, $unset: { leaseToken: 1, leaseUntil: 1 }, $inc: { revision: 1 } },
      write,
    );
    return updated.modifiedCount === 1;
  }
  async function reserveGeminiRequest(limit: number, now = new Date()) {
    const key = 'gemini:' + now.toISOString().slice(0, 10);
    try {
      await AnalysisQuota.updateOne(
        { _id: key },
        {
          $setOnInsert: { requests: 0, expiresAt: new Date(now.valueOf() + 72 * 3600_000) },
        },
        { ...write, upsert: true },
      );
    } catch (error) {
      if (!(typeof error === 'object' && error && 'code' in error && error.code === 11000))
        throw error;
    }
    const claimed = await AnalysisQuota.updateOne(
      { _id: key, requests: { $lt: limit } },
      { $inc: { requests: 1 } },
      write,
    );
    return claimed.modifiedCount === 1;
  }
  return { claim, finish, reserveGeminiRequest };
}
export type AnalysisQueue = ReturnType<typeof analysisQueue>;
export type ClaimedAnalysis = NonNullable<Awaited<ReturnType<AnalysisQueue['claim']>>>;
