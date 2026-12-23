import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { config as loadEnvironment } from 'dotenv';
import { createDatabase } from './database/mongo.js';
import { createLogger } from './lib/logger.js';
import { candidateModels } from './modules/candidates/models.js';
import {
  pairedResumeStorage,
  resumeCollectionOwner,
} from './modules/candidates/storage-ownership.js';
import { parseEnvironment } from './config/env.js';
import {
  analysisConfig,
  analysisConnectionUri,
  syntheticResumeRoot,
} from './modules/resume-analysis/config.js';
import { analysisModels } from './modules/resume-analysis/models.js';
import { analysisProcessor } from './modules/resume-analysis/processor.js';
import { geminiProvider, localAnalysisProvider } from './modules/resume-analysis/provider.js';
import { analysisQueue } from './modules/resume-analysis/queue.js';
import { portfolioRuntime } from './modules/portfolio/config.js';

if (process.env.NODE_ENV !== 'production')
  loadEnvironment({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const logger = createLogger('info');
async function main() {
  const portfolio = portfolioRuntime(process.env);
  const env = portfolio?.config ?? parseEnvironment(process.env);
  const settings = analysisConfig(process.env, env.NODE_ENV, env.MONGODB_URI);
  if (!settings && !portfolio) throw new Error('Worker disabled.');
  const concurrency = settings?.AI_RESUME_CONCURRENCY ?? 1;
  const database = createDatabase(
    analysisConnectionUri(env.MONGODB_URI),
    logger,
    async (connection) => {
      await candidateModels(connection).ensureIndexes();
      await analysisModels(connection).ensureIndexes();
    },
  );
  const candidates = candidateModels(database.connection);
  const storage = pairedResumeStorage(portfolio?.storage ?? syntheticResumeRoot(settings!), () =>
    resumeCollectionOwner(database.connection, candidates.Resume.collection.name),
  );
  const queue = analysisQueue(analysisModels(database.connection));
  const external = settings?.AI_RESUME_MODE === 'gemini';
  const processJob = analysisProcessor({
    candidates,
    storage,
    queue,
    provider: external
      ? geminiProvider(settings.GEMINI_RESUME_MODEL, settings.GEMINI_API_KEY!)
      : localAnalysisProvider,
    ...(external
      ? {
          external: {
            hashes: settings.AI_RESUME_SYNTHETIC_HASHES,
            dailyLimit: settings.AI_RESUME_DAILY_LIMIT,
          },
        }
      : {}),
  });
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  await database.start();
  logger.info({ event: 'resume_worker_started', concurrency });
  async function poll() {
    while (!shutdown.signal.aborted) {
      try {
        const job = database.available() ? await queue.claim() : null;
        if (job) {
          await processJob(job, shutdown.signal);
          continue;
        }
      } catch {
        logger.warn({ event: 'resume_worker_queue_unavailable' });
      }
      await wait(1000, undefined, { signal: shutdown.signal }).catch(() => undefined);
    }
  }
  try {
    await Promise.all(Array.from({ length: concurrency }, () => poll()));
  } finally {
    await database.stop();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}
void main().catch(() => {
  logger.fatal({ event: 'resume_worker_startup_failed' });
  process.exitCode = 1;
});
