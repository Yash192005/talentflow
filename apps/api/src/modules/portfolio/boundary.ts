import type { RequestHandler } from 'express';
import { AppError } from '../../lib/app-error.js';

const health = /^\/api\/v1\/(?:health|ready)\/?$/;
const reads = /^\/api\/v1\/(?:organizations(?:\/|$)|auth\/(?:me|sessions|email\/capabilities)\/?$)/;
const writes = /^\/api\/v1\/auth\/(?:login|logout)\/?$/;

export const readOnlyPortfolio: RequestHandler = (req, _res, next) => {
  const allowed =
    req.method === 'GET' || req.method === 'HEAD'
      ? health.test(req.path) || reads.test(req.path)
      : req.method === 'POST' && writes.test(req.path);
  if (!allowed)
    throw new AppError(
      403,
      'PORTFOLIO_READ_ONLY',
      'The portfolio only permits viewing synthetic records.',
    );
  next();
};
