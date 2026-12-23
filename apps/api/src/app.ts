import { usesRecruitmentUploadParser } from './modules/candidates/routes.js';
import type { CandidateDependencies } from './modules/candidates/service.js';
import type { AnalysisModels } from './modules/resume-analysis/models.js';
import { authBoundary, createAuthRouter, type AuthDependencies } from './modules/auth/routes.js';
import express from 'express';
import { createOrganizationRouter } from './modules/organizations/routes.js';
import type { OrganizationModels } from './modules/organizations/models.js';
import type { JobModels } from './modules/jobs/models.js';
import { createCareersRouter } from './modules/jobs/careers.js';
import { requireSecureAuth } from './modules/auth/transport.js';
import cors from 'cors';
import helmet from 'helmet';
import type { Logger } from 'pino';
import type { Environment } from './config/env.js';
import type { DatabaseProbe } from './database/mongo.js';
import { AppError } from './lib/app-error.js';
import { errorHandler } from './middleware/error-handler.js';
import { requestContext } from './middleware/request-context.js';
import { httpMetrics } from './modules/operations/metrics.js';
import { readOnlyPortfolio } from './modules/portfolio/boundary.js';
import { createSystemRouter } from './modules/system/system.routes.js';
import { createSystemService } from './modules/system/system.service.js';

interface AppDependencies {
  config: Pick<Environment, 'WEB_ORIGIN'>;
  database: DatabaseProbe;
  auth?: AuthDependencies;
  organizations?: OrganizationModels;
  jobs?: JobModels;
  candidates?: CandidateDependencies;
  analysis?: AnalysisModels;
  logger: Logger;
  privateResumesReady?: () => Promise<boolean>;
  portfolio?: boolean;
  isShuttingDown?: () => boolean;
}

export function createApp({
  config,
  database,
  logger,
  auth,
  organizations,
  jobs,
  candidates,
  analysis,
  privateResumesReady,
  portfolio = false,
  isShuttingDown = () => false,
}: AppDependencies) {
  const app = express();
  const metrics = httpMetrics();
  app.disable('x-powered-by');
  app.use(requestContext(logger));
  app.use(metrics.observe);
  app.get('/_internal/metrics', metrics.read);
  app.use(helmet());
  const authPath = '/api/v1/auth';
  const organizationPath = '/api/v1/organizations';
  const protectedPaths = [authPath, organizationPath];
  app.use(protectedPaths, (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  if (auth) app.use(protectedPaths, requireSecureAuth(auth.config));
  if (portfolio) app.use(readOnlyPortfolio);
  app.use(
    cors<express.Request>((req, callback) => {
      const origin = req.get('Origin');
      if (origin && !config.WEB_ORIGIN.includes(origin)) {
        return callback(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed.'));
      }
      const sensitive = /^\/api\/v1\/(?:auth|organizations)(?:\/|$)/i.test(req.path);
      const jobCreation = /^\/api\/v1\/organizations\/[^/]+\/jobs\/?$/i.test(req.path);
      callback(null, {
        origin: true,
        credentials: sensitive,
        methods: sensitive
          ? ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS']
          : ['GET', 'HEAD', 'OPTIONS'],
        allowedHeaders: [
          'Content-Type',
          'X-TalentFlow-CSRF',
          'X-TalentFlow-Session',
          ...(jobCreation ? ['Idempotency-Key'] : []),
        ],
        exposedHeaders: ['X-Request-ID'],
        maxAge: 600,
      });
    }),
  );
  app.use(protectedPaths, authBoundary);
  const parseJson = express.json({ limit: '32kb' });
  const recruitment =
    auth?.config.NODE_ENV === 'production' && !portfolio && candidates && !candidates.retentionDays
      ? { ...candidates, storage: undefined }
      : candidates;
  app.use((req, res, next) =>
    recruitment && usesRecruitmentUploadParser(req.method, req.path)
      ? next()
      : parseJson(req, res, next),
  );
  if (auth) app.use(authPath, createAuthRouter(auth));
  if (auth && organizations)
    app.use(
      organizationPath,
      createOrganizationRouter(auth, organizations, jobs, recruitment, analysis, portfolio),
    );
  if (auth && organizations && jobs)
    app.use(
      '/api/v1/public/careers',
      createCareersRouter(jobs, organizations, auth.config.NODE_ENV, auth.available, recruitment),
    );
  app.use(
    '/api/v1',
    createSystemRouter(createSystemService(database, isShuttingDown, privateResumesReady)),
  );
  app.use((_request, _response, next) => {
    next(new AppError(404, 'NOT_FOUND', 'The requested resource was not found.'));
  });
  app.use(errorHandler(logger));
  return app;
}
