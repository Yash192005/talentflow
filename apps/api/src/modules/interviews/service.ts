import {
  interviewView,
  interviewHistoryView,
  interviewFeedbackView,
  terminalRecruitmentStages,
  type InterviewCalendar,
  type InterviewCreate,
  type InterviewFeedback,
  type InterviewPage,
  type InterviewReschedule,
  type InterviewTransition,
  type FeedbackInput,
  type AuditAction,
} from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import type { AuthModels } from '../auth/models.js';
import type { CandidateModels } from '../candidates/models.js';
import type { JobModels } from '../jobs/models.js';
import { jobPage } from '../jobs/pagination.js';
import type { OrganizationModels } from '../organizations/models.js';
import { requirePermission, type Permission } from '../organizations/policy.js';
import type { TenantContext, TenantScope } from '../organizations/scope.js';
import { tenantOperationLimitMs, type TenantTransaction } from '../organizations/transaction.js';
import type { InterviewModels } from './models.js';

const permission = 'candidate:manage' as const;
export const interviewerRoles = ['OWNER', 'ADMIN', 'RECRUITER'] as const;
const access = (ctx: TenantContext) => requirePermission(ctx.role, permission satisfies Permission);
const missing = () =>
  new AppError(404, 'INTERVIEW_NOT_FOUND', 'Interview or related application not found.');
const stale = () =>
  new AppError(409, 'INTERVIEW_VERSION_CHANGED', 'This record changed. Refresh before saving.');
const closed = () =>
  new AppError(
    409,
    'INTERVIEW_NOT_SCHEDULABLE',
    'A closed job or final application cannot be scheduled.',
  );
const options = (tx?: TenantTransaction) => tx?.options() ?? { maxTimeMS: tenantOperationLimitMs };
const position = (row: { _id: unknown }, date: Date) => ({ key: date, tie: String(row._id) });
const applicationKey = (ctx: TenantContext, applicationId: string) => ({
  organizationId: ctx.organizationId,
  _id: applicationId,
});

type Period = { startAt: Date; endAt: Date; timeZone: string };
type Conversation = Pick<
  InterviewCreate,
  'type' | 'location' | 'meetingLink' | 'interviewerIds' | 'startAt' | 'endAt' | 'timeZone'
>;
type FeedbackRow = Omit<
  InterviewFeedback,
  'id' | 'interviewId' | 'authorId' | 'createdAt' | 'updatedAt' | 'criteria'
