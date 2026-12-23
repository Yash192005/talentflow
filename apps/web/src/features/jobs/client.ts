import type { z } from 'zod';
import {
  jobDetailSchema,
  jobListSchema,
  organizationIdSchema,
  type JobContent,
  type TransitionJobInput,
} from '@talentflow/shared';
import { createSessionRequest } from '../auth/client';
import { appConfig } from '../../app/config';
const request = createSessionRequest(appConfig.apiBaseUrl);
export function jobsApi(org: string, expectedSession: string) {
  const root = '/organizations/' + organizationIdSchema.parse(org) + '/jobs';
  const path = (id: string) => root + '/' + organizationIdSchema.parse(id);
  const scoped = (id?: string) =>
    jobDetailSchema.refine((job) => job.organizationId === org && (!id || job.id === id));
  const write = <T>(
    url: string,
    schema: z.ZodType<T>,
    body: object,
    signal: AbortSignal,
    method: 'PATCH' | 'POST' = 'POST',
  ) => request(url, schema, { expectedSession, body, signal, method });
  return {
    root,
    list: (jobQuery: Record<string, string>, signal: AbortSignal) =>
      request(root, jobListSchema, { expectedSession, signal, jobQuery }),
    get: (id: string, signal: AbortSignal) =>
      request(path(id), scoped(id), { expectedSession, signal }),
    create: (content: JobContent, signal: AbortSignal, idempotencyKey?: string) =>
      request(root, scoped(), {
        expectedSession,
        method: 'POST',
        body: content,
        signal,
        ...(idempotencyKey ? { idempotencyKey } : {}),
      }),
    edit: (id: string, version: number, content: JobContent, signal: AbortSignal) =>
      write(path(id), scoped(id), { ...content, version }, signal, 'PATCH'),
    transition: (id: string, input: TransitionJobInput, signal: AbortSignal) =>
      write(path(id) + '/transition', scoped(id), input, signal),
  };
}
export type JobsApi = ReturnType<typeof jobsApi>;
