import type { RequestHandler } from 'express';
import type { Environment } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';

export function requireSecureAuth(config: Environment): RequestHandler {
  const host =
    config.NODE_ENV === 'production' && config.WEB_ORIGIN[0]
      ? new URL(config.WEB_ORIGIN[0]).host
      : '';
  return (req, _res, next) => {
    if (config.NODE_ENV === 'production') {
      const peer = req.socket.remoteAddress;
      const proxy = config.PRODUCTION_TLS_PROXY_IP;
      // Only the private listener's explicitly configured local peer may attest to TLS.
      // Do not enable Express trust proxy or derive throttle keys from forwarding headers.
      if (
        !proxy ||
        (peer !== proxy && peer !== '::ffff:' + proxy) ||
        req.get('X-Forwarded-Proto') !== 'https' ||
        req.get('Host')?.toLowerCase() !== host
      ) {
        throw new AppError(
          403,
          'HTTPS_REQUIRED',
          'Authentication requires the configured HTTPS proxy.',
        );
      }
    }
    next();
  };
}
