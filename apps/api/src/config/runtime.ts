import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { parseEnvironment } from './env.js';

function secret(env: NodeJS.ProcessEnv, name: string, mounted = false) {
  const file = env[name + '_FILE'];
  if (file && env[name]) throw new Error('Choose one source for ' + name + '.');
  if (file) {
    try {
      if (!isAbsolute(file) || !statSync(file).isFile() || statSync(file).size > 16_384)
        throw new Error();
      const value = readFileSync(file, 'utf8').trim();
      if (!value || /[\r\n]/.test(value)) throw new Error();
      return value;
    } catch {
      throw new Error('Could not read ' + name + ' secret.');
    }
  }
  if (mounted && env[name]) throw new Error('Use a mounted file for ' + name + '.');
  return env[name];
}

const production = z.object({
  PRODUCTION_EMAIL: z.enum(['off', 'resend']).default('off'),
  PRODUCTION_ENROLLMENT: z.enum(['off', 'on']).default('off'),
  PRODUCTION_RESUMES: z.enum(['off', 's3']).default('off'),
  EMAIL_FROM: z.email().optional(),
  S3_RESUME_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
    .optional(),
  S3_REGION: z
    .string()
    .regex(/^[a-z]{2}(?:-[a-z]+)+-\d$/)
    .optional(),
  S3_KMS_KEY_ARN: z
    .string()
    .regex(/^arn:aws:kms:[a-z0-9-]+:\d{12}:key\/[a-zA-Z0-9-]+$/)
    .optional(),
  CLAMD_SOCKET: z.string().refine(isAbsolute).optional(),
  RESUME_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).optional(),
});

function securedMongo(uri: string) {
  try {
    const target = new URL(uri);
    if (!target.username || !target.password || target.pathname.length < 2 || target.hash)
      return false;
    const options = [...target.searchParams].map(([key, value]) => [
      key.toLowerCase(),
      value.toLowerCase(),
    ]);
    if (
      options.some(([key]) =>
        /^tlsallow|^tlsinsecure|^directconnection$|^sslinvalid|^sslvalidate/.test(key!),
      )
    )
      return false;
    const tls = options.filter(([key]) => key === 'tls' || key === 'ssl');
    return target.protocol === 'mongodb+srv:'
      ? tls.length <= 1 && tls.every(([, value]) => value === 'true')
      : target.protocol === 'mongodb:' && tls.length === 1 && tls[0]?.[1] === 'true';
  } catch {
    return false;
  }
}

export function runtimeConfig(source: NodeJS.ProcessEnv) {
  const prod = source.NODE_ENV === 'production';
  const mongoUri = secret(source, 'MONGODB_URI', prod);
  const config = parseEnvironment({ ...source, MONGODB_URI: mongoUri });
  if (!prod) return { config, hardening: null };
  if (!securedMongo(config.MONGODB_URI) || config.MONGODB_DNS_SERVER)
    throw new Error('Production MongoDB requires a named database, credentials, and verified TLS.');
  if (source.AI_RESUME_MODE && source.AI_RESUME_MODE !== 'disabled')
    throw new Error('Production resume AI processing is unavailable.');
  if (source.NODE_TLS_REJECT_UNAUTHORIZED === '0')
    throw new Error('Production requires TLS certificate verification.');
  const result = production.safeParse(source);
  if (!result.success) throw new Error('Invalid production feature configuration.');
  const values = result.data;
  const abuse = secret(source, 'ABUSE_SECRET', true);
  if (!abuse || !/^[a-f0-9]{64}$/i.test(abuse))
    throw new Error('Production requires a mounted random 32-byte hex ABUSE_SECRET.');
  const mailKey =
    values.PRODUCTION_EMAIL === 'resend' ? secret(source, 'RESEND_API_KEY', true) : undefined;
  if (
    (values.PRODUCTION_EMAIL === 'resend' && (!mailKey || !values.EMAIL_FROM)) ||
    (values.PRODUCTION_ENROLLMENT === 'on' && !mailKey)
  )
    throw new Error('Production email and enrollment require a configured mail provider.');
  const storage =
    values.PRODUCTION_RESUMES === 's3'
      ? {
          bucket: values.S3_RESUME_BUCKET,
          region: values.S3_REGION,
          kmsKey: values.S3_KMS_KEY_ARN,
          scanner: values.CLAMD_SOCKET,
          retentionDays: values.RESUME_RETENTION_DAYS,
        }
      : null;
  if (
    storage &&
    (!storage.bucket ||
      !storage.region ||
      !storage.kmsKey ||
      !storage.scanner ||
      !storage.retentionDays)
  )
    throw new Error(
      'Production resume uploads require private storage, KMS, scanning, and retention.',
    );
  return {
    config,
    hardening: {
      abuse,
      enrollment: values.PRODUCTION_ENROLLMENT === 'on',
      email: mailKey && values.EMAIL_FROM ? { key: mailKey, from: values.EMAIL_FROM } : null,
      storage: storage
        ? {
            bucket: storage.bucket!,
            region: storage.region!,
            kmsKey: storage.kmsKey!,
            scanner: storage.scanner!,
            retentionDays: storage.retentionDays!,
          }
        : null,
    },
  };
}
