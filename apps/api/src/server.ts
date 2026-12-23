import { homedir } from 'node:os';
import { join } from 'node:path';
import { candidateModels } from './modules/candidates/models.js';
import {
  pairedResumeStorage,
  resumeCollectionOwner,
} from './modules/candidates/storage-ownership.js';
import dns from 'node:dns';
import { organizationModels } from './modules/organizations/models.js';
import { authModels } from './modules/auth/models.js';
import { jobModels } from './modules/jobs/models.js';
import { interviewModels } from './modules/interviews/models.js';
import { fileURLToPath } from 'node:url';
import { config as loadEnvironment } from 'dotenv';
import { createApp } from './app.js';
import { runtimeConfig } from './config/runtime.js';
import { createDatabase } from './database/mongo.js';
import { createLogger } from './lib/logger.js';
import {
  analysisConfig,
  analysisConnectionUri,
  syntheticResumeRoot,
} from './modules/resume-analysis/config.js';
import { analysisModels } from './modules/resume-analysis/models.js';
import { accountOwnership } from './modules/auth/ownership.js';
import { resendMailer } from './modules/auth/mail.js';
import { sharedAbuse } from './modules/operations/abuse.js';
import { checkProductionIndexes } from './modules/operations/schema.js';
import { privateResumeStorage } from './modules/candidates/private-storage.js';
import { portfolioConfig } from './modules/portfolio/config.js';
import { portfolioAbuse, seedPortfolio } from './modules/portfolio/seed.js';

// Resolve the API's .env consistently in both src/ and dist/, independent of the shell cwd.
if (process.env.NODE_ENV !== 'production')
  loadEnvironment({ path: fileURLToPath(new URL('../.env', import.meta.url)), quiet: true });
const startupLogger = createLogger('info');

function bootstrap() {
  let config;
  let hardening;
  let analysis;
  let portfolio: ReturnType<typeof portfolioConfig>;
  try {
    portfolio = portfolioConfig(process.env);
    ({ config, hardening } = portfolio
      ? { config: portfolio.config, hardening: null }
      : runtimeConfig(process.env));
    analysis = analysisConfig(process.env, config.NODE_ENV, config.MONGODB_URI);
  } catch (error) {
    startupLogger.fatal({ event: 'invalid_configuration', message: (error as Error).message });
    process.exitCode = 1;
    return;
  }

  const logger = createLogger(config.LOG_LEVEL);
  if (config.MONGODB_DNS_SERVER && config.MONGODB_URI.startsWith('mongodb+srv://')) {
    dns.setServers([config.MONGODB_DNS_SERVER]);
    dns.promises.setServers([config.MONGODB_DNS_SERVER]);
  }
  const database = createDatabase(
    analysis ? analysisConnectionUri(config.MONGODB_URI) : config.MONGODB_URI,
    logger,
    async (connection) => {
      if (portfolio && portfolioStorage) {
        await seedPortfolio(connection, portfolioStorage, portfolio.password);
        return;
      }
      if (hardening) {
        await checkProductionIndexes(connection);
        return;
      }
      await authModels(connection).ensureIndexes();
      await organizationModels(connection).ensureIndexes();
      await jobModels(connection).ensureIndexes();
      await candidateModels(connection).ensureIndexes();
      if (config.NODE_ENV !== 'production') await interviewModels(connection).ensureIndexes();
      if (analysis) await analysisModels(connection).ensureIndexes();
    },
  );
  const recruitment = candidateModels(database.connection);
  const portfolioStorage = portfolio
    ? pairedResumeStorage(portfolio.storage, () =>
        resumeCollectionOwner(database.connection, recruitment.Resume.collection.name),
      )
    : undefined;
  const models = authModels(database.connection);
  const mail = hardening?.email ? resendMailer(hardening.email) : undefined;
  const ownership =
    mail && hardening
      ? accountOwnership(database.connection, models, {
          mail,
          enrollment: hardening.enrollment,
          origin: config.WEB_ORIGIN[0]!,
          deliveryFailed: () => logger.warn({ event: 'account_email_delivery_failed' }),
        })
      : undefined;
  const abuse = portfolio
    ? portfolioAbuse(database.connection, portfolio.password)
    : hardening
      ? sharedAbuse(database.connection, hardening.abuse)
      : undefined;
  const remoteStorage = hardening?.storage ? privateResumeStorage(hardening.storage) : undefined;
  const auth = {
    models,
    config,
    available: database.available,
    ...(ownership ? { ownership } : {}),
    ...(mail ? { mail } : {}),
    ...(abuse ? { abuse } : {}),
  };
  let shuttingDown = false;
  const app = createApp({
    config,
    logger,
    database,
    portfolio: !!portfolio,
    ...(remoteStorage ? { privateResumesReady: remoteStorage.ready } : {}),
    auth,
    organizations: organizationModels(database.connection),
    jobs: jobModels(database.connection),
    ...(analysis || portfolio ? { analysis: analysisModels(database.connection) } : {}),
    candidates: {
      models: recruitment,
      maxBytes: config.RESUME_MAX_BYTES,
      ...(hardening?.storage ? { retentionDays: hardening.storage.retentionDays } : {}),
      storage:
        portfolioStorage ??
        (config.NODE_ENV === 'production'
          ? remoteStorage
          : pairedResumeStorage(
              analysis
                ? syntheticResumeRoot(analysis)
                : join(homedir(), '.talentflow-private', 'resumes'),
              () => resumeCollectionOwner(database.connection, recruitment.Resume.collection.name),
            )),
    },
    isShuttingDown: () => shuttingDown,
  });
  const server = app.listen(config.PORT, '127.0.0.1', () => {
    logger.info({ event: 'server_started', port: config.PORT, environment: config.NODE_ENV });
    void database.start();
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  server.keepAliveTimeout = 5000;

  async function shutdown(reason: string, exitCode: number) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ event: 'shutdown_started', reason });
    const deadline = setTimeout(() => {
      logger.fatal({ event: 'shutdown_deadline_exceeded' });
      server.closeAllConnections();
      process.exit(1);
    }, 10_000);
    deadline.unref();
    try {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      });
      await database.stop();
      clearTimeout(deadline);
      logger.info({ event: 'shutdown_complete' });
      process.exitCode = exitCode;
    } catch {
      logger.fatal({ event: 'shutdown_failed' });
      process.exit(1);
    }
  }

  server.on('error', () => {
    logger.fatal({ event: 'http_server_error' });
    void database.stop().finally(() => {
      process.exitCode = 1;
    });
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM', 0);
  });
  process.once('SIGINT', () => {
    void shutdown('SIGINT', 0);
  });
  process.once('uncaughtException', () => {
    void shutdown('uncaughtException', 1);
  });
  process.once('unhandledRejection', () => {
    void shutdown('unhandledRejection', 1);
  });
}

bootstrap();
