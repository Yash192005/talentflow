import { parseCookie } from 'cookie';
import type { Request, RequestHandler, Response } from 'express';
import type { Environment } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import type { createAuthService, Identity } from './service.js';

export function sessionContext(
  service: ReturnType<typeof createAuthService>,
  mode: Environment['NODE_ENV'],
) {
  const secure = mode === 'production';
  const name = secure ? '__Host-tf_session' : 'tf_session';
  const cookie = { httpOnly: true, secure, sameSite: 'lax', path: '/' } as const;
  const token = (req: Request) => parseCookie(req.headers.cookie ?? '')[name];

  function authenticate(bound = false): RequestHandler {
    return async (req, res, next) => {
      res.locals.identity = await service.authenticate(
        token(req),
        bound ? { expectedSession: req.get('X-TalentFlow-Session') ?? '' } : undefined,
      );
      next();
    };
  }

  return { name, cookie, token, authenticate };
}

export function identity(res: Response): Identity {
  if (!res.locals.identity) throw new AppError(401, 'AUTH_REQUIRED', 'Sign in to continue.');
  return res.locals.identity;
}
