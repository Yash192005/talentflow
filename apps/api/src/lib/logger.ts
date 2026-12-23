import pino from 'pino';
import type { Environment } from '../config/env.js';

export function createLogger(level: Environment['LOG_LEVEL']) {
  return pino({
    level,
    base: { service: 'talentflow-api' },
    redact: {
      paths: [
        'req',
        'request',
        'res',
        'response',
        'err',
        'error',
        'headers',
        'body',
        'email',
        'password',
        'token',
        'passwordHash',
        'authorization',
        'cookie',
        'uri',
        'storageKey',
        'resume',
        'prompt',
        'apiKey',
      ],
      remove: true,
    },
  });
}
