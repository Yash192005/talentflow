import { Router, type Response } from 'express';
import { analyticsQuery } from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import { send } from '../../lib/api-response.js';
import { validate } from '../auth/validation.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext } from '../organizations/scope.js';
import type { analyticsService } from './service.js';

export function analyticsRouter(
  service: ReturnType<typeof analyticsService> | undefined,
  context: (res: Response) => TenantContext,
) {
  const router = Router();
  router.get('/analytics', async (req, res) => {
    const tenant = context(res);
    requirePermission(tenant.role, 'candidate:manage');
    if (!service)
      throw new AppError(
        403,
        'ANALYTICS_DISABLED',
        'Recruitment analytics is unavailable in this environment.',
      );
    send(res, await service(tenant, validate(analyticsQuery, req.query)));
  });
  return router;
}
