import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { parseEnvironment } from '../../config/env.js';

export const portfolioEmail = 'reviewer@talentflow.example.invalid';

export function portfolioRuntime(env: NodeJS.ProcessEnv) {
  if (env.TALENTFLOW_PORTFOLIO !== 'on') return null;
  const config = parseEnvironment(env);
  const uri = config.MONGODB_URI;
  const storage = env.PORTFOLIO_RESUME_ROOT;
  if (
    config.NODE_ENV !== 'production' ||
    !/^mongodb:\/\/127\.0\.0\.1:\d{1,5}\/talentflow_portfolio_demo\?replicaSet=[A-Za-z0-9_-]+&directConnection=true$/.test(
      uri,
    ) ||
    !storage ||
    !isAbsolute(storage) ||
    (env.PRODUCTION_EMAIL && env.PRODUCTION_EMAIL !== 'off') ||
    (env.PRODUCTION_ENROLLMENT && env.PRODUCTION_ENROLLMENT !== 'off') ||
    (env.PRODUCTION_RESUMES && env.PRODUCTION_RESUMES !== 'off') ||
    (env.AI_RESUME_MODE && env.AI_RESUME_MODE !== 'disabled') ||
    env.MONGODB_URI_FILE ||
    env.MONGODB_DNS_SERVER ||
    env.GEMINI_API_KEY ||
    env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
  )
    throw new Error(
      'Portfolio requires HTTPS, the dedicated loopback database and offline fixtures.',
    );
  return { config, storage };
}

export function portfolioConfig(env: NodeJS.ProcessEnv) {
  const runtime = portfolioRuntime(env);
  if (!runtime) return null;
  const file = env.PORTFOLIO_PASSWORD_FILE;
  let password: string;
  try {
    if (!file || !isAbsolute(file) || !statSync(file).isFile() || statSync(file).size > 80)
      throw new Error();
    password = readFileSync(file, 'utf8').trim();
    if (!/^[0-9a-f]{64}$/i.test(password)) throw new Error();
  } catch {
    throw new Error('Mount a generated 32-byte hex portfolio password.');
  }
  return { ...runtime, password };
}
