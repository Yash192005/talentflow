import { createPipelineService } from '../candidates/pipeline.js';
import { analyticsRouter } from '../analytics/routes.js';
import { analyticsService } from '../analytics/service.js';
import { interviewModels } from '../interviews/models.js';
import { interviewRouter } from '../interviews/routes.js';
import { interviewService } from '../interviews/service.js';
import { candidateMatchRouter } from '../candidate-match/routes.js';
import { candidateMatchService } from '../candidate-match/service.js';
import { createCandidateRouter } from '../candidates/routes.js';
import { createRecruitmentService, type CandidateDependencies } from '../candidates/service.js';
import { analysisRouter } from '../resume-analysis/routes.js';
import type { AnalysisModels } from '../resume-analysis/models.js';
import { Router, type RequestHandler, type Response } from 'express';
import { AppError } from '../../lib/app-error.js';
import { send } from '../../lib/api-response.js';
import { requestId } from '../../middleware/request-context.js';
import { identity, sessionContext } from '../auth/session-context.js';
import type { AuthDependencies } from '../auth/routes.js';
import { createAuthService } from '../auth/service.js';
import { validate } from '../auth/validation.js';
import type { JobModels } from '../jobs/models.js';
import { createJobsRouter } from '../jobs/routes.js';
import { createJobService } from '../jobs/service.js';
import { createInvitationService } from './invitations.js';
import type { OrganizationModels } from './models.js';
import { createOrganizationService } from './service.js';
import { createTenantScope, type TenantContext } from './scope.js';
import * as input from './validation.js';

export function createOrganizationRouter(
  auth: AuthDependencies,
  models: OrganizationModels,
  jobs?: JobModels,
  candidates?: CandidateDependencies,
  analysis?: AnalysisModels,
  portfolio = false,
) {
  const router = Router();
  const service = createAuthService(auth.models, auth.config);
  const scope = createTenantScope(models, service.assertActive);
  const organization = createOrganizationService(models, auth.models, scope);
  const invitations = createInvitationService(models, auth.models, scope);
  const { authenticate } = sessionContext(service, auth.config.NODE_ENV);
  router.use((_req, _res, next) => {
    if (!auth.available())
      throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Database temporarily unavailable.');
    next();
  }, authenticate(true));

  const developmentInvitations: RequestHandler = (_req, _res, next) => {
    if (auth.config.NODE_ENV === 'production' && (!auth.mail || !auth.abuse))
      throw new AppError(403, 'INVITATIONS_DISABLED', 'Invitations are unavailable in production.');
    next();
  };

  router.post('/', async (req, res) => {
    const { name } = validate(input.organizationInput, req.body);
    send(res, await organization.create(identity(res), name, requestId(res)), 201);
  });
  router.get('/', async (req, res) => {
    send(res, await organization.list(identity(res), validate(input.pagination, req.query)));
  });

  // The authenticated recipient is expected not to be an active member yet.
  router.post('/:organizationId/invitations/accept', developmentInvitations, async (req, res) => {
    const organizationId = validate(input.identifier, req.params.organizationId);
    const { token } = validate(input.acceptInput, req.body);
    send(
      res,
      await invitations.accept(
        { organizationId, actor: identity(res), requestId: requestId(res) },
        token,
      ),
    );
  });

  const tenant: RequestHandler = async (req, res, next) => {
    const organizationId = validate(input.identifier, req.params.organizationId);
    res.locals.tenant = await scope.authorize({
      organizationId,
      actor: identity(res),
      requestId: requestId(res),
    });
    next();
  };
  function context(res: Response): TenantContext {
    if (!res.locals.tenant)
      throw new AppError(404, 'ORGANIZATION_NOT_FOUND', 'Organization not found.');
    return res.locals.tenant;
  }
  const scoped = Router();
  const previewFeatures = portfolio || auth.config.NODE_ENV !== 'production';
  const interviews =
    candidates && jobs && previewFeatures
      ? interviewService(
          interviewModels(models.connection),
          candidates.models,
          jobs,
          models,
          auth.models,
          scope,
        )
      : undefined;
  const matching =
    analysis && candidates && jobs && previewFeatures
      ? candidateMatchService(analysis, candidates.models, jobs, scope)
      : undefined;
  router.use('/:organizationId', tenant, scoped);
  if (jobs) scoped.use('/jobs', createJobsRouter(createJobService(jobs, models, scope), context));

  if (jobs && candidates)
    scoped.use(
      createCandidateRouter(
        createRecruitmentService(candidates, jobs, models, scope),
        createPipelineService(candidates.models, jobs, scope),
        context,
        candidates.maxBytes,
        !!candidates.storage,
        previewFeatures,
        matching,
      ),
    );
  if (candidates) scoped.use(candidateMatchRouter(matching, context));
  if (candidates) scoped.use(interviewRouter(interviews, context));
  if (candidates)
    scoped.use(
      analyticsRouter(
        jobs && previewFeatures
          ? analyticsService(candidates.models, jobs, interviewModels(models.connection), scope)
          : undefined,
        context,
      ),
    );
  if (candidates)
    scoped.use(analysisRouter(analysis, candidates.models, scope, context, !previewFeatures));

  scoped.get('/', async (_req, res) => send(res, await organization.get(context(res))));
  scoped.patch('/', async (req, res) => {
    const { name } = validate(input.organizationInput, req.body);
    send(res, await organization.update(context(res), name));
  });
  scoped.get('/members', async (req, res) =>
    send(res, await organization.members(context(res), validate(input.pagination, req.query))),
  );
  scoped.patch('/members/:memberId', async (req, res) => {
    const id = validate(input.identifier, req.params.memberId);
    const { role } = validate(input.roleInput, req.body);
    send(res, await organization.changeRole(context(res), id, role));
  });
  scoped.delete('/members/:memberId', async (req, res) => {
    validate(input.emptyInput, req.body ?? {});
    send(
      res,
      await organization.remove(context(res), validate(input.identifier, req.params.memberId)),
    );
  });
  scoped.post('/leave', async (req, res) => {
    validate(input.emptyInput, req.body);
    send(res, await organization.leave(context(res)));
  });

  scoped.use('/invitations', developmentInvitations);
  scoped.post('/invitations', async (req, res) => {
    const fields = validate(input.invitationInput, req.body);
    const ctx = context(res);
    if (auth.config.NODE_ENV === 'production') {
      await auth.abuse!.check('workspace-invite', ctx.organizationId, 20);
      const { token, link, ...record } = await invitations.create(ctx, fields);
      if (!token) throw new Error('Invitation token missing.');
      await auth.mail!({
        to: fields.email,
        subject: 'TalentFlow workspace invitation',
        link: new URL(link, auth.config.WEB_ORIGIN[0]!).toString(),
      });
      send(res, { ...record, delivered: true }, 201);
      return;
    }
    send(res, await invitations.create(ctx, fields), 201);
  });
  scoped.get('/invitations', async (req, res) =>
    send(res, await invitations.list(context(res), validate(input.pagination, req.query))),
  );
  scoped.delete('/invitations/:invitationId', async (req, res) => {
    validate(input.emptyInput, req.body ?? {});
    send(
      res,
      await invitations.revoke(context(res), validate(input.identifier, req.params.invitationId)),
    );
  });
  scoped.get('/audit-events', async (req, res) =>
    send(res, await organization.events(context(res), validate(input.pagination, req.query))),
  );
  return router;
}
