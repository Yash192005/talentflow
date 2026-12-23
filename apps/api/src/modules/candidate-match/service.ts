import { createHash } from 'node:crypto';
import {
  candidateMatchView,
  jobContentSchema,
  matchCoverage,
  resumeAnalysisResult,
  type CandidateMatchView,
  type MatchCoverage,
  type MatchInput,
} from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import type { CandidateModels } from '../candidates/models.js';
import type { JobModels } from '../jobs/models.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext, TenantScope } from '../organizations/scope.js';
import type { TenantTransaction } from '../organizations/transaction.js';
import { analysisEngineVersion } from '../resume-analysis/config.js';
import type { AnalysisModels } from '../resume-analysis/models.js';
import { matchAlgorithmVersion, matchCandidate } from './engine.js';

const missing = () => new AppError(404, 'RECRUITMENT_NOT_FOUND', 'Recruitment resource not found.');
const changed = () =>
  new AppError(
    409,
    'MATCH_CHANGED',
    'Matching inputs or the saved review changed. Refresh before continuing.',
  );
const permitted = (ctx: TenantContext) => requirePermission(ctx.role, 'candidate:manage');
function source(result: unknown) {
  const parsed = resumeAnalysisResult.safeParse(result);
  if (!parsed.success) return null;
  return {
    evidence: parsed.data,
    evidenceDigest: createHash('sha256').update(JSON.stringify(parsed.data)).digest('hex'),
  };
}

