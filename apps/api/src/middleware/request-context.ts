import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { RequestHandler, Response } from 'express';
import type { Logger } from 'pino';

export function requestId(response: Response): string {
  return String(response.getHeader('X-Request-ID'));
}

export function requestContext(logger: Logger): RequestHandler {
  return (request, response, next) => {
    const id = randomUUID();
    const started = performance.now();
    response.setHeader('X-Request-ID', id);
    response.on('finish', () => {
      logger.info({
        event: 'http_request',
        requestId: id,
        method: request.method,
        statusCode: response.statusCode,
        durationMs: Math.round(performance.now() - started),
      });
    });
    next();
  };
}
