import { Router } from 'express';
import { requestId } from '../../middleware/request-context.js';
import type { createSystemService } from './system.service.js';

export function createSystemRouter(service: ReturnType<typeof createSystemService>) {
  const router = Router();
  router.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.get('/health', (_request, response) => {
    response.json({
      success: true,
      data: service.health(),
      meta: { requestId: requestId(response) },
    });
  });
  router.get('/ready', async (_request, response) => {
    const data = await service.readiness();
    response.status(data.status === 'ready' ? 200 : 503).json({
      success: true,
      data,
      meta: { requestId: requestId(response) },
    });
  });
  return router;
}
