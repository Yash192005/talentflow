import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { AppError } from '../../lib/app-error.js';
import { send } from '../../lib/api-response.js';
import { identity, sessionContext } from './session-context.js';
import type { Environment } from '../../config/env.js';
import { createAuthService } from './service.js';
import type { AuthModels } from './models.js';
import type { AccountOwnership } from './ownership.js';
import type { Mailer } from './mail.js';
import type { SharedAbuse } from '../operations/abuse.js';
import * as input from './validation.js';

export interface AuthDependencies {
  models: AuthModels;
  config: Environment;
  available: () => boolean;
  ownership?: AccountOwnership;
  mail?: Mailer;
  abuse?: SharedAbuse;
}

function limit(count: number) {
  return rateLimit({
    windowMs: 15 * 60000,
    limit: count,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    validate: { xForwardedForHeader: false, forwardedHeader: false },
    handler(_req, _res, next) {
      next(new AppError(429, 'RATE_LIMITED', 'Too many attempts. Try again later.'));
    },
  });
}

export function createAuthRouter({
  models,
  config,
  available,
  abuse,
  ownership,
}: AuthDependencies) {
  const router = Router();
  const service = createAuthService(models, config);
  const secure = config.NODE_ENV === 'production';
  const { name, cookie, token, authenticate } = sessionContext(service, config.NODE_ENV);

  if (secure)
    router.post('/register', () => {
      throw new AppError(403, 'REGISTRATION_DISABLED', 'Public registration is not available.');
    });

  router.use((_req, _res, next) => {
    if (!available())
      throw new AppError(503, 'DATABASE_UNAVAILABLE', 'Database temporarily unavailable.');
    next();
  });
  router.post('/register', limit(5), async (req, res) => {
    await service.register(input.validate(input.registration, req.body));
    send(res, { message: 'If eligible, you can now sign in.' }, 202);
  });
  router.get('/email/capabilities', (_req, res) =>
    send(res, { enroll: !!ownership?.enrollment, recover: !!ownership }),
  );
  router.post('/email/request', async (req, res) => {
    const data = input.validate(input.emailRequest, req.body);
    if (!ownership || !abuse || (data.purpose === 'enroll' && !ownership.enrollment))
      throw new AppError(403, 'ACCOUNT_EMAIL_DISABLED', 'This email action is unavailable.');
    await abuse.check('account-email-' + data.purpose, data.email, 3);
    await ownership.request(data.email, data.purpose);
    send(res, { accepted: true }, 202);
  });
  router.post('/email/complete', async (req, res) => {
    const data = input.validate(input.emailComplete, req.body);
    if (!ownership || !abuse || (data.purpose === 'enroll' && !ownership.enrollment))
      throw new AppError(403, 'ACCOUNT_EMAIL_DISABLED', 'This email action is unavailable.');
    await abuse.check('account-email-complete', data.token, 3);
    await ownership.complete(data);
    send(res, { completed: true });
  });
  router.post('/login', abuse ? (_req, _res, next) => next() : limit(10), async (req, res) => {
    const credentials = input.validate(input.login, req.body);
    await abuse?.check('login', credentials.email, 10);
    const result = await service.login(credentials, token(req));
    res.cookie(name, result.token, { ...cookie, expires: result.expiresAt });
    send(res, result.data);
  });
  router.get('/me', authenticate(), (_req, res) => {
    const { user, sessionId } = identity(res);
    send(res, { user, sessionId });
  });
  router.patch('/me', authenticate(true), async (req, res) => {
    const { fullName } = input.validate(input.profile, req.body);
    send(res, { user: await service.update(identity(res), fullName) });
  });
  router.post('/change-password', authenticate(true), limit(5), async (req, res) => {
    await abuse?.check('change-password', identity(res).user.id, 5);
    await service.changePassword(identity(res), input.validate(input.changePassword, req.body));
    res.clearCookie(name, cookie);
    send(res, { reauthenticate: true });
  });
  router.get('/sessions', authenticate(true), async (_req, res) => {
    send(res, { sessions: await service.list(identity(res)) });
  });
  router.delete('/sessions/:sessionId', authenticate(true), async (req, res) => {
    const id = input.validate(input.sessionId, req.params.sessionId);
    const actor = identity(res);
    await service.revoke(actor, id);
    if (id === actor.sessionId) res.clearCookie(name, cookie);
    send(res, { revoked: true });
  });
  router.post('/logout', authenticate(true), async (_req, res) => {
    const actor = identity(res);
    await service.revoke(actor, actor.sessionId);
    res.clearCookie(name, cookie);
    send(res, { revoked: true });
  });
  return router;
}

export const authBoundary: RequestHandler = (req, _res, next) => {
  const origin = req.get('Origin');
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

  if (write && (!origin || req.get('X-TalentFlow-CSRF') !== '1')) {
    throw new AppError(403, 'CSRF_REJECTED', 'Request origin or CSRF header is invalid.');
  }
  if (
    write &&
    req.method !== 'DELETE' &&
    req.path.toLowerCase() !== '/logout' &&
    !req.is('application/json')
  ) {
    throw new AppError(415, 'JSON_REQUIRED', 'Send a JSON request body.');
  }
  next();
};