export function candidateMatchService(
  { CandidateMatch, AnalysisJob }: AnalysisModels,
  { Application }: CandidateModels,
  { Job }: JobModels,
  scope: TenantScope,
) {
  async function current(ctx: TenantContext, applicationId: string, tx: TenantTransaction) {
    const organizationId = ctx.organizationId;
    const application = await Application.findOne({ organizationId, _id: applicationId })
      .select('resumeId jobId')
      .setOptions(tx.options())
      .lean();
    if (!application) throw missing();
    const job = await Job.findOne({ organizationId, _id: application.jobId })
      .select('version content')
      .setOptions(tx.options())
      .lean();
    if (!job) throw missing();
    const analysis =
      application.resumeId &&
      (await AnalysisJob.findOne({
        organizationId,
        applicationId,
        resumeId: application.resumeId,
        engineVersion: analysisEngineVersion,
        status: 'SUCCEEDED',
      })
        .select('result createdAt')
        .setOptions(tx.options())
        .lean());
    const parsed = analysis && source(analysis.result);
    if (!analysis || !parsed || !application.resumeId) return null;
    const input = {
      jobId: String(job._id),
      jobVersion: job.version,
      resumeId: String(application.resumeId),
      analysisId: String(analysis._id),
      evidenceDigest: parsed.evidenceDigest,
      algorithmVersion: matchAlgorithmVersion,
    } satisfies MatchInput;
    return { input, evidence: parsed.evidence, content: job.content, asOf: analysis.createdAt };
  }
  type Row = Awaited<ReturnType<typeof CandidateMatch.findOne>>;
  const saved = (row: NonNullable<Row>) => ({
    ...row.output,
    id: String(row._id),
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    reviewed:
      row.reviewedAt && row.reviewedBy
        ? { by: String(row.reviewedBy), at: row.reviewedAt.toISOString() }
        : null,
  });
  function view(
    applicationId: string,
    status: CandidateMatchView['status'],
    input: MatchInput | null,
    row?: NonNullable<Row>,
  ) {
    return candidateMatchView.parse({
      applicationId,
      status,
      input,
      result: row ? saved(row) : null,
    });
  }
  function assertInput(actual: MatchInput | undefined, expected: MatchInput) {
    if (
      !actual ||
      (Object.keys(actual) as (keyof MatchInput)[]).some((key) => actual[key] !== expected[key])
    )
      throw changed();
  }

  return {
    get(ctx: TenantContext, applicationId: string) {
      permitted(ctx);
      return scope.transaction(ctx.actor, async (tx) => {
        const active = await current(ctx, applicationId, tx);
        const filter = { organizationId: ctx.organizationId, applicationId };
        const match =
          active &&
          (await CandidateMatch.findOne({ ...filter, ...active.input }).setOptions(tx.options()));
        if (active && match) return view(applicationId, 'CURRENT', active.input, match);
        const history = await CandidateMatch.exists(filter).setOptions(tx.options());
        return view(
          applicationId,
          history ? 'STALE' : active ? 'READY' : 'NEEDS_ANALYSIS',
          active?.input ?? null,
        );
      });
    },
    create(ctx: TenantContext, applicationId: string, input: MatchInput) {
      return scope.writeAs(ctx, 'candidate:manage', async (tx) => {
        const active = await current(ctx, applicationId, tx);
        assertInput(active?.input, input);
        const key = { organizationId: ctx.organizationId, applicationId, ...input };
        const existing = await CandidateMatch.findOne(key).setOptions(tx.options());
        if (existing) return view(applicationId, 'CURRENT', input, existing);
        const [row] = await CandidateMatch.insertMany(
          [
            {
              ...key,
              output: matchCandidate(
                jobContentSchema.parse(active!.content),
                active!.evidence,
                active!.asOf,
              ),
            },
          ],
          tx.options(),
        );
        await scope.audit(tx, ctx, 'CANDIDATE_MATCH_CREATED', applicationId);
        return view(applicationId, 'CURRENT', input, row!);
      });
    },
    review(
      ctx: TenantContext,
      applicationId: string,
      input: MatchInput & { matchId: string; revision: number },
    ) {
      return scope.writeAs(ctx, 'candidate:manage', async (tx) => {
        const { matchId, revision, ...expected } = input;
        const active = await current(ctx, applicationId, tx);
        assertInput(active?.input, expected);
        const row = await CandidateMatch.findOneAndUpdate(
          {
            organizationId: ctx.organizationId,
            applicationId,
            ...expected,
            _id: matchId,
            revision,
            reviewedAt: null,
          },
          {
            $set: { reviewedBy: ctx.actor.user.id, reviewedAt: new Date() },
            $inc: { revision: 1 },
          },
          { ...tx.options(), returnDocument: 'after' },
        );
        if (!row) throw changed();
        await scope.audit(tx, ctx, 'CANDIDATE_MATCH_REVIEWED', applicationId);
        return view(applicationId, 'CURRENT', expected, row);
      });
    },
    async coverage(ctx: TenantContext, jobId: string, applicationIds: string[]) {
      permitted(ctx);
      if (!applicationIds.length) return new Map<string, MatchCoverage>();
      return scope.transaction(ctx.actor, async (tx) => {
        const coverage = new Map<string, MatchCoverage>();
        const organizationId = ctx.organizationId;
        const job = await Job.findOne({ organizationId, _id: jobId })
          .select('version')
          .setOptions(tx.options())
          .lean();
        if (!job) throw missing();
        const prefix = {
          organizationId,
          jobId,
          jobVersion: job.version,
          algorithmVersion: matchAlgorithmVersion,
          applicationId: { $in: applicationIds },
        };
        if (!(await CandidateMatch.exists(prefix).setOptions(tx.options()))) return coverage;
        const applications = await Application.find({
          organizationId,
          jobId,
          _id: { $in: applicationIds },
        })
          .select('resumeId')
          .setOptions(tx.options())
          .lean();
        const resumes = new Map(applications.map((row) => [String(row._id), String(row.resumeId)]));
        const analyses = await AnalysisJob.find({
          organizationId,
          applicationId: { $in: applicationIds },
          engineVersion: analysisEngineVersion,
          status: 'SUCCEEDED',
          resumeId: { $in: applications.flatMap((row) => (row.resumeId ? [row.resumeId] : [])) },
        })
          .select('result resumeId applicationId')
          .setOptions(tx.options())
          .lean();
        const active = analyses.flatMap((row) => {
          const parsed = source(row.result);
          return parsed && resumes.get(String(row.applicationId)) === String(row.resumeId)
            ? [
                {
                  applicationId: row.applicationId,
                  resumeId: row.resumeId,
                  analysisId: row._id,
                  evidenceDigest: parsed.evidenceDigest,
                },
              ]
            : [];
        });
        if (!active.length) return coverage;
        const matches = await CandidateMatch.find({ ...prefix, $or: active })
          .select('applicationId output.coverage')
          .limit(applicationIds.length)
          .setOptions(tx.options())
          .lean();
        for (const row of matches) {
          const parsed = matchCoverage.safeParse(row.output.coverage);
          if (parsed.success) coverage.set(String(row.applicationId), parsed.data);
        }
        return coverage;
      });
    },
  };
}
export type CandidateMatchService = ReturnType<typeof candidateMatchService>;
