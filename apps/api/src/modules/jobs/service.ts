import { createHash, randomUUID } from 'node:crypto';
import {
  jobContentSchema,
  jobDetailSchema,
  jobSummarySchema,
  normalizeJobLabel,
  type AuditAction,
  type CreateJobInput,
  type JobContent,
  type JobListQuery,
  type JobStatus,
  type TransitionJobInput,
  type UpdateJobInput,
} from '@talentflow/shared';
import type { Types } from 'mongoose';
import { AppError } from '../../lib/app-error.js';
import type { OrganizationModels } from '../organizations/models.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext, TenantScope } from '../organizations/scope.js';
import { tenantOperationLimitMs, type TenantTransaction } from '../organizations/transaction.js';
import type { JobModels, JobRecord } from './models.js';
import { jobPage } from './pagination.js';

type JobRow = JobRecord & { _id: Types.ObjectId };
const notFound = () => new AppError(404, 'JOB_NOT_FOUND', 'Job not found.');
const conflict = () =>
  new AppError(
    409,
    'JOB_VERSION_CONFLICT',
    'The job changed. Reload it before making another change.',
  );
const transitions = {
  PUBLISH: { from: ['DRAFT'], to: 'PUBLISHED', audit: 'JOB_PUBLISHED' },
  PAUSE: { from: ['PUBLISHED'], to: 'PAUSED', audit: 'JOB_PAUSED' },
  RESUME: { from: ['PAUSED'], to: 'PUBLISHED', audit: 'JOB_RESUMED' },
  CLOSE: { from: ['PUBLISHED', 'PAUSED'], to: 'CLOSED', audit: 'JOB_CLOSED' },
} satisfies Record<
  TransitionJobInput['action'],
  { from: JobStatus[]; to: JobStatus; audit: AuditAction }
>;

const draftDefaults = {
  department: null,
  summary: null,
  description: null,
  responsibilities: [],
  qualifications: [],
  requiredSkills: [],
  preferredSkills: [],
  employmentType: null,
  workplaceArrangement: null,
  location: null,
  experience: null,
  salary: null,
  openings: null,
} satisfies Omit<JobContent, 'title'>;

