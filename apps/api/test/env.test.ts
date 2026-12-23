import { describe, expect, it } from 'vitest';
import { parseEnvironment } from '../src/config/env.js';

const valid = {
  MONGODB_URI: 'mongodb://127.0.0.1:27017/talentflow_test',
  WEB_ORIGIN: 'http://localhost:5173',
};

describe('environment validation', () => {
  it('parses typed defaults and exact origin lists', () => {
    expect(
      parseEnvironment({
        ...valid,
        PORT: '4200',
        WEB_ORIGIN: 'http://localhost:5173, https://127.0.0.1:4443',
      }),
    ).toMatchObject({
      NODE_ENV: 'development',
      PORT: 4200,
      LOG_LEVEL: 'info',
      WEB_ORIGIN: ['http://localhost:5173', 'https://127.0.0.1:4443'],
    });
  });

  it.each([
    { MONGODB_URI: undefined },
    { MONGODB_URI: 'https://example.com/db' },
    { WEB_ORIGIN: '*' },
    { WEB_ORIGIN: 'https://workspace.example' },
    { PRODUCTION_TLS_PROXY_IP: '127.0.0.1' },
    { WEB_ORIGIN: '' },
    { WEB_ORIGIN: 'https://example.com/path' },
    { WEB_ORIGIN: 'https://example.com/' },
    { PORT: '0' },
    { PORT: '65536' },
    { PORT: 'invalid' },
    { NODE_ENV: 'staging' },
    { LOG_LEVEL: 'verbose' },
    {
      NODE_ENV: 'production',
      WEB_ORIGIN: 'http://localhost:5173',
      PRODUCTION_TLS_PROXY_IP: '127.0.0.1',
    },
    { NODE_ENV: 'production', WEB_ORIGIN: 'https://workspace.example' },
    {
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://workspace.example',
      PRODUCTION_TLS_PROXY_IP: '0.0.0.0',
    },
    {
      NODE_ENV: 'production',
      WEB_ORIGIN: 'https://workspace.example,https://other.example',
      PRODUCTION_TLS_PROXY_IP: '127.0.0.1',
    },
    { SESSION_IDLE_MINUTES: '0' },
    { SESSION_ABSOLUTE_HOURS: '-1' },
    { MONGODB_DNS_SERVER: 'invalid' },
  ])('rejects invalid configuration: %j', (override) => {
    expect(() => parseEnvironment({ ...valid, ...override })).toThrow(
      'Invalid environment configuration',
    );
  });

  it('accepts the single same-origin HTTPS deployment with an explicit loopback proxy', () => {
    expect(
      parseEnvironment({
        ...valid,
        NODE_ENV: 'production',
        WEB_ORIGIN: 'https://workspace.example',
        PRODUCTION_TLS_PROXY_IP: '127.0.0.1',
      }),
    ).toMatchObject({ PRODUCTION_TLS_PROXY_IP: '127.0.0.1' });
  });

  it('does not include supplied secrets in validation errors', () => {
    expect(() => parseEnvironment({ ...valid, MONGODB_URI: 'secret-password' })).toThrow(
      'Check: MONGODB_URI',
    );
    try {
      parseEnvironment({ ...valid, MONGODB_URI: 'secret-password' });
    } catch (error) {
      expect(String(error)).not.toContain('secret-password');
    }
  });
});
