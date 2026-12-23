import { z } from 'zod';

const baseUrlSchema = z
  .string()
  .min(1)
  .refine((value) => {
    if (value.startsWith('/') && !value.startsWith('//')) return !/[?#]/.test(value);
    try {
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  }, 'VITE_API_BASE_URL must be a same-origin path or HTTP(S) API URL');

export const appConfig = {
  apiBaseUrl: baseUrlSchema
    .parse(import.meta.env.VITE_API_BASE_URL ?? '/api/v1')
    .replace(/\/$/, ''),
};
