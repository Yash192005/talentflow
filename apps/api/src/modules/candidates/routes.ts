import { json, Router, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import {
  applicationQuery,
  candidateInput,
  candidateQuery,
  candidateUpdate,
  dataUseNoticeVersion,
  manualApplicationInput,
  organizationIdSchema,
  publicApplicationInput,
  publicIdSchema,
  resumeInput,
  pipelineListQuery,
  pipelinePageQuery,
  stageTransitionInput,
  noteCreateInput,
  noteUpdateInput,
} from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import { send } from '../../lib/api-response.js';
import { requestId } from '../../middleware/request-context.js';
import { validate } from '../auth/validation.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext } from '../organizations/scope.js';
import type { createRecruitmentService } from './service.js';

import type { createPipelineService } from './pipeline.js';
import type { CandidateMatchService } from '../candidate-match/service.js';

type Service = ReturnType<typeof createRecruitmentService>;
const id = (value: unknown) => validate(organizationIdSchema, value);
const limitedUpload = (maxBytes: number): RequestHandler => {
  const parse = json({ limit: Math.ceil(maxBytes / 3) * 4 + 32768, inflate: false });
  return (req, res, next) => {
    if (!req.is('application/json')) {
      next(new AppError(415, 'JSON_REQUIRED', 'Send a JSON request body.'));
      return;
    }
    parse(req, res, (error?: unknown) => {
      if (
        error &&
        typeof error === 'object' &&
        'type' in error &&
        error.type === 'entity.too.large'
      )
        next(
          new AppError(
            413,
            'PAYLOAD_TOO_LARGE',
            'Application or resume exceeds the request limit.',
          ),
        );
      else next(error);
    });
  };
};
// Leave the default 32 KB parser in place for every other request.
export const usesRecruitmentUploadParser = (method: string, path: string) =>
  method === 'POST' &&
  /^\/api\/v1\/(?:public\/careers\/[^/]+\/jobs\/[^/]+\/applications|organizations\/[^/]+\/applications\/[^/]+\/resume)\/?$/i.test(
    path,
  );

export function createCandidateRouter(
  service: Service,
  pipeline: ReturnType<typeof createPipelineService>,
  context: (response: Response) => TenantContext,
  maxBytes: number,
  uploadsEnabled: boolean,
  pipelineEnabled: boolean,
  matching?: CandidateMatchService,
) {
  const router = Router();
  const allowed: RequestHandler = (_req, res, next) => {
    requirePermission(context(res).role, 'candidate:manage');
    next();
  };
  const pipelineAvailable: RequestHandler = (_req, _res, next) => {
    if (!pipelineEnabled)
      throw new AppError(
        403,
        'PIPELINE_DISABLED',
        'The recruitment pipeline is available in development only.',
      );
    next();
  };
  router.use(['/candidates', '/applications'], allowed);
  router.post('/candidates', async (req, res) =>
    send(res, await service.createCandidate(context(res), validate(candidateInput, req.body)), 201),
  );
  router.get('/candidates', async (req, res) =>
    send(res, await service.candidates(context(res), validate(candidateQuery, req.query))),
  );
  router.get('/candidates/:candidateId', async (req, res) =>
    send(res, await service.candidate(context(res), id(req.params.candidateId))),
  );
  router.patch('/candidates/:candidateId', async (req, res) =>
    send(
      res,
      await service.updateCandidate(
        context(res),
        id(req.params.candidateId),
        validate(candidateUpdate, req.body),
      ),
    ),
  );
  router.get('/candidates/:candidateId/applications', async (req, res) =>
    send(
      res,
      await service.applications(
        context(res),
        validate(applicationQuery, req.query),
        id(req.params.candidateId),
      ),
    ),
  );
  router.get('/jobs/:jobId/applications', allowed, async (req, res) => {
    const jobId = id(req.params.jobId);
    const query = validate(applicationQuery, req.query);
    if (query.jobId && query.jobId !== jobId)
      throw new AppError(400, 'INVALID_INPUT', 'The job filters must match.');
    const ctx = context(res);
    const page = await service.applications(ctx, { ...query, jobId });
    const coverage =
      matching &&
      (await matching.coverage(
        ctx,
        jobId,
        page.items.map((row) => row.id),
      ));
    send(res, {
      ...page,
      items: page.items.map((row) => {
        const summary = coverage?.get(row.id);
        return summary ? { ...row, matchCoverage: summary } : row;
      }),
    });
  });
  router.get('/jobs/:jobId/pipeline', allowed, pipelineAvailable, async (req, res) =>
    send(
      res,
      await pipeline.list(
        context(res),
        id(req.params.jobId),
        validate(pipelineListQuery, req.query),
      ),
    ),
  );
  router.post('/applications/:applicationId/transition', pipelineAvailable, async (req, res) =>
    send(
      res,
      await pipeline.transition(
        context(res),
        id(req.params.applicationId),
        validate(stageTransitionInput, req.body),
      ),
    ),
  );
  router.get('/applications/:applicationId/stage-history', pipelineAvailable, async (req, res) =>
    send(
      res,
      await pipeline.history(
        context(res),
        id(req.params.applicationId),
        validate(pipelinePageQuery, req.query),
      ),
    ),
  );
  router.get('/applications/:applicationId/notes', pipelineAvailable, async (req, res) =>
    send(
      res,
      await pipeline.notes(
        context(res),
        id(req.params.applicationId),
        validate(pipelinePageQuery, req.query),
      ),
    ),
  );
  router.post('/applications/:applicationId/notes', pipelineAvailable, async (req, res) =>
    send(
      res,
      await pipeline.createNote(
        context(res),
        id(req.params.applicationId),
        validate(noteCreateInput, req.body),
      ),
      201,
    ),
  );
  router.patch('/applications/:applicationId/notes/:noteId', pipelineAvailable, async (req, res) =>
    send(
      res,
      await pipeline.updateNote(
        context(res),
        id(req.params.applicationId),
        id(req.params.noteId),
        validate(noteUpdateInput, req.body),
      ),
    ),
  );
  router.get('/applications', async (req, res) =>
    send(res, await service.applications(context(res), validate(applicationQuery, req.query))),
  );
  router.get('/applications/:applicationId', async (req, res) =>
    send(res, await service.application(context(res), id(req.params.applicationId))),
  );
  router.post('/applications', async (req, res) =>
    send(res, await service.manual(context(res), validate(manualApplicationInput, req.body)), 201),
  );
  router.post(
    '/applications/:applicationId/resume',
    (_req, _res, next) => {
      if (!uploadsEnabled)
        throw new AppError(403, 'RESUMES_DISABLED', 'Resume uploads are unavailable.');
      next();
    },
    limitedUpload(maxBytes),
    async (req, res) =>
      send(
        res,
        await service.attach(
          context(res),
          id(req.params.applicationId),
          validate(resumeInput, req.body),
        ),
        201,
      ),
  );
  router.get('/applications/:applicationId/resume', async (req, res) => {
    const bytes = await service.download(context(res), id(req.params.applicationId));
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': 'attachment; filename="resume.pdf"',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    res.end(bytes);
  });
  router.delete('/applications/:applicationId/resume', async (req, res) =>
    send(res, await service.expireResume(context(res), id(req.params.applicationId)), 202),
  );
  return router;
}

export const dataUseNotice = {
  version: dataUseNoticeVersion,
  text: 'Your contact details and any documents you provide will be shared with the organization responsible for this posting to review your application. Use synthetic information in this development environment.',
};
export function mountPublicApplications(router: Router, service: Service, maxBytes: number) {
  router.get('/application-notice', (_req, res) => send(res, dataUseNotice));
  router.post(
    '/:organizationPublicId/jobs/:jobPublicId/applications',
    rateLimit({
      windowMs: 60000,
      limit: 8,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      validate: { xForwardedForHeader: false, forwardedHeader: false },
      handler(_req, _res, next) {
        next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please try again later.'));
      },
    }),
    limitedUpload(maxBytes),
    async (req, res) => {
      const org = validate(publicIdSchema, req.params.organizationPublicId);
      const job = validate(publicIdSchema, req.params.jobPublicId);
      send(
        res,
        await service.publicSubmit(
          org,
          job,
          validate(publicApplicationInput, req.body),
          requestId(res),
        ),
        202,
      );
    },
  );
}
