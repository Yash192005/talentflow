import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pino from 'pino';

const mocked = vi.hoisted(() => ({
  openUri: vi.fn(),
  close: vi.fn(),
  on: vi.fn(),
  command: vi.fn(),
  readyState: 0,
}));
vi.mock('mongoose', () => ({
  default: {
    createConnection: () => ({
      openUri: mocked.openUri,
      close: mocked.close,
      on: mocked.on,
      get readyState() {
        return mocked.readyState;
      },
      db: { command: mocked.command },
    }),
  },
}));
import { createDatabase } from '../src/database/mongo.js';

describe('MongoDB connection lifecycle without a real database', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
    mocked.readyState = 0;
    mocked.openUri.mockResolvedValue(undefined);
    mocked.close.mockResolvedValue(undefined);
    mocked.command.mockResolvedValue({ ok: 1 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const logger = pino({ level: 'silent' });

  it('requires a connected driver and a successful bounded ping', async () => {
    const database = createDatabase('mongodb://test.invalid/test', logger);
    expect(await database.isReady()).toBe(false);
    await database.start();
    expect(mocked.openUri).toHaveBeenCalledWith(
      'mongodb://test.invalid/test',
      expect.objectContaining({
        serverSelectionTimeoutMS: 5000,
        bufferCommands: false,
        autoIndex: false,
      }),
    );
    mocked.readyState = 1;
    expect(await database.isReady()).toBe(true);
    expect(mocked.command).toHaveBeenCalledWith({ ping: 1 }, { signal: expect.any(AbortSignal) });
    mocked.command.mockRejectedValueOnce(new Error('unreachable'));
    expect(await database.isReady()).toBe(false);
    await database.stop();
    expect(await database.isReady()).toBe(false);
    expect(mocked.close).toHaveBeenCalledOnce();
  });

  it('withholds readiness until indexes are established and retries initialization', async () => {
    mocked.readyState = 1;
    const initialize = vi
      .fn()
      .mockRejectedValueOnce(new Error('index unavailable'))
      .mockResolvedValue(undefined);
    const database = createDatabase('mongodb://test.invalid/test', logger, initialize);
    await database.start();
    expect(database.available()).toBe(false);
    expect(await database.isReady()).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(initialize).toHaveBeenCalledTimes(2);
    expect(await database.isReady()).toBe(true);
    await database.stop();
  });
  it('retries an initial failure and cancels scheduled retries on shutdown', async () => {
    mocked.openUri.mockRejectedValue(new Error('unreachable'));
    const database = createDatabase('mongodb://test.invalid/test', logger);
    await database.start();
    expect(mocked.openUri).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(mocked.openUri).toHaveBeenCalledTimes(2);
    await database.stop();
    await vi.advanceTimersByTimeAsync(15000);
    expect(mocked.openUri).toHaveBeenCalledTimes(2);
  });
});
