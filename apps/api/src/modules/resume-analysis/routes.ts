import { Router, type Response } from 'express';
import {
  organizationIdSchema,
  resumeAnalysisAction,
  resumeAnalysisVersionAction,
  resumeAnalysisView,
} from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import { send } from '../../lib/api-response.js';
import { validate } from '../auth/validation.js';
import type { CandidateModels } from '../candidates/models.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext, TenantScope } from '../organizations/scope.js';
import { tenantOperationLimitMs, type TenantTransaction } from '../organizations/transaction.js';
import { analysisEngineVersion, maxManualRetries } from './config.js';
import { canRetryAnalysis } from './errors.js';
import type { AnalysisModels } from './models.js';

const missing = () => new AppError(404, 'RECRUITMENT_NOT_FOUND', 'Recruitment resource not found.');
const conflict = () =>
  new AppError(409, 'ANALYSIS_CHANGED', 'The resume analysis changed. Reload before continuing.');
const disabled = () =>
  new AppError(403, 'ANALYSIS_DISABLED', 'Resume analysis is unavailable in this environment.');

export function analysisRouter(
  models: AnalysisModels | undefined,
  candidates: CandidateModels,
  scope: TenantScope,
  context: (res: Response) => TenantContext,
  production: boolean,
) {
  const router = Router();
  const path = '/applications/:applicationId/resume-analysis';
  router.use(path, (_req, res, next) => {
    requirePermission(context(res).role, 'candidate:manage');
    if (!models || production) throw disabled();
    next();
  });

  async function key(
    ctx: TenantContext,
    applicationId: string,
    tx?: TenantTransaction,
    expected?: string,
  ) {
    const organizationId = ctx.organizationId;
    const options = tx?.options() ?? { maxTimeMS: tenantOperationLimitMs };
    const application = await candidates.Application.findOne({ organizationId, _id: applicationId })
      .select('resumeId')
      .setOptions(options)
      .lean();
    if (!application) throw missing();
    if (!application.resumeId)
      throw new AppError(404, 'ANALYSIS_NO_RESUME', 'Attach a PDF resume to start analysis.');
    if (expected && application.resumeId.toString() !== expected) throw conflict();
    const resume = await candidates.Resume.exists({
      _id: application.resumeId,
      organizationId,
      applicationId,
    }).setOptions(options);
    if (!resume) throw missing();
    return {
      organizationId,
      applicationId,
      resumeId: application.resumeId,
      engineVersion: analysisEngineVersion,
    };
  }

  type Job = Awaited<ReturnType<AnalysisModels['AnalysisJob']['findOne']>>;
  function view(ids: Awaited<ReturnType<typeof key>>, row: Job | null) {
    return resumeAnalysisView.parse({
      applicationId: ids.applicationId,
      resumeId: ids.resumeId.toString(),
      job: row && {
        status: row.status,
        revision: row.revision,
        engineVersion: row.engineVersion,
        updatedAt: row.updatedAt.toISOString(),
        result: row.status === 'SUCCEEDED' ? row.result : null,
        error: row.status === 'FAILED' ? (row.error ?? null) : null,
        canRetry:
          row.status === 'FAILED' &&
          row.manualRetries < maxManualRetries &&
          canRetryAnalysis(row.error),
        reviewed:
          row.reviewedAt && row.reviewedBy
            ? { by: row.reviewedBy.toString(), at: row.reviewedAt.toISOString() }
            : null,
      },
    });
  }
  router.get(path, async (req, res) => {
    const ids = await key(context(res), validate(organizationIdSchema, req.params.applicationId));
    const row = await models!.AnalysisJob.findOne(ids).maxTimeMS(tenantOperationLimitMs);
    send(res, view(ids, row));
  });
  router.post(path, async (req, res) => {
    const application = validate(organizationIdSchema, req.params.applicationId);
    const { resumeId } = validate(resumeAnalysisAction, req.body);
    const ctx = context(res);
    const result = await scope.writeAs(ctx, 'candidate:manage', async (tx) => {
      const ids = await key(ctx, application, tx, resumeId);
      const existing = await models!.AnalysisJob.findOne(ids).setOptions(tx.options());
      if (existing) return view(ids, existing);
      const pending = await models!.AnalysisJob.countDocuments({
        organizationId: ctx.organizationId,
        status: { $in: ['QUEUED', 'PROCESSING'] },
      })
        .limit(30)
        .setOptions(tx.options());
      if (pending >= 30)
        throw new AppError(
          429,
          'ANALYSIS_QUEUE_FULL',
          'This workspace has reached its pending analysis limit.',
        );
      const [row] = await models!.AnalysisJob.insertMany(
        [{ ...ids, status: 'QUEUED', availableAt: new Date() }],
        tx.options(),
      );
      await scope.audit(tx, ctx, 'RESUME_ANALYSIS_QUEUED', application);
      return view(ids, row!);
    });
    send(res, result, 202);
  });

  for (const action of ['retry', 'review'] as const) {
    router.post(path + '/' + action, async (req, res) => {
      const application = validate(organizationIdSchema, req.params.applicationId);
      const { resumeId, revision } = validate(resumeAnalysisVersionAction, req.body);
      const ctx = context(res);
      const result = await scope.writeAs(ctx, 'candidate:manage', async (tx) => {
        const ids = await key(ctx, application, tx, resumeId);
        const match = { ...ids, revision };
        const row = await models!.AnalysisJob.findOne(match).setOptions(tx.options());
        if (!row) throw conflict();
        const retry = action === 'retry';
        if (
          retry
            ? row.status !== 'FAILED' ||
              row.manualRetries >= maxManualRetries ||
              !canRetryAnalysis(row.error)
            : row.status !== 'SUCCEEDED' || !!row.reviewedAt
        )
          throw conflict();
        const update = retry
          ? {
              $set: { status: 'QUEUED', availableAt: new Date(), attempts: 0 },
              $unset: { error: 1 },
              $inc: { manualRetries: 1, revision: 1 },
            }
          : {
              $set: { reviewedAt: new Date(), reviewedBy: ctx.actor.user.id },
              $inc: { revision: 1 },
            };
        const changed = await models!.AnalysisJob.findOneAndUpdate(match, update, {
          ...tx.options(),
          returnDocument: 'after',
        });
        if (!changed) throw conflict();
        await scope.audit(
          tx,
          ctx,
          retry ? 'RESUME_ANALYSIS_RETRIED' : 'RESUME_ANALYSIS_REVIEWED',
          application,
        );
        return view(ids, changed);
      });
      send(res, result, action === 'retry' ? 202 : 200);
    });
  }
  return router;
}
