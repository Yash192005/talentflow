import { mongo, Types } from 'mongoose';
import {
  terminalRecruitmentStages,
  applicationView,
  applicationSummaryView,
  candidateView,
  normalizeJobLabel,
  type CandidateInput,
  type CandidateUpdate,
  type CandidateQuery,
  type ApplicationQuery,
  type PublicApplication,
  type ManualApplication,
  type ResumeInput,
} from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import { jobPage } from '../jobs/pagination.js';
import type { JobModels } from '../jobs/models.js';
import type { OrganizationModels } from '../organizations/models.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext, TenantScope } from '../organizations/scope.js';
import {
  runTenantTransaction,
  tenantOperationLimitMs as readLimit,
  type TenantTransaction,
} from '../organizations/transaction.js';
import type { CandidateModels } from './models.js';
import { resumeBytes, type ResumeStorage } from './storage.js';

export type CandidateDependencies = {
  models: CandidateModels;
  storage?: ResumeStorage | undefined;
  maxBytes: number;
  retentionDays?: number;
};
const missing = () => new AppError(404, 'RECRUITMENT_NOT_FOUND', 'Recruitment resource not found.');
const careerMissing = () => new AppError(404, 'CAREER_NOT_FOUND', 'Career resource not found.');
const candidateExists = () =>
  new AppError(
    409,
    'CANDIDATE_EXISTS',
    'A candidate with this email already exists in the workspace.',
  );
const applicationExists = () =>
  new AppError(409, 'APPLICATION_EXISTS', 'This candidate already has an application for the job.');
const conflict = () =>
  new AppError(409, 'VERSION_CONFLICT', 'The record changed. Reload before editing.');
const duplicate = (error: unknown, key: string) =>
  error instanceof mongo.MongoServerError && error.code === 11000 && !!error.keyPattern?.[key];