function validatePublication(content: JobContent) {
  const { description, employmentType, workplaceArrangement, location } = content;
  if (
    !description ||
    description.length < 40 ||
    (description.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 20 ||
    !employmentType ||
    !workplaceArrangement ||
    (workplaceArrangement !== 'REMOTE' && !location)
  ) {
    throw new AppError(
      422,
      'JOB_PUBLICATION_REQUIREMENTS',
      'Provide an employment type, workplace arrangement and meaningful description. Onsite and hybrid jobs require a location.',
    );
  }
}

function contentFields(content: JobContent) {
  return {
    content,
    titleKey: normalizeJobLabel(content.title),
    departmentKey: content.department ? normalizeJobLabel(content.department) : null,
  };
}

function summaryFields(row: JobRow) {
  return {
    ...row.content,
    id: row._id.toString(),
    publicId: row.publicId,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    closedAt: row.closedAt?.toISOString() ?? null,
  };
}

function detail(row: JobRow) {
  return jobDetailSchema.parse({
    ...summaryFields(row),
    organizationId: row.organizationId.toString(),
    createdBy: row.createdBy.toString(),
    updatedBy: row.updatedBy.toString(),
  });
}

export function createJobService(
  { Job, JobCreateReceipt }: JobModels,
  { Organization }: Pick<OrganizationModels, 'Organization'>,
  scope: TenantScope,
) {
  const selector = (ctx: TenantContext, id: string) => ({
    organizationId: ctx.organizationId,
    _id: id,
  });

  async function mutate(
    ctx: TenantContext,
    id: string,
    expectedVersion: number,
    change: (job: JobRow) => { audit: AuditAction; fields: Partial<JobRecord> },
  ) {
    return scope.writeAs(ctx, 'job:write', async (tx) => {
      const filter = selector(ctx, id);
      const current = await Job.findOne(filter).setOptions(tx.options()).lean();
      if (!current) throw notFound();
      if (current.version !== expectedVersion || current.version === Number.MAX_SAFE_INTEGER)
        throw conflict();
      const { audit, fields } = change(current);
      const updated = await Job.findOneAndUpdate(
        { ...filter, version: expectedVersion },
        { $set: { ...fields, updatedBy: ctx.actor.user.id }, $inc: { version: 1 } },
        { ...tx.options(), returnDocument: 'after' },
      ).lean();
      if (!updated) throw conflict();
      await scope.audit(tx, ctx, audit, id);
      return detail(updated);
    });
  }

  async function provisionCareerId(ctx: TenantContext, tx: TenantTransaction) {
    // Older organizations receive a stable public ID inside the first successful job transaction.
    await Organization.updateOne(
      { _id: ctx.organizationId, publicId: null },
      { $set: { publicId: randomUUID() } },
      { ...tx.options(), timestamps: false },
    );
  }

  return {
    async create(ctx: TenantContext, input: CreateJobInput, idempotencyKey?: string) {
      return scope.writeAs(ctx, 'job:write', async (tx) => {
        const receipt = idempotencyKey
          ? { organizationId: ctx.organizationId, actorId: ctx.actor.user.id, key: idempotencyKey }
          : null;
        const digest = receipt
          ? createHash('sha256').update(JSON.stringify(input)).digest('hex')
          : '';
        if (receipt) {
          const previous = await JobCreateReceipt.findOne(receipt).setOptions(tx.options()).lean();
          if (previous) {
            if (previous.digest !== digest)
              throw new AppError(
                409,
                'IDEMPOTENCY_MISMATCH',
                'This request key was already used with different job details.',
              );
            const job = await Job.findOne(selector(ctx, String(previous.jobId)))
              .setOptions(tx.options())
              .lean();
            if (!job) throw notFound();
            return detail(job);
          }
        }
        await provisionCareerId(ctx, tx);
        const [row] = await Job.insertMany(
          [
            {
              organizationId: ctx.organizationId,
              publicId: randomUUID(),
              ...contentFields(jobContentSchema.parse({ ...draftDefaults, ...input })),
              createdBy: ctx.actor.user.id,
              updatedBy: ctx.actor.user.id,
            },
          ],
          tx.options(),
        );
        // insertMany returns a hydrated document; project its plain object.
        const record = row!.toObject();
        if (receipt)
          await JobCreateReceipt.insertMany(
            [
              {
                ...receipt,
                digest,
                jobId: record._id,
                expiresAt: new Date(Date.now() + 24 * 3600_000),
              },
            ],
            tx.options(),
          );
        await scope.audit(tx, ctx, 'JOB_CREATED', record._id.toString());
        return detail(record);
      });
    },
    async get(ctx: TenantContext, id: string) {
      requirePermission(ctx.role, 'job:read');
      const row = await Job.findOne(selector(ctx, id)).maxTimeMS(tenantOperationLimitMs).lean();
      if (!row) throw notFound();
      return detail(row);
    },
    async list(ctx: TenantContext, query: JobListQuery) {
      requirePermission(ctx.role, 'job:read');
      const { q, department, status, employmentType, workplaceArrangement } = query;
      const sort = query.sort === 'title' ? 'titleKey' : 'createdAt';
      const page = jobPage({
        ...query,
        sort,
        tie: '_id',
        scope: [
          'workspace',
          ctx.organizationId,
          q,
          department,
          status,
          employmentType,
          workplaceArrangement,
        ],
      });
      const escaped = q?.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rows = await Job.find({
        organizationId: ctx.organizationId,
        ...page.condition,
        ...(escaped ? { titleKey: { $regex: '^' + escaped } } : {}),
        ...(department ? { departmentKey: department } : {}),
        ...(status ? { status } : {}),
        ...(employmentType ? { 'content.employmentType': employmentType } : {}),
        ...(workplaceArrangement ? { 'content.workplaceArrangement': workplaceArrangement } : {}),
      })
        .select(
          'content.title content.department content.summary content.employmentType content.workplaceArrangement content.location publicId status version createdAt updatedAt publishedAt closedAt titleKey',
        )
        .sort(page.sort)
        .limit(page.size)
        .maxTimeMS(tenantOperationLimitMs)
        .lean();
      return page.result(
        rows,
        (row) => ({ key: row[sort], tie: row._id.toString() }),
        (row) => jobSummarySchema.parse(summaryFields(row)),
      );
    },
    update(ctx: TenantContext, id: string, { version, ...patch }: UpdateJobInput) {
      return mutate(ctx, id, version, (job) => {
        if (job.status === 'CLOSED')
          throw new AppError(409, 'JOB_CLOSED', 'Closed jobs cannot be edited.');
        const content = jobContentSchema.parse({ ...job.content, ...patch });
        if (job.status !== 'DRAFT') validatePublication(content);
        return { fields: contentFields(content), audit: 'JOB_UPDATED' };
      });
    },
    transition(ctx: TenantContext, id: string, { version, action }: TransitionJobInput) {
      const step = transitions[action];
      return mutate(ctx, id, version, (job) => {
        const from: readonly JobStatus[] = step.from;
        if (!from.includes(job.status))
          throw new AppError(
            409,
            'INVALID_JOB_TRANSITION',
            'This lifecycle action is not available for the current job status.',
          );
        if (step.to === 'PUBLISHED') validatePublication(job.content);
        return {
          fields: {
            status: step.to,
            ...(action === 'PUBLISH' ? { publishedAt: new Date() } : {}),
            ...(action === 'CLOSE' ? { closedAt: new Date() } : {}),
          },
          audit: step.audit,
        };
      });
    },
  };
}
