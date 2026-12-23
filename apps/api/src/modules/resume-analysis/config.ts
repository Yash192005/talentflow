import { z } from 'zod';
import { isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';

export const syntheticDb = 'talentflow_synthetic_ai';
export const analysisEngineVersion = 1;
export const maxPdfBytes = 5 * 1024 * 1024;
export const maxAttempts = 3;
export const maxManualRetries = 2;
export const leaseMs = 60_000;

const options = z.object({
  AI_RESUME_MODE: z.enum(['disabled', 'local', 'gemini']).default('disabled'),
  AI_RESUME_CONCURRENCY: z.coerce.number().int().min(1).max(4).default(1),
  AI_RESUME_DAILY_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
  AI_RESUME_STORAGE_ROOT: z.string().refine(isAbsolute).optional(),
  GEMINI_RESUME_MODEL: z
    .enum(['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'])
    .default('gemini-3.5-flash-lite'),
  GEMINI_API_KEY: z.string().trim().min(1).optional(),
  AI_RESUME_SYNTHETIC_HASHES: z
    .string()
    .optional()
    .transform(
      (value) =>
        value
          ?.split(',')
          .map((hash) => hash.trim())
          .filter(Boolean) ?? [],
    )
    .pipe(z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(50)),
});
export function eligibleDatabase(uri: string) {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  return (
    url.protocol === 'mongodb:' &&
    url.hostname === '127.0.0.1' &&
    url.pathname === '/' + syntheticDb &&
    !url.username &&
    !url.password &&
    !url.hash &&
    [...url.searchParams.keys()].every(
      (option) => option === 'replicaSet' || option === 'directConnection',
    )
  );
}

export function analysisConnectionUri(uri: string) {
  const url = new URL(uri);
  url.searchParams.set('directConnection', 'true');
  return url.href;
}

export function analysisConfig(env: NodeJS.ProcessEnv, environment: string, uri: string) {
  if (environment === 'production') return null;
  const parsed = options.safeParse(env);
  if (!parsed.success) throw new Error('Invalid resume analysis configuration.');
  const config = parsed.data;
  if (config.AI_RESUME_MODE === 'disabled') return null;
  if (!eligibleDatabase(uri))
    throw new Error('Resume analysis requires the dedicated loopback synthetic database.');
  if (
    config.AI_RESUME_MODE === 'gemini' &&
    (!config.GEMINI_API_KEY || !config.AI_RESUME_SYNTHETIC_HASHES.length)
  )
    throw new Error(
      'Gemini resume analysis requires an API key and approved synthetic fixture hashes.',
    );
  return config;
}

export type AnalysisConfig = NonNullable<ReturnType<typeof analysisConfig>>;
export const syntheticResumeRoot = (config: AnalysisConfig) =>
  config.AI_RESUME_STORAGE_ROOT ?? join(homedir(), '.talentflow-private', 'synthetic-ai-resumes');