const lookup = <T>(row: T | null): T => {
  if (!row) throw missing();
  return row;
};
const fields = (input: { [K in keyof CandidateInput]?: CandidateInput[K] | undefined }) => ({
  ...input,
  ...(input.email === undefined ? {} : { emailKey: input.email.toLowerCase() }),
  ...(input.fullName === undefined ? {} : { nameKey: normalizeJobLabel(input.fullName) }),
});
const escape = (value: string) => value.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
const inOrg = (organizationId: string, _id: string | Types.ObjectId) => ({ organizationId, _id });
type CandidateRow = ReturnType<CandidateModels['Candidate']['hydrate']>;
type ApplicationRow = ReturnType<CandidateModels['Application']['hydrate']>;
type ResumeRow = ReturnType<CandidateModels['Resume']['hydrate']>;
const resumeData = (row: Pick<ResumeRow, '_id' | 'mediaType' | 'size'>) => ({
  id: String(row._id),
  mediaType: row.mediaType,
  size: row.size,
});
function candidateData(
  row: Pick<
    CandidateRow,
    | '_id'
    | 'organizationId'
    | 'fullName'
    | 'email'
    | 'phone'
    | 'location'
    | 'headline'
    | 'linkedinUrl'
    | 'portfolioUrl'
    | 'createdAt'
    | 'updatedAt'
    | 'version'
  >,
) {
  return candidateView.parse({
    id: String(row._id),
    organizationId: String(row.organizationId),
    fullName: row.fullName,
    email: row.email,
    phone: row.phone,
    location: row.location,
    headline: row.headline,
    linkedinUrl: row.linkedinUrl,
    portfolioUrl: row.portfolioUrl,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
function summary(
  row: Pick<
    ApplicationRow,
    | '_id'
    | 'organizationId'
    | 'candidateId'
    | 'jobId'
    | 'source'
    | 'status'
    | 'version'
    | 'submittedAt'
    | 'updatedAt'
  >,
) {
  return {
    id: String(row._id),
    organizationId: String(row.organizationId),
    candidateId: String(row.candidateId),
    jobId: String(row.jobId),
    source: row.source,
    status: row.status,
    version: row.version,
    submittedAt: row.submittedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
type ApplicationDetail = Parameters<typeof summary>[0] &
  Pick<ApplicationRow, 'snapshot' | 'coverLetter' | 'noticeVersion'>;
function detail(row: ApplicationDetail, resume: ReturnType<typeof resumeData> | null) {
  const { fullName, email, phone } = row.snapshot;
  return applicationView.parse({
    ...summary(row),
    snapshot: { fullName, email, phone },
    coverLetter: row.coverLetter ?? null,
    noticeVersion: row.noticeVersion ?? null,
    resume,
  });
}
type Staged = { key: string; size: number };

export function createRecruitmentService(
  {
    models: { Candidate, Application, Resume },
    storage,
    maxBytes,
    retentionDays,
  }: CandidateDependencies,
  { Job }: JobModels,
  { Organization, AuditEvent, connection }: OrganizationModels,
  scope?: TenantScope,
) {
  const access = (ctx: TenantContext) => requirePermission(ctx.role, 'candidate:manage');
  const write = <T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T>) =>
    scope!.writeAs(ctx, 'candidate:manage', fn);
  async function staged<T>(
    upload: ResumeInput['resume'] | undefined,
    run: (file?: Staged) => Promise<T>,
  ) {
    if (!upload) return run();
    if (!storage) throw new AppError(403, 'RESUMES_DISABLED', 'Resume uploads are unavailable.');
    const bytes = resumeBytes(upload, maxBytes);
    const key = await storage.put(bytes);
    try {
      return await run({ key, size: bytes.length });
    } catch (error) {
      // Uncertain commits can have created a reference. The offline reconciler handles those and failed removals.
      if (!(error instanceof AppError && error.code === 'TENANT_COMMIT_UNKNOWN'))
        await storage.remove(key).catch(() => undefined);
      throw error;
    }
  }
  async function saveResume(
    organizationId: string,
    applicationId: Types.ObjectId,
    file: Staged,
    tx: TenantTransaction,
  ) {
    const [resume] = await Resume.insertMany(
      [
        {
          organizationId,
          applicationId,
          ...file,
          mediaType: 'application/pdf',
          ...(retentionDays
            ? {
                storageClass: 'S3' as const,
                expiresAt: new Date(Date.now() + retentionDays * 86_400_000),
              }
            : {}),
        },
      ],
      tx.options(),
    );
    return resume!;
  }
  return {
    async createCandidate(ctx: TenantContext, input: CandidateInput) {
      try {
        return await write(ctx, async (tx) => {
          if (
            await Candidate.exists({
              organizationId: ctx.organizationId,
              emailKey: input.email.toLowerCase(),
            }).setOptions(tx.options())
          )
            throw candidateExists();
          const [row] = await Candidate.insertMany(
            [{ organizationId: ctx.organizationId, ...fields(input) }],
            tx.options(),
          );
          await scope!.audit(tx, ctx, 'CANDIDATE_CREATED', String(row!._id));
          return candidateData(row!);
        });
      } catch (error) {
        if (duplicate(error, 'emailKey'))
          throw new AppError(
            409,
            'CANDIDATE_EXISTS',
            'A candidate with this email already exists in the workspace.',
          );
        throw error;
      }
    },
    async updateCandidate(ctx: TenantContext, id: string, { version, ...patch }: CandidateUpdate) {
      try {
        return await write(ctx, async (tx) => {
          const key = inOrg(ctx.organizationId, id);
          lookup(await Candidate.exists(key).setOptions(tx.options()));
          if (version === Number.MAX_SAFE_INTEGER) throw conflict();
          if (
            patch.email &&
            (await Candidate.exists({
              organizationId: ctx.organizationId,
              _id: { $ne: id },
              emailKey: patch.email.toLowerCase(),
            }).setOptions(tx.options()))
          )
            throw candidateExists();
          const row = await Candidate.findOneAndUpdate(
            { ...key, version },
            { $set: fields(patch), $inc: { version: 1 } },
            { ...tx.options(), returnDocument: 'after' },
          ).lean();
          if (!row) throw conflict();
          await scope!.audit(tx, ctx, 'CANDIDATE_UPDATED', id);
          return candidateData(row);
        });
      } catch (error) {
        if (duplicate(error, 'emailKey'))
          throw new AppError(
            409,
            'CANDIDATE_EXISTS',
            'A candidate with this email already exists in the workspace.',
          );
        throw error;
      }
    },
    async candidate(ctx: TenantContext, id: string) {
      access(ctx);
      return candidateData(
        lookup(await Candidate.findOne(inOrg(ctx.organizationId, id)).maxTimeMS(readLimit).lean()),
      );
    },
    async candidates(ctx: TenantContext, query: CandidateQuery) {
      access(ctx);
      const name = query.q ? normalizeJobLabel(query.q) : undefined;
      const email = query.q?.toLowerCase();
      const page = jobPage({
        ...query,
        sort: 'createdAt',
        tie: '_id',
        order: 'desc',
        scope: ['candidates', ctx.organizationId, name, email],
      });
      const rows = await Candidate.find({
        organizationId: ctx.organizationId,
        $and: [
          page.condition,
          ...(name && email
            ? [
                {
                  $or: [
                    { nameKey: { $regex: '^' + escape(name) } },
                    { emailKey: { $regex: '^' + escape(email) } },
                  ],
                },
              ]
            : []),
        ],
      })
        .sort(page.sort)
        .limit(page.size)
        .maxTimeMS(readLimit)
        .lean();
      return page.result(
        rows,
        (row) => ({ key: row.createdAt, tie: String(row._id) }),
        candidateData,
      );
    },
    async manual(ctx: TenantContext, input: ManualApplication) {
      try {
        return await write(ctx, async (tx) => {
          const { organizationId } = ctx;
          const candidate = lookup(
            await Candidate.findOne(inOrg(organizationId, input.candidateId))
              .setOptions(tx.options())
              .lean(),
          );
          const job = lookup(
            await Job.findOne(inOrg(organizationId, input.jobId)).setOptions(tx.options()).lean(),
          );
          if (job.status === 'CLOSED')
            throw new AppError(409, 'JOB_CLOSED', 'Closed jobs cannot accept applications.');
          if (
            await Application.exists({
              organizationId,
              candidateId: candidate._id,
              jobId: job._id,
            }).setOptions(tx.options())
          )
            throw applicationExists();
          const { fullName, email, phone } = candidate;
          const [row] = await Application.insertMany(
            [{ ...input, organizationId, source: 'MANUAL', snapshot: { fullName, email, phone } }],
            tx.options(),
          );
          await scope!.audit(tx, ctx, 'MANUAL_APPLICATION_CREATED', String(row!._id));
          return detail(row!, null);
        });
      } catch (error) {
        if (duplicate(error, 'jobId'))
          throw new AppError(
            409,
            'APPLICATION_EXISTS',
            'This candidate already has an application for the job.',
          );
        throw error;
      }
    },
    async publicSubmit(
      orgPublicId: string,
      jobPublicId: string,
      input: PublicApplication,
      requestId: string,
    ) {
      const org = await Organization.findOne({ publicId: orgPublicId })
        .select('_id')
        .maxTimeMS(readLimit)
        .lean();
      if (!org) throw careerMissing();
      const organizationId = String(org._id);
      const jobSelector = { organizationId, publicId: jobPublicId, status: 'PUBLISHED' as const };
      if (!(await Job.exists(jobSelector).maxTimeMS(readLimit))) throw careerMissing();
      try {
        await staged(input.resume, (file) =>
          runTenantTransaction(
            connection.getClient(),
            async (tx) => {
              // Take the same write lock as the job lifecycle before checking publication.
              const lock = await Organization.updateOne(
                { _id: org._id },
                { $inc: { revision: 1 } },
                { ...tx.options(), timestamps: false },
              );
              if (!lock.matchedCount) throw careerMissing();
              const job = await Job.findOne(jobSelector)
                .select('_id')
                .setOptions(tx.options())
                .lean();
              if (!job) throw careerMissing();
              const { fullName, email, phone } = input;
              const snapshot = { fullName, email, phone };
              const candidate = await Candidate.findOne({
                organizationId,
                emailKey: email.toLowerCase(),
              })
                .select('_id')
                .setOptions(tx.options())
                .lean();
              const candidateId =
                candidate?._id ??
                (
                  await Candidate.insertMany(
                    [{ organizationId, ...fields(snapshot) }],
                    tx.options(),
                  )
                )[0]!._id;
              if (
                await Application.exists({
                  organizationId,
                  candidateId,
                  jobId: job._id,
                }).setOptions(tx.options())
              )
                throw applicationExists();
              const applicationId = new Types.ObjectId();
              const resume = file
                ? await saveResume(organizationId, applicationId, file, tx)
                : null;
              await Application.insertMany(
                [
                  {
                    _id: applicationId,
                    organizationId,
                    candidateId,
                    jobId: job._id,
                    resumeId: resume?._id,
                    snapshot,
                    source: 'PUBLIC',
                    coverLetter: input.coverLetter,
                    noticeVersion: input.acknowledgement.version,
                  },
                ],
                tx.options(),
              );
              const event = (
                action: 'CANDIDATE_CREATED' | 'APPLICATION_SUBMITTED' | 'RESUME_ASSOCIATED',
                targetId: Types.ObjectId,
              ) => ({
                organizationId,
                actorId: null,
                action,
                targetId,
                requestId,
                timestamp: new Date(),
              });
              await AuditEvent.insertMany(
                [
                  ...(candidate ? [] : [event('CANDIDATE_CREATED', candidateId)]),
                  event('APPLICATION_SUBMITTED', applicationId),
                  ...(resume ? [event('RESUME_ASSOCIATED', applicationId)] : []),
                ],
                tx.options(),
              );
            },
            () => Promise.resolve(),
          ),
        );
      } catch (error) {
        if (
          !(error instanceof AppError && error.code === 'APPLICATION_EXISTS') &&
          !duplicate(error, 'jobId')
        )
          throw error;
      }
      return { accepted: true as const };
    },
    async applications(ctx: TenantContext, query: ApplicationQuery, candidateId?: string) {
      access(ctx);
      if (candidateId)
        lookup(await Candidate.exists(inOrg(ctx.organizationId, candidateId)).maxTimeMS(readLimit));
      if (query.jobId)
        lookup(await Job.exists(inOrg(ctx.organizationId, query.jobId)).maxTimeMS(readLimit));
      const { source, status, jobId, from, to } = query;
      const page = jobPage({
        ...query,
        sort: 'submittedAt',
        tie: '_id',
        order: 'desc',
        scope: ['applications', ctx.organizationId, candidateId, jobId, source, status, from, to],
      });
      const submittedAt = {
        ...(from ? { $gte: new Date(from) } : {}),
        ...(to ? { $lt: new Date(to) } : {}),
      };
      const rows = await Application.find({
        organizationId: ctx.organizationId,
        ...page.condition,
        ...(candidateId ? { candidateId } : {}),
        ...(jobId ? { jobId } : {}),
        ...(source ? { source } : {}),
        ...(status ? { status } : {}),
        ...(from || to ? { submittedAt } : {}),
      })
        .select(
          '_id organizationId candidateId jobId resumeId source status version submittedAt updatedAt',
        )
        .sort(page.sort)
        .limit(page.size)
        .maxTimeMS(readLimit)
        .lean();
      return page.result(
        rows,
        (row) => ({ key: row.submittedAt, tie: String(row._id) }),
        (row) => applicationSummaryView.parse({ ...summary(row), hasResume: !!row.resumeId }),
      );
    },
    async application(ctx: TenantContext, id: string) {
      access(ctx);
      const row = lookup(
        await Application.findOne(inOrg(ctx.organizationId, id)).maxTimeMS(readLimit).lean(),
      );
      const resume = row.resumeId
        ? await Resume.findOne({
            ...inOrg(ctx.organizationId, row.resumeId),
            applicationId: id,
            ...(retentionDays ? { storageClass: 'S3', expiresAt: { $gt: new Date() } } : {}),
          })
            .select('_id mediaType size')
            .maxTimeMS(readLimit)
            .lean()
        : null;
      if (!retentionDays && row.resumeId && !resume) throw missing();
      return detail(row, resume ? resumeData(resume) : null);
    },
    async attach(ctx: TenantContext, id: string, input: ResumeInput) {
      access(ctx);
      lookup(await Application.exists(inOrg(ctx.organizationId, id)).maxTimeMS(readLimit));
      return staged(input.resume, (file) =>
        write(ctx, async (tx) => {
          const key = inOrg(ctx.organizationId, id);
          const current = lookup(await Application.findOne(key).setOptions(tx.options()).lean());
          if (current.version !== input.version || current.version === Number.MAX_SAFE_INTEGER)
            throw conflict();
          if (terminalRecruitmentStages.includes(current.status))
            throw new AppError(
              409,
              'APPLICATION_TERMINAL',
              'Terminal applications cannot be changed.',
            );
          if (current.resumeId)
            throw new AppError(409, 'RESUME_EXISTS', 'An existing resume cannot be replaced.');
          const resume = await saveResume(ctx.organizationId, current._id, file!, tx);
          const row = await Application.findOneAndUpdate(
            { ...key, version: input.version },
            { $set: { resumeId: resume._id }, $inc: { version: 1 } },
            { ...tx.options(), returnDocument: 'after' },
          ).lean();
          if (!row) throw conflict();
          await scope!.audit(tx, ctx, 'RESUME_ASSOCIATED', id);
          return detail(row, resumeData(resume));
        }),
      );
    },
    async download(ctx: TenantContext, id: string) {
      access(ctx);
      const application = lookup(
        await Application.findOne(inOrg(ctx.organizationId, id))
          .select('resumeId')
          .maxTimeMS(readLimit)
          .lean(),
      );
      if (!application.resumeId || !storage) throw missing();
      const resume = lookup(
        await Resume.findOne({
          ...inOrg(ctx.organizationId, application.resumeId),
          applicationId: id,
          ...(retentionDays ? { storageClass: 'S3', expiresAt: { $gt: new Date() } } : {}),
        })
          .maxTimeMS(readLimit)
          .lean(),
      );
      return storage.read(resume.key, resume.size);
    },
    async expireResume(ctx: TenantContext, id: string) {
      if (!retentionDays || !storage)
        throw new AppError(
          403,
          'RESUME_RETENTION_DISABLED',
          'Managed resume deletion is unavailable.',
        );
      return scope!.writeAs(ctx, 'resume:discard', async (tx) => {
        const record = lookup(
          await Application.findOne(inOrg(ctx.organizationId, id))
            .select('resumeId')
            .setOptions(tx.options())
            .lean(),
        );
        if (!record.resumeId) throw missing();
        const changed = await Resume.updateOne(
          {
            ...inOrg(ctx.organizationId, record.resumeId),
            applicationId: id,
            storageClass: 'S3',
            expiresAt: { $gt: new Date() },
          },
          { $set: { expiresAt: new Date() } },
          tx.options(),
        );
        if (!changed.matchedCount) throw missing();
        await scope!.audit(tx, ctx, 'RESUME_RETENTION_REQUESTED', id);
        return { accepted: true };
      });
    },
  };
}
