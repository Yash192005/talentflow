import { setTimeout as wait } from 'node:timers/promises';
import { writeFile } from 'node:fs/promises';
import { runtimeConfig } from './config/runtime.js';
import { createDatabase } from './database/mongo.js';
import { createLogger } from './lib/logger.js';
import { candidateModels } from './modules/candidates/models.js';
import { privateResumeStorage } from './modules/candidates/private-storage.js';
import { purgeExpiredResumes } from './modules/candidates/retention.js';

const logger = createLogger('info');
async function main() {
  const { config, hardening } = runtimeConfig(process.env);
  if (!hardening?.storage) throw new Error('Managed resume retention is disabled.');
  const storage = privateResumeStorage(hardening.storage);
  const db = createDatabase(config.MONGODB_URI, logger);
  const models = candidateModels(db.connection);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    await db.start();
    while (!controller.signal.aborted) {
      try {
        if (db.available()) {
          const result = await purgeExpiredResumes(
            db.connection,
            models,
            storage,
            controller.signal,
          );
          if (!result.failures)
            await writeFile('/tmp/talentflow-retention-ready', '', { mode: 0o600 });
          if (result.removed || result.failures)
            logger.info({ event: 'resume_retention_batch', ...result });
        }
      } catch {
        logger.warn({ event: 'resume_retention_unavailable' });
      }
      await wait(30_000, undefined, { signal: controller.signal }).catch(() => undefined);
    }
  } finally {
    await db.stop();
  }
}
void main().catch(() => {
  logger.fatal({ event: 'resume_retention_startup_failed' });
  process.exitCode = 1;
});
