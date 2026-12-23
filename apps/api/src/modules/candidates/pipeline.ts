import { Types } from 'mongoose';
import {
  jobPipelineView,
  pipelineApplicationView,
  recruiterNoteView,
  recruitmentStages,
  stageEventView,
  terminalRecruitmentStages,
  type NoteCreateInput,
  type NoteUpdateInput,
  type PipelineListQuery,
  type PipelinePageQuery,
  type RecruitmentStage,
  type StageTransitionInput,
} from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import type { JobModels } from '../jobs/models.js';
import { jobPage } from '../jobs/pagination.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext, TenantScope } from '../organizations/scope.js';
import {
  tenantOperationLimitMs as readLimit,
  type TenantTransaction,
} from '../organizations/transaction.js';
import type { CandidateModels } from './models.js';

const advance: Partial<Record<RecruitmentStage, RecruitmentStage>> = {
  SUBMITTED: 'SCREENING',
  SCREENING: 'SHORTLISTED',
  SHORTLISTED: 'INTERVIEW',
  INTERVIEW: 'OFFER',
  OFFER: 'HIRED',
};
const reopen: Partial<Record<RecruitmentStage, RecruitmentStage>> = {
  SHORTLISTED: 'SCREENING',
  INTERVIEW: 'SHORTLISTED',
  OFFER: 'INTERVIEW',
};
const terminal = (stage: RecruitmentStage) => terminalRecruitmentStages.includes(stage);
const missing = () => new AppError(404, 'RECRUITMENT_NOT_FOUND', 'Recruitment resource not found.');
const conflict = () =>
  new AppError(409, 'VERSION_CONFLICT', 'The record changed. Reload before editing.');
const terminalError = () =>
  new AppError(409, 'APPLICATION_TERMINAL', 'Terminal applications cannot be changed.');
const closed = () =>
  new AppError(409, 'JOB_CLOSED', 'Closed jobs are read-only for pipeline operations.');
const scopedId = (ctx: TenantContext, id: string) => ({
  organizationId: ctx.organizationId,
  _id: id,
});
const related = (ctx: TenantContext, id: string) => ({
  organizationId: ctx.organizationId,
  applicationId: id,
});
function requireRow<T>(row: T | null): T {
  if (!row) throw missing();
  return row;
}
function guardVersion(actual: number, wanted: number) {
  if (actual !== wanted || wanted === Number.MAX_SAFE_INTEGER) throw conflict();
}
function validateTransition(
  from: RecruitmentStage,
  { status: to, reason }: StageTransitionInput,
  jobStatus: string,
) {
  if (terminal(from)) throw terminalError();
  const forward = advance[from] === to;
  const backward = reopen[from] === to;
  const disposition = to === 'REJECTED' || to === 'WITHDRAWN';
  if (!forward && !backward && !disposition)
    throw new AppError(
      409,
      'INVALID_STAGE_TRANSITION',
      'The application cannot move between those stages.',
    );
  if ((backward || disposition) && !reason)
    throw new AppError(400, 'STAGE_REASON_REQUIRED', 'A reason is required for this stage change.');
  if ((forward || backward) && jobStatus !== 'PUBLISHED')
    throw new AppError(
      409,
      'JOB_NOT_PUBLISHED',
      'Publish or resume the job before moving candidates between active stages.',
    );
}

