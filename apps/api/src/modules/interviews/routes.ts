import { Router, type Response } from 'express';
import {
  interviewCalendarQuery,
  interviewCreate,
  interviewFeedbackEdit,
  interviewFeedbackInput,
  interviewPageQuery,
  interviewReschedule,
  interviewTransition,
  organizationIdSchema,
} from '@talentflow/shared';
import { send } from '../../lib/api-response.js';
import { validate } from '../auth/validation.js';
import { AppError } from '../../lib/app-error.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext } from '../organizations/scope.js';
import type { InterviewService } from './service.js';

const id = (value: unknown) => validate(organizationIdSchema, value);
export function interviewRouter(
  service: InterviewService | undefined,
  context: (res: Response) => TenantContext,
) {
  const router = Router();
  router.use(['/interviews', '/applications/:applicationId/interviews'], (_req, res, next) => {
    requirePermission(context(res).role, 'candidate:manage');
    if (!service)
      throw new AppError(
        403,
        'INTERVIEWS_DISABLED',
        'Interviews are unavailable in this environment.',
      );
    next();
  });
  router.get('/interviews/interviewers', async (req, res) =>
    send(res, await service!.interviewers(context(res), validate(interviewPageQuery, req.query))),
  );
  router.get('/interviews', async (req, res) => {
    const query = validate(interviewCalendarQuery, req.query);
    send(res, await service!.list(context(res), query, query));
  });
  router.get('/applications/:applicationId/interviews', async (req, res) =>
    send(
      res,
      await service!.list(
        context(res),
        validate(interviewPageQuery, req.query),
        id(req.params.applicationId),
      ),
    ),
  );
  router.post('/interviews', async (req, res) =>
    send(res, await service!.create(context(res), validate(interviewCreate, req.body)), 201),
  );
  router.get('/interviews/:id', async (req, res) =>
    send(res, await service!.detail(context(res), id(req.params.id))),
  );
  router.patch('/interviews/:id', async (req, res) =>
    send(
      res,
      await service!.reschedule(
        context(res),
        id(req.params.id),
        validate(interviewReschedule, req.body),
      ),
    ),
  );
  router.post('/interviews/:id/outcome', async (req, res) =>
    send(
      res,
      await service!.transition(
        context(res),
        id(req.params.id),
        validate(interviewTransition, req.body),
      ),
    ),
  );
  router.get('/interviews/:id/history', async (req, res) =>
    send(
      res,
      await service!.history(
        context(res),
        id(req.params.id),
        validate(interviewPageQuery, req.query),
      ),
    ),
  );
  router.get('/interviews/:id/feedback', async (req, res) =>
    send(
      res,
      await service!.feedback(
        context(res),
        id(req.params.id),
        validate(interviewPageQuery, req.query),
      ),
    ),
  );
  router.post('/interviews/:id/feedback', async (req, res) =>
    send(
      res,
      await service!.saveFeedback(
        context(res),
        id(req.params.id),
        validate(interviewFeedbackInput, req.body),
      ),
      201,
    ),
  );
  router.patch('/interviews/:id/feedback/:feedbackId', async (req, res) =>
    send(
      res,
      await service!.saveFeedback(
        context(res),
        id(req.params.id),
        validate(interviewFeedbackEdit, req.body),
        id(req.params.feedbackId),
      ),
    ),
  );
  return router;
}
