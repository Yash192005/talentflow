import { Writable } from 'node:stream';
import pino from 'pino';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import {
  errorResponseSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from '@talentflow/shared';
import { createApp } from '../src/app.js';

const origin = 'http://localhost:5173';
function fixture(ready = true, overrides: Partial<Parameters<typeof createApp>[0]> = {}) {
  return createApp({
    config: { WEB_ORIGIN: [origin] },
    logger: pino({ level: 'silent' }),
    database: { isReady: vi.fn().mockResolvedValue(ready) },
    ...overrides,
  });
}

describe('system HTTP API', () => {
  it('reports liveness without querying the database and correlates request IDs', async () => {
    const isReady = vi.fn().mockRejectedValue(new Error('must not be called'));
    const response = await request(fixture(false, { database: { isReady } })).get('/api/v1/health');
    expect(response.status).toBe(200);
    const parsed = healthResponseSchema.parse(response.body);
    expect(parsed.meta.requestId).toBe(response.headers['x-request-id']);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(isReady).not.toHaveBeenCalled();
  });

  it('reports readiness only when MongoDB is reachable', async () => {
    const response = await request(fixture()).get('/api/v1/ready');
    expect(response.status).toBe(200);
    expect(readinessResponseSchema.parse(response.body).data).toEqual({
      status: 'ready',
      dependencies: { mongodb: 'connected' },
    });
  });

  it('returns 503 when the database is unavailable', async () => {
    const response = await request(fixture(false)).get('/api/v1/ready');
    expect(response.status).toBe(503);
    expect(readinessResponseSchema.parse(response.body).data).toEqual({
      status: 'not_ready',
      dependencies: { mongodb: 'unavailable' },
    });
  });

  it('treats failed dependency probes as unavailable', async () => {
    const response = await request(
      fixture(false, {
        database: {
          isReady: vi.fn().mockRejectedValue(new Error('mongodb://user:secret@private/database')),
        },
      }),
    ).get('/api/v1/ready');
    expect(response.status).toBe(503);
    expect(response.text).not.toMatch(/secret|private|stack/);
  });

  it('withdraws readiness during shutdown without probing MongoDB', async () => {
    const isReady = vi.fn().mockResolvedValue(true);
    const response = await request(
      fixture(true, { database: { isReady }, isShuttingDown: () => true }),
    ).get('/api/v1/ready');
    expect(response.status).toBe(503);
    expect(isReady).not.toHaveBeenCalled();
  });

  it('returns a consistent 404 without reflecting a supplied URL', async () => {
    const response = await request(fixture()).get('/missing/private-token');
    expect(response.status).toBe(404);
    expect(errorResponseSchema.parse(response.body).error.code).toBe('NOT_FOUND');
    expect(response.text).not.toContain('private-token');
    expect(response.body.meta.requestId).toBe(response.headers['x-request-id']);
  });

  it('normalizes malformed JSON', async () => {
    const response = await request(fixture())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"password":"private-token"');
    expect(response.status).toBe(400);
    expect(errorResponseSchema.parse(response.body).error.code).toBe('INVALID_JSON');
    expect(response.text).not.toContain('private-token');
  });

  it('enforces a 32 KB JSON body limit', async () => {
    const response = await request(fixture())
      .post('/api/v1/health')
      .send({ data: 'x'.repeat(33 * 1024) });
    expect(response.status).toBe(413);
    expect(errorResponseSchema.parse(response.body).error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('conceals unexpected exception details in every environment', async () => {
    const response = await request(
      fixture(true, {
        isShuttingDown() {
          throw new Error('password=secret stack trace');
        },
      }),
    ).get('/api/v1/ready');
    expect(response.status).toBe(500);
    expect(errorResponseSchema.parse(response.body).error).toEqual({
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred.',
    });
    expect(response.text).not.toMatch(/password|secret|stack/);
  });

  it('allows an explicit browser origin and exposes request IDs', async () => {
    const response = await request(fixture()).get('/api/v1/health').set('Origin', origin);
    expect(response.headers['access-control-allow-origin']).toBe(origin);
    expect(response.headers['access-control-expose-headers']).toBe('X-Request-ID');
    expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('supports preflight checks for allowed origins', async () => {
    const response = await request(fixture())
      .options('/api/v1/health')
      .set('Origin', origin)
      .set('Access-Control-Request-Method', 'GET');
    expect(response.status).toBe(204);
    expect(response.headers['access-control-allow-methods']).toBe('GET,HEAD,OPTIONS');
    expect(response.headers['x-request-id']).toBeDefined();
  });

  it('rejects unlisted browser origins with a consistent error', async () => {
    const response = await request(fixture())
      .get('/api/v1/health')
      .set('Origin', 'https://unlisted.example');
    expect(response.status).toBe(403);
    expect(errorResponseSchema.parse(response.body).error.code).toBe('ORIGIN_NOT_ALLOWED');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('generates unique IDs instead of trusting incoming request IDs', async () => {
    const app = fixture();
    const first = await request(app).get('/api/v1/health').set('X-Request-ID', 'untrusted-value');
    const second = await request(app).get('/api/v1/health');
    expect(first.headers['x-request-id']).not.toBe('untrusted-value');
    expect(first.headers['x-request-id']).not.toBe(second.headers['x-request-id']);
  });

  it('does not log bodies, headers, URLs, queries, or raw exceptions', async () => {
    const records: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        records.push(chunk.toString());
        callback();
      },
    });
    const logger = pino({ level: 'info' }, sink);
    await request(fixture(true, { logger }))
      .post('/private-path?token=private-query')
      .set('Authorization', 'Bearer private-header')
      .send({ password: 'private-body' });
    const output = records.join('');
    expect(output).toContain('requestId');
    expect(output).not.toMatch(/private-path|private-query|private-header|private-body/);
  });
});