type PipelineRow = {
  _id: Types.ObjectId;
  candidateId: Types.ObjectId;
  jobId: Types.ObjectId;
  source: 'MANUAL' | 'PUBLIC';
  status: RecruitmentStage;
  version: number;
  submittedAt: Date;
  updatedAt: Date;
};
function applicationView(row: PipelineRow) {
  return pipelineApplicationView.parse({
    id: String(row._id),
    candidateId: String(row.candidateId),
    jobId: String(row.jobId),
    source: row.source,
    status: row.status,
    version: row.version,
    submittedAt: row.submittedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
type EventRow = Pick<
  ReturnType<CandidateModels['StageEvent']['hydrate']>,
  | '_id'
  | 'applicationId'
  | 'actorId'
  | 'from'
  | 'to'
  | 'reason'
  | 'applicationVersion'
  | 'createdAt'
>;
function eventView(row: EventRow) {
  return stageEventView.parse({
    id: String(row._id),
    applicationId: String(row.applicationId),
    actorId: String(row.actorId),
    from: row.from,
    to: row.to,
    reason: row.reason ?? null,
    applicationVersion: row.applicationVersion,
    createdAt: row.createdAt.toISOString(),
  });
}
type NoteRow = Pick<
  ReturnType<CandidateModels['Note']['hydrate']>,
  '_id' | 'applicationId' | 'authorId' | 'body' | 'version' | 'createdAt' | 'updatedAt'
>;
function noteView(row: NoteRow) {
  return recruiterNoteView.parse({
    id: String(row._id),
    applicationId: String(row.applicationId),
    authorId: String(row.authorId),
    body: row.body,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
export function createPipelineService(
  { Application, StageEvent, Note }: CandidateModels,
  { Job }: JobModels,
  scope: TenantScope,
) {
  const access = (ctx: TenantContext) => requirePermission(ctx.role, 'candidate:manage');
  const write = <T>(ctx: TenantContext, work: (tx: TenantTransaction) => Promise<T>) =>
    scope.writeAs(ctx, 'candidate:manage', work);
  async function editable(ctx: TenantContext, id: string, tx: TenantTransaction) {
    const row = requireRow(
      await Application.findOne(scopedId(ctx, id)).setOptions(tx.options()).lean(),
    );
    if (terminal(row.status)) throw terminalError();
    const job = requireRow(
      await Job.findOne(scopedId(ctx, String(row.jobId)))
        .select('status')
        .setOptions(tx.options())
        .lean(),
    );
    if (job.status === 'CLOSED') throw closed();
    return { row, jobStatus: job.status };
  }
  const applicationExists = async (ctx: TenantContext, id: string) =>
    requireRow(await Application.exists(scopedId(ctx, id)).maxTimeMS(readLimit));
  return {
    async list(ctx: TenantContext, jobId: string, query: PipelineListQuery) {
      access(ctx);
      requireRow(await Job.exists(scopedId(ctx, jobId)).maxTimeMS(readLimit));
      const page = jobPage({
        ...query,
        sort: 'submittedAt',
        tie: '_id',
        order: 'desc',
        scope: ['job-pipeline', ctx.organizationId, jobId, query.status],
      });
      const cursor = page.position;
      const filter = {
        ...(query.status ? { status: query.status } : {}),
        ...(cursor
          ? {
              $or: [
                { submittedAt: { $lt: cursor.key } },
                { submittedAt: cursor.key, _id: { $lt: new Types.ObjectId(cursor.tie) } },
              ],
            }
          : {}),
      };
      // One snapshot aggregation yields counts for the entire job and the selected page.
      const [result] = await Application.aggregate<{
        counts: { _id: RecruitmentStage; count: number }[];
        items: PipelineRow[];
      }>([
        {
          $match: {
            organizationId: new Types.ObjectId(ctx.organizationId),
            jobId: new Types.ObjectId(jobId),
          },
        },
        { $sort: { submittedAt: -1, _id: -1 } },
        {
          $facet: {
            counts: [{ $group: { _id: '$status', count: { $sum: 1 } } }],
            items: [
              { $match: filter },
              { $limit: page.size },
              {
                $project: {
                  candidateId: 1,
                  jobId: 1,
                  source: 1,
                  status: 1,
                  version: 1,
                  submittedAt: 1,
                  updatedAt: 1,
                },
              },
            ],
          },
        },
      ])
        .read('primary')
        .readConcern('snapshot')
        .option({ maxTimeMS: readLimit });
      const counts = Object.fromEntries(recruitmentStages.map((stage) => [stage, 0]));
      for (const { _id, count } of result?.counts ?? []) counts[_id] = count;
      return jobPipelineView.parse({
        ...page.result(
          result?.items ?? [],
          (row) => ({ key: row.submittedAt, tie: String(row._id) }),
          applicationView,
        ),
        counts,
      });
    },
    async transition(ctx: TenantContext, id: string, input: StageTransitionInput) {
      return write(ctx, async (tx) => {
        const { row, jobStatus } = await editable(ctx, id, tx);
        guardVersion(row.version, input.version);
        validateTransition(row.status, input, jobStatus);
        const updated = await Application.findOneAndUpdate(
          { ...scopedId(ctx, id), status: row.status, version: input.version },
          { $set: { status: input.status }, $inc: { version: 1 } },
          { ...tx.options(), returnDocument: 'after' },
        ).lean();
        if (!updated) throw conflict();
        const [event] = await StageEvent.insertMany(
          [
            {
              ...related(ctx, id),
              actorId: ctx.actor.user.id,
              from: row.status,
              to: updated.status,
              reason: input.reason,
              applicationVersion: updated.version,
              createdAt: new Date(),
            },
          ],
          tx.options(),
        );
        await scope.audit(tx, ctx, 'APPLICATION_STAGE_CHANGED', id);
        return { application: applicationView(updated), event: eventView(event!) };
      });
    },
    async history(ctx: TenantContext, id: string, query: PipelinePageQuery) {
      access(ctx);
      await applicationExists(ctx, id);
      const page = jobPage({
        ...query,
        sort: 'createdAt',
        tie: '_id',
        order: 'desc',
        scope: ['stage-history', ctx.organizationId, id],
      });
      const rows = await StageEvent.find({ ...related(ctx, id), ...page.condition })
        .sort(page.sort)
        .limit(page.size)
        .maxTimeMS(readLimit)
        .lean();
      return page.result(rows, (row) => ({ key: row.createdAt, tie: String(row._id) }), eventView);
    },
    async notes(ctx: TenantContext, id: string, query: PipelinePageQuery) {
      access(ctx);
      await applicationExists(ctx, id);
      const page = jobPage({
        ...query,
        sort: 'createdAt',
        tie: '_id',
        order: 'desc',
        scope: ['recruiter-notes', ctx.organizationId, id],
      });
      const rows = await Note.find({ ...related(ctx, id), ...page.condition })
        .sort(page.sort)
        .limit(page.size)
        .maxTimeMS(readLimit)
        .lean();
      return page.result(rows, (row) => ({ key: row.createdAt, tie: String(row._id) }), noteView);
    },
    async createNote(ctx: TenantContext, id: string, input: NoteCreateInput) {
      return write(ctx, async (tx) => {
        await editable(ctx, id, tx);
        const [note] = await Note.insertMany(
          [{ ...related(ctx, id), authorId: ctx.actor.user.id, body: input.body }],
          tx.options(),
        );
        await scope.audit(tx, ctx, 'RECRUITER_NOTE_CREATED', String(note!._id));
        return noteView(note!);
      });
    },
    async updateNote(ctx: TenantContext, id: string, noteId: string, input: NoteUpdateInput) {
      return write(ctx, async (tx) => {
        await editable(ctx, id, tx);
        const key = { ...related(ctx, id), _id: noteId };
        const note = requireRow(await Note.findOne(key).setOptions(tx.options()).lean());
        if (String(note.authorId) !== ctx.actor.user.id)
          throw new AppError(403, 'NOTE_AUTHOR_REQUIRED', 'Only the author may edit this note.');
        guardVersion(note.version, input.version);
        const updated = await Note.findOneAndUpdate(
          { ...key, authorId: ctx.actor.user.id, version: input.version },
          { $set: { body: input.body }, $inc: { version: 1 } },
          { ...tx.options(), returnDocument: 'after' },
        ).lean();
        if (!updated) throw conflict();
        await scope.audit(tx, ctx, 'RECRUITER_NOTE_UPDATED', noteId);
        return noteView(updated);
      });
    },
  };
}