> & {
  _id: unknown;
  interviewId: unknown;
  authorId: unknown;
  createdAt: Date;
  updatedAt: Date;
  criteria: unknown;
};
const snapshot = (value: Period) => ({
  startAt: value.startAt.toISOString(),
  endAt: value.endAt.toISOString(),
  timeZone: value.timeZone,
});
function feedbackView(row: FeedbackRow) {
  return interviewFeedbackView.parse({
    id: String(row._id),
    interviewId: String(row.interviewId),
    authorId: String(row.authorId),
    authorName: row.authorName,
    version: row.version,
    criteria: row.criteria,
    observations: row.observations,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

export function interviewService(
  { Interview, InterviewEvent, InterviewFeedback }: InterviewModels,
  { Application, Candidate }: CandidateModels,
  { Job }: JobModels,
  { Membership }: OrganizationModels,
  { User }: AuthModels,
  scope: TenantScope,
) {
  async function application(ctx: TenantContext, id: string, tx?: TenantTransaction) {
    const row = await Application.findOne(applicationKey(ctx, id))
      .select('jobId status')
      .setOptions(options(tx))
      .lean();
    if (!row) throw missing();
    return row;
  }
  async function ensureSchedulable(ctx: TenantContext, id: string, tx: TenantTransaction) {
    const row = await application(ctx, id, tx);
    const job = await Job.findOne({ organizationId: ctx.organizationId, _id: row.jobId })
      .select('status')
      .setOptions(tx.options())
      .lean();
    if (!job) throw missing();
    if (job.status === 'CLOSED' || terminalRecruitmentStages.includes(row.status)) throw closed();
    return row;
  }
  async function names(ids: string[], tx?: TenantTransaction) {
    const users = await User.find({ _id: { $in: ids }, status: 'active' })
      .select('fullName')
      .setOptions(options(tx))
      .lean();
    return new Map(users.map((user) => [String(user._id), user.fullName]));
  }
  async function activeInterviewers(ctx: TenantContext, ids: string[], tx?: TenantTransaction) {
    if (!ids.length) return new Map<string, string>();
    const members = await Membership.find({
      organizationId: ctx.organizationId,
      userId: { $in: ids },
      status: 'ACTIVE',
      role: { $in: interviewerRoles },
    })
      .select('userId')
      .setOptions(options(tx))
      .lean();
    return names(
      members.map((member) => String(member.userId)),
      tx,
    );
  }
  async function free(
    ctx: TenantContext,
    data: Conversation,
    tx: TenantTransaction,
    except?: string,
  ) {
    const startAt = new Date(data.startAt),
      endAt = new Date(data.endAt);
    const now = Date.now();
    if (startAt.valueOf() <= now || startAt.valueOf() > now + 366 * 86_400_000)
      throw new AppError(400, 'INTERVIEW_TIME_RANGE', 'Choose a start time within the next year.');
    const active = await activeInterviewers(ctx, data.interviewerIds, tx);
    if (active.size !== data.interviewerIds.length)
      throw new AppError(
        400,
        'INTERVIEWER_UNAVAILABLE',
        'Each interviewer must be an active recruiter, admin or owner.',
      );
    const overlapping = await Interview.exists({
      organizationId: ctx.organizationId,
      status: 'SCHEDULED',
      interviewerIds: { $in: data.interviewerIds },
      ...(except ? { _id: { $ne: except } } : {}),
      startAt: { $lt: endAt, $gt: new Date(startAt.valueOf() - 28_800_000) },
      endAt: { $gt: startAt },
    }).setOptions(tx.options());
    if (overlapping)
      throw new AppError(
        409,
        'INTERVIEW_CONFLICT',
        'An assigned interviewer already has an interview during this time.',
      );
    return {
      startAt,
      endAt,
      timeZone: data.timeZone,
      interviewerIds: data.interviewerIds,
      type: data.type,
      location: data.location,
      meetingLink: data.meetingLink,
    };
  }
  async function record(ctx: TenantContext, id: string, tx?: TenantTransaction) {
    const row = await Interview.findOne(applicationKey(ctx, id)).setOptions(options(tx)).lean();
    if (!row) throw missing();
    return row;
  }
  type Row = Awaited<ReturnType<typeof record>>;
  function project(
    row: Row,
    people: Map<string, string>,
    candidates: Map<string, string>,
    postings: Map<string, string>,
  ) {
    return interviewView.parse({
      id: String(row._id),
      organizationId: String(row.organizationId),
      applicationId: String(row.applicationId),
      jobId: String(row.jobId),
      round: row.round,
      candidateName: candidates.get(String(row.applicationId)) ?? 'Candidate unavailable',
      jobTitle: postings.get(String(row.jobId)) ?? 'Job unavailable',
      interviewers: row.interviewerIds.map((value) => ({
        id: String(value),
        name: people.get(String(value)) ?? 'Interviewer unavailable',
      })),
      interviewerIds: row.interviewerIds.map(String),
      ...snapshot(row),
      location: row.location ?? null,
      meetingLink: row.meetingLink ?? null,
      type: row.type,
      status: row.status,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    });
  }
  async function decorate(ctx: TenantContext, rows: Row[], tx?: TenantTransaction) {
    if (!rows.length) return (row: Row) => project(row, new Map(), new Map(), new Map());
    const organizationId = ctx.organizationId;
    // MongoDB transactions do not support parallel operations on a session.
    const apps = await Application.find({
      organizationId,
      _id: { $in: rows.map((row) => row.applicationId) },
    })
      .select('candidateId')
      .setOptions(options(tx))
      .lean();
    const people = await Candidate.find({
      organizationId,
      _id: { $in: apps.map((row) => row.candidateId) },
    })
      .select('fullName')
      .setOptions(options(tx))
      .lean();
    const jobs = await Job.find({ organizationId, _id: { $in: rows.map((row) => row.jobId) } })
      .select('content.title')
      .setOptions(options(tx))
      .lean();
    const assigned = await activeInterviewers(
      ctx,
      [...new Set(rows.flatMap((row) => row.interviewerIds.map(String)))],
      tx,
    );
    const candidateNames = new Map(people.map((row) => [String(row._id), row.fullName]));
    const byApplication = new Map(
      apps.flatMap((row) => {
        const name = candidateNames.get(String(row.candidateId));
        return name ? [[String(row._id), name] as const] : [];
      }),
    );
    const byJob = new Map(jobs.map((row) => [String(row._id), row.content.title]));
    return (row: Row) => project(row, assigned, byApplication, byJob);
  }
  const actions: Record<'SCHEDULED' | 'RESCHEDULED' | InterviewTransition['status'], AuditAction> =
    {
      SCHEDULED: 'INTERVIEW_SCHEDULED',
      RESCHEDULED: 'INTERVIEW_RESCHEDULED',
      COMPLETED: 'INTERVIEW_COMPLETED',
      CANCELLED: 'INTERVIEW_CANCELLED',
      NO_SHOW: 'INTERVIEW_NO_SHOW',
    };
  async function event(
    ctx: TenantContext,
    tx: TenantTransaction,
    row: Row,
    action: keyof typeof actions,
    fields: {
      previous?: Period;
      next?: Period;
      reason?: string;
    },
  ) {
    await InterviewEvent.insertMany(
      [
        {
          organizationId: ctx.organizationId,
          interviewId: row._id,
          actorId: ctx.actor.user.id,
          actorName: ctx.actor.user.fullName,
          at: row.updatedAt,
          version: row.version,
          action,
          ...(fields.previous ? { previous: snapshot(fields.previous) } : {}),
          ...(fields.next ? { next: snapshot(fields.next) } : {}),
          ...(fields.reason ? { reason: fields.reason } : {}),
        },
      ],
      tx.options(),
    );
    await scope.audit(tx, ctx, actions[action], String(row._id));
    return (await decorate(ctx, [row], tx))(row);
  }
  function mutable(row: Row, version: number) {
    if (row.version !== version || version === Number.MAX_SAFE_INTEGER) throw stale();
    if (row.status !== 'SCHEDULED')
      throw new AppError(409, 'INTERVIEW_FINAL', 'Only scheduled interviews can be changed.');
  }
  return {
    async list(ctx: TenantContext, query: InterviewPage, filter: InterviewCalendar | string) {
      access(ctx);
      const app = typeof filter === 'string' ? filter : undefined;
      const calendar = typeof filter === 'string' ? undefined : filter;
      if (app) await application(ctx, app);
      const page = jobPage({
        ...query,
        sort: 'startAt',
        tie: '_id',
        order: app ? 'desc' : 'asc',
        scope: [
          'interviews',
          ctx.organizationId,
          app,
          calendar?.from,
          calendar?.to,
          calendar?.status,
        ],
      });
      const rows = await Interview.find({
        organizationId: ctx.organizationId,
        ...page.condition,
        ...(app ? { applicationId: app } : {}),
        ...(calendar
          ? {
              startAt: {
                $lt: new Date(calendar.to),
                $gt: new Date(Date.parse(calendar.from) - 28_800_000),
              },
              endAt: { $gt: new Date(calendar.from) },
              ...(calendar.status ? { status: calendar.status } : {}),
            }
          : {}),
      })
        .sort(page.sort)
        .limit(page.size)
        .setOptions(options())
        .lean();
      return page.result(rows, (row) => position(row, row.startAt), await decorate(ctx, rows));
    },
    async detail(ctx: TenantContext, id: string) {
      access(ctx);
      const row = await record(ctx, id);
      return (await decorate(ctx, [row]))(row);
    },
    async interviewers(ctx: TenantContext, query: InterviewPage) {
      access(ctx);
      const page = jobPage({
        ...query,
        sort: 'joinedAt',
        tie: '_id',
        order: 'asc',
        scope: ['interviewers', ctx.organizationId],
      });
      const rows = await Membership.find({
        organizationId: ctx.organizationId,
        status: 'ACTIVE',
        role: { $in: interviewerRoles },
        ...page.condition,
      })
        .select('joinedAt userId')
        .sort(page.sort)
        .limit(page.size)
        .setOptions(options())
        .lean();
      const active = await names(rows.map((row) => String(row.userId)));
      const result = page.result(
        rows,
        (row) => position(row, row.joinedAt),
        (row) => String(row.userId),
      );
      return {
        ...result,
        items: result.items.flatMap((id) => {
          const name = active.get(id);
          return name ? [{ id, name }] : [];
        }),
      };
    },
    create(ctx: TenantContext, data: InterviewCreate) {
      return scope.writeAs(ctx, permission, async (tx) => {
        const application = await ensureSchedulable(ctx, data.applicationId, tx);
        const key = {
          organizationId: ctx.organizationId,
          applicationId: application._id,
          round: data.round,
        };
        if (await Interview.exists(key).setOptions(tx.options()))
          throw new AppError(
            409,
            'INTERVIEW_ROUND_EXISTS',
            'This application already has that interview round.',
          );
        const schedule = await free(ctx, data, tx);
        const [created] = await Interview.insertMany(
          [{ ...key, ...schedule, jobId: application.jobId, status: 'SCHEDULED' }],
          tx.options(),
        );
        const row = await record(ctx, String(created!._id), tx);
        return event(ctx, tx, row, 'SCHEDULED', { next: row });
      });
    },
    reschedule(ctx: TenantContext, id: string, data: InterviewReschedule) {
      return scope.writeAs(ctx, permission, async (tx) => {
        const previous = await record(ctx, id, tx);
        mutable(previous, data.version);
        await ensureSchedulable(ctx, String(previous.applicationId), tx);
        const schedule = await free(ctx, data, tx, id);
        const row = await Interview.findOneAndUpdate(
          {
            ...applicationKey(ctx, id),
            version: data.version,
          },
          { $set: schedule, $inc: { version: 1 } },
          { ...tx.options(), returnDocument: 'after' },
        ).lean();
        if (!row) throw stale();
        return event(ctx, tx, row, 'RESCHEDULED', { previous, next: row });
      });
    },
    transition(ctx: TenantContext, id: string, data: InterviewTransition) {
      return scope.writeAs(ctx, permission, async (tx) => {
        const previous = await record(ctx, id, tx);
        mutable(previous, data.version);
        if (data.status !== 'CANCELLED' && previous.endAt.valueOf() > Date.now())
          throw new AppError(
            409,
            'INTERVIEW_NOT_ENDED',
            'Record the outcome after the interview ends.',
          );
        const row = await Interview.findOneAndUpdate(
          {
            ...applicationKey(ctx, id),
            version: data.version,
          },
          { $set: { status: data.status }, $inc: { version: 1 } },
          { ...tx.options(), returnDocument: 'after' },
        ).lean();
        if (!row) throw stale();
        return event(ctx, tx, row, data.status, {
          ...('reason' in data ? { reason: data.reason } : {}),
        });
      });
    },
    async history(ctx: TenantContext, id: string, query: InterviewPage) {
      access(ctx);
      await record(ctx, id);
      const page = jobPage({
        ...query,
        sort: 'at',
        tie: '_id',
        order: 'desc',
        scope: ['interview-history', ctx.organizationId, id],
      });
      const rows = await InterviewEvent.find({
        organizationId: ctx.organizationId,
        interviewId: id,
        ...page.condition,
      })
        .sort(page.sort)
        .limit(page.size)
        .setOptions(options())
        .lean();
      return page.result(
        rows,
        (row) => position(row, row.at),
        (row) =>
          interviewHistoryView.parse({
            id: String(row._id),
            interviewId: String(row.interviewId),
            actorId: String(row.actorId),
            actorName: row.actorName,
            action: row.action,
            at: row.at.toISOString(),
            version: row.version,
            previous: row.previous ? snapshot(row.previous) : null,
            next: row.next ? snapshot(row.next) : null,
            reason: row.reason ?? null,
          }),
      );
    },
    async feedback(ctx: TenantContext, id: string, query: InterviewPage) {
      access(ctx);
      await record(ctx, id);
      const page = jobPage({
        ...query,
        sort: 'createdAt',
        tie: '_id',
        order: 'desc',
        scope: ['interview-feedback', ctx.organizationId, id],
      });
      const rows = await InterviewFeedback.find({
        organizationId: ctx.organizationId,
        interviewId: id,
        ...page.condition,
      })
        .sort(page.sort)
        .limit(page.size)
        .setOptions(options())
        .lean();
      return page.result(rows, (row) => position(row, row.createdAt), feedbackView);
    },
    saveFeedback(
      ctx: TenantContext,
      id: string,
      input: FeedbackInput & { version?: number },
      feedbackId?: string,
    ) {
      return scope.writeAs(ctx, permission, async (tx) => {
        const row = await record(ctx, id, tx);
        if (!row.interviewerIds.some((user) => String(user) === ctx.actor.user.id))
          throw new AppError(
            403,
            'INTERVIEWER_REQUIRED',
            'Only an assigned interviewer can submit feedback.',
          );
        if (row.status !== 'COMPLETED')
          throw new AppError(
            409,
            'INTERVIEW_FEEDBACK_NOT_READY',
            'Feedback opens after the interview is completed.',
          );
        const key = {
          organizationId: ctx.organizationId,
          interviewId: id,
          authorId: ctx.actor.user.id,
        };
        const data = { criteria: input.criteria, observations: input.observations };
        if (feedbackId) {
          if (!input.version || input.version === Number.MAX_SAFE_INTEGER) throw stale();
          const feedback = await InterviewFeedback.findOneAndUpdate(
            {
              ...key,
              _id: feedbackId,
              version: input.version,
            },
            { $set: data, $inc: { version: 1 } },
            { ...tx.options(), returnDocument: 'after' },
          ).lean();
          if (!feedback) throw stale();
          await scope.audit(tx, ctx, 'INTERVIEW_FEEDBACK_UPDATED', feedbackId);
          return feedbackView(feedback);
        }
        if (await InterviewFeedback.exists(key).setOptions(tx.options()))
          throw new AppError(
            409,
            'INTERVIEW_FEEDBACK_EXISTS',
            'You already submitted feedback for this interview.',
          );
        const [feedback] = await InterviewFeedback.insertMany(
          [{ ...key, ...data, authorName: ctx.actor.user.fullName }],
          tx.options(),
        );
        await scope.audit(tx, ctx, 'INTERVIEW_FEEDBACK_CREATED', String(feedback!._id));
        return feedbackView(feedback!);
      });
    },
  };
}
export type InterviewService = ReturnType<typeof interviewService>;
