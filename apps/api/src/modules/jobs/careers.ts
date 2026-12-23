import { mountPublicApplications } from '../candidates/routes.js';
import { createRecruitmentService, type CandidateDependencies } from '../candidates/service.js';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  careerJobDetailSchema,
  careerJobSummarySchema,
  careerListQuerySchema,
  publicIdSchema,
} from '@talentflow/shared';
import type { Environment } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { send } from '../../lib/api-response.js';
import { validate } from '../auth/validation.js';
import type { OrganizationModels } from '../organizations/models.js';
import { tenantOperationLimitMs } from '../organizations/transaction.js';
import type { JobModels } from './models.js';
import { jobPage } from './pagination.js';

const notFound = () => new AppError(404, 'CAREER_NOT_FOUND', 'Career resource not found.');

export function createCareersRouter(
  jobs: JobModels,
  organizations: OrganizationModels,
  mode: Environment['NODE_ENV'],
  available: () => boolean,
  candidates?: CandidateDependencies,
) {
  const { Job } = jobs;
  const { Organization } = organizations;
  const router = Router();
  router.use(
    (_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      if (mode === 'production')
        throw new AppError(
          403,
          'CAREERS_DISABLED',
          'The public careers API is unavailable in production.',
        );
      next();
    },
    rateLimit({
      windowMs: 60000,
      limit: 60,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      validate: { xForwardedForHeader: false, forwardedHeader: false },
      handler(_req, _res, next) {
        next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'));
      },
    }),
    (_req, _res, next) => {
      if (!available())
        throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Database temporarily unavailable.');
      next();
    },
  );

  if (candidates)
    mountPublicApplications(
      router,
      createRecruitmentService(candidates, jobs, organizations),
      candidates.maxBytes,
    );

  async function organization(publicId: string) {
    const row = await Organization.findOne({ publicId })
      .select('name')
      .read('primary')
      .maxTimeMS(tenantOperationLimitMs)
      .lean();
    if (!row) throw notFound();
    return { scopeId: row._id, view: { publicId, name: row.name } };
  }

  router.get('/:organizationPublicId/jobs', async (req, res) => {
    const id = validate(publicIdSchema, req.params.organizationPublicId);
    const query = validate(careerListQuerySchema, req.query);
    const page = jobPage({
      ...query,
      sort: 'publishedAt',
      tie: 'publicId',
      order: 'desc',
      scope: ['careers', id],
    });
    const org = await organization(id);
    const rows = await Job.find({
      organizationId: org.scopeId,
      status: 'PUBLISHED',
      ...page.condition,
    })
      .select(
        'content.title content.department content.summary content.employmentType content.workplaceArrangement content.location publicId publishedAt -_id',
      )
      .read('primary')
      .sort(page.sort)
      .limit(page.size)
      .maxTimeMS(tenantOperationLimitMs)
      .lean();
    send(res, {
      organization: org.view,
      ...page.result(
        rows,
        (row) => ({ key: row.publishedAt!, tie: row.publicId }),
        (row) =>
          careerJobSummarySchema.parse({
            ...row.content,
            publicId: row.publicId,
            publishedAt: row.publishedAt?.toISOString(),
          }),
      ),
    });
  });

  router.get('/:organizationPublicId/jobs/:jobPublicId', async (req, res) => {
    const id = validate(publicIdSchema, req.params.organizationPublicId);
    const jobId = validate(publicIdSchema, req.params.jobPublicId);
    validate(careerListQuerySchema.pick({}).strict(), req.query);
    const org = await organization(id);
    const row = await Job.findOne({
      organizationId: org.scopeId,
      publicId: jobId,
      status: 'PUBLISHED',
    })
      .select('content publicId publishedAt -_id')
      .read('primary')
      .maxTimeMS(tenantOperationLimitMs)
      .lean();
    if (!row) throw notFound();
    send(res, {
      organization: org.view,
      job: careerJobDetailSchema.parse({
        ...row.content,
        publicId: row.publicId,
        publishedAt: row.publishedAt?.toISOString(),
      }),
    });
  });

  return router;
}
