import mongoose from 'mongoose';
import type { Logger } from 'pino';

export interface DatabaseProbe {
  isReady(): Promise<boolean>;
}

export function createDatabase(
  uri: string,
  logger: Logger,
  initialize?: (connection: mongoose.Connection) => Promise<void>,
) {
  const connection = mongoose.createConnection();
  let initialized = !initialize;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  connection.on('error', () => logger.warn({ event: 'database_connection_error' }));
  connection.on('disconnected', () => logger.warn({ event: 'database_disconnected' }));
  connection.on('connected', () => logger.info({ event: 'database_connected' }));

  async function start(): Promise<void> {
    if (stopped) return;
    try {
      if (connection.readyState !== 1)
        await connection.openUri(uri, {
          serverSelectionTimeoutMS: 5000,
          connectTimeoutMS: 5000,
          socketTimeoutMS: 5000,
          waitQueueTimeoutMS: 1500,
          maxAdaptiveRetries: 0,
          readPreference: 'primary',
          maxPoolSize: 10,
          bufferCommands: false,
          autoIndex: false,
        });
      if (stopped) return;
      await initialize?.(connection);
      initialized = true;
    } catch {
      if (stopped) return;
      logger.warn({
        event:
          connection.readyState === 1
            ? 'database_initialization_failed'
            : 'database_connection_failed',
        retryInMs: 5000,
      });
      retry = setTimeout(() => {
        void start();
      }, 5000);
      retry.unref();
    }
  }

  return {
    start,
    connection,
    available: () => initialized && !stopped && connection.readyState === 1,
    async isReady(): Promise<boolean> {
      if (!initialized || stopped || connection.readyState !== 1 || !connection.db) return false;
      try {
        await connection.db.command({ ping: 1 }, { signal: AbortSignal.timeout(1500) });
        return true;
      } catch {
        return false;
      }
    },
    async stop(): Promise<void> {
      stopped = true;
      clearTimeout(retry);
      await connection.close();
    },
  };
}
