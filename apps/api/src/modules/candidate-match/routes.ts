import { Router, type Response } from 'express';
import { matchInput, matchReviewInput, organizationIdSchema } from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import { send } from '../../lib/api-response.js';
import { validate } from '../auth/validation.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext } from '../organizations/scope.js';
import type { CandidateMatchService } from './service.js';

export function candidateMatchRouter(
  service: CandidateMatchService | undefined,
  context: (res: Response) => TenantContext,
) {
  const router = Router();
  const path = '/applications/:applicationId/match';
  router.use(path, (_req, res, next) => {
    requirePermission(context(res).role, 'candidate:manage');
    if (!service)
      throw new AppError(
        403,
        'MATCH_DISABLED',
        'Candidate matching is unavailable in this environment.',
      );
    next();
  });
  router.get(path, async (req, res) =>
    send(
      res,
      await service!.get(context(res), validate(organizationIdSchema, req.params.applicationId)),
    ),
  );
  router.post(path, async (req, res) =>
    send(
      res,
      await service!.create(
        context(res),
        validate(organizationIdSchema, req.params.applicationId),
        validate(matchInput, req.body),
      ),
    ),
  );
  router.post(path + '/review', async (req, res) =>
    send(
      res,
      await service!.review(
        context(res),
        validate(organizationIdSchema, req.params.applicationId),
        validate(matchReviewInput, req.body),
      ),
    ),
  );
  return router;
}
