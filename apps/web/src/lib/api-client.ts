import { healthResponseSchema, readinessResponseSchema } from '@talentflow/shared';
import type { z } from 'zod';
import { appConfig } from '../app/config';

export class ApiClientError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export function createApiClient(
  baseUrl: string,
  fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
) {
  async function get<T>(
    path: string,
    schema: z.ZodType<T>,
    signal: AbortSignal,
    allowUnavailable = false,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetcher(baseUrl + path, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch {
      throw new ApiClientError('The API could not be reached. Check the server and connection.');
    }
    if (!response.ok && !(allowUnavailable && response.status === 503)) {
      throw new ApiClientError(
        'The service returned an unexpected HTTP response.',
        response.status,
      );
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      throw new ApiClientError('The service returned an unreadable response.', response.status);
    }
    const result = schema.safeParse(json);
    if (!result.success)
      throw new ApiClientError('The service response did not match its contract.', response.status);
    return result.data;
  }

  return {
    health: (signal: AbortSignal) => get('/health', healthResponseSchema, signal),
    readiness: async (signal: AbortSignal) => {
      const response = await get('/ready', readinessResponseSchema, signal, true);
      return response;
    },
  };
}

export const apiClient = createApiClient(appConfig.apiBaseUrl);
