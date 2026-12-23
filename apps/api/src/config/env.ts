import { isIP } from 'node:net';
import { z } from 'zod';

const originSchema = z.url().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
}, 'Use an exact HTTP(S) origin without a path or trailing slash');

const environmentSchema = z
  .object({
    RESUME_MAX_BYTES: z.coerce
      .number()
      .int()
      .min(1024)
      .max(10 * 1024 * 1024)
      .default(5 * 1024 * 1024),
    SESSION_IDLE_MINUTES: z.coerce.number().int().min(1).max(1440).default(30),
    SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).max(720).default(12),
    MONGODB_DNS_SERVER: z
      .string()
      .refine((value) => isIP(value) !== 0)
      .optional(),
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PRODUCTION_TLS_PROXY_IP: z.literal('127.0.0.1').optional(),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    MONGODB_URI: z
      .string()
      .trim()
      .min(1)
      .refine(
        (value) => /^mongodb(?:\+srv)?:\/\/[^\s]+$/.test(value),
        'Use a MongoDB connection URI',
      ),
    WEB_ORIGIN: z
      .string()
      .transform((value) => value.split(',').map((origin) => origin.trim()))
      .pipe(z.array(originSchema).min(1)),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .refine(
    (env) =>
      env.NODE_ENV === 'production'
        ? env.WEB_ORIGIN.length === 1 && env.WEB_ORIGIN[0]?.startsWith('https://')
        : env.WEB_ORIGIN.every(
            (origin) =>
              URL.canParse(origin) &&
              ['localhost', '127.0.0.1', '[::1]'].includes(new URL(origin).hostname),
          ),
    { path: ['WEB_ORIGIN'] },
  )
  .refine(
    (env) => (env.NODE_ENV === 'production') === (env.PRODUCTION_TLS_PROXY_IP === '127.0.0.1'),
    { path: ['PRODUCTION_TLS_PROXY_IP'] },
  );

export type Environment = z.infer<typeof environmentSchema>;

export function parseEnvironment(input: Record<string, unknown>): Environment {
  const result = environmentSchema.safeParse(input);
  if (!result.success) {
    const fields = [...new Set(result.error.issues.map((issue) => issue.path[0]))].join(', ');
    throw new Error(`Invalid environment configuration. Check: ${fields}`);
  }
  return result.data;
}
