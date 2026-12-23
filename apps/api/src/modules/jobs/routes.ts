import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  createJobInputSchema,
  jobListQuerySchema,
  organizationIdSchema,
  transitionJobInputSchema,
  updateJobInputSchema,
} from '@talentflow/shared';
import { send } from '../../lib/api-response.js';
import { validate } from '../auth/validation.js';
import type { TenantContext } from '../organizations/scope.js';
import type { createJobService } from './service.js';

export function createJobsRouter(
  jobs: ReturnType<typeof createJobService>,
  context: (res: Response) => TenantContext,
) {
  const router = Router();
  router.post('/', async (req, res) =>
    send(
      res,
      await jobs.create(
        context(res),
        validate(createJobInputSchema, req.body),
        validate(z.uuidv4().optional(), req.get('Idempotency-Key')),
      ),
      201,
    ),
  );
  router.get('/', async (req, res) =>
    send(res, await jobs.list(context(res), validate(jobListQuerySchema, req.query))),
  );
  router.get('/:jobId', async (req, res) =>
    send(res, await jobs.get(context(res), validate(organizationIdSchema, req.params.jobId))),
  );
  router.patch('/:jobId', async (req, res) =>
    send(
      res,
      await jobs.update(
        context(res),
        validate(organizationIdSchema, req.params.jobId),
        validate(updateJobInputSchema, req.body),
      ),
    ),
  );
  router.post('/:jobId/transition', async (req, res) =>
    send(
      res,
      await jobs.transition(
        context(res),
        validate(organizationIdSchema, req.params.jobId),
        validate(transitionJobInputSchema, req.body),
      ),
    ),
  );
  return router;
}
