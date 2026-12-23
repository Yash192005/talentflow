import { z } from 'zod';
import {
  analyticsQuery,
  interviewCalendarQuery,
  interviewPageQuery,
  jobListQuerySchema,
  candidateQuery,
  applicationQuery,
  pipelineListQuery,
  pipelinePageQuery,
  errorResponseSchema,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const user = z.object({ id: objectId, fullName: z.string(), email: z.email() });
const identity = z.object({ user, sessionId: objectId });
const session = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/),
  current: z.boolean(),
  createdAt: z.iso.datetime(),
  lastActivityAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type Identity = z.infer<typeof identity>;
export type Session = z.infer<typeof session>;

export class AuthError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export function isUnauthorized(error: unknown) {
  return error instanceof AuthError && error.status === 401 && error.code === 'AUTH_REQUIRED';
}

export function messageFor(error: unknown) {
  if (!(error instanceof AuthError)) return 'Something went wrong. Please try again.';
  if (error.status === 429) return 'Too many attempts. Please wait and try again.';
  if (
    error.code === 'TENANT_COMMIT_UNKNOWN' ||
    error.code === 'TENANT_TRANSACTION_DEADLINE' ||
    error.code === 'TENANT_TRANSACTION_RETRIES_EXHAUSTED'
  )
    return error.message;
  if (error.status === 503) return 'The service is temporarily unavailable. Please try again.';
  return error.message;
}

export function createSessionRequest(
  baseUrl: string,
  fetcher: typeof fetch = (input, init) => globalThis.fetch(input, init),
) {
  return async function request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: {
      method?: 'POST' | 'PATCH' | 'DELETE';
      body?: object;
      jobQuery?: Record<string, string>;
      recruitmentQuery?: Record<string, string>;
      pdf?: boolean;
      signal?: AbortSignal;
      expectedSession?: string;
      idempotencyKey?: string;
    } = {},
  ): Promise<T> {
    // The approved API base contains only canonical root-relative path segments.
    // Never reparse the checked URL's pathname as a fresh request destination.
    if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+$/i.test(baseUrl))
      throw new AuthError('Authentication requires a canonical same-origin API path.');
    const origin = window.location.origin;
    if (!/^\/(?:auth|organizations)(?:\/[a-z0-9_-]+)*(?:\?cursor=[a-f0-9]{24})?$/.test(path))
      throw new AuthError('The API request path is invalid.');
    const url = new URL(baseUrl + path, origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol))
      throw new AuthError('Authentication requires a same-origin API.');
    const { method, body, signal, expectedSession } = options;
    if (
      options.idempotencyKey &&
      (method !== 'POST' ||
        !/^\/organizations\/[a-f0-9]{24}\/jobs$/.test(path) ||
        !z.uuidv4().safeParse(options.idempotencyKey).success)
    )
      throw new AuthError('Invalid job creation request key.');
    if (options.jobQuery) {
      if (method || !/^\/organizations\/[a-f0-9]{24}\/jobs$/.test(path))
        throw new AuthError('Invalid job query destination.');
      const parsed = jobListQuerySchema.safeParse(options.jobQuery);
      if (!parsed.success) throw new AuthError('Check the filters and try again.');
      for (const [key, value] of Object.entries(parsed.data))
        url.searchParams.set(key, String(value));
    }
    const tenantPrefix = /^\/organizations\/[a-f0-9]{24}\//;
    const recruitmentPath = path.replace(tenantPrefix, '');
    if (options.recruitmentQuery) {
      const querySchema =
        recruitmentPath === 'analytics'
          ? analyticsQuery
          : recruitmentPath === 'interviews'
            ? interviewCalendarQuery
            : /^(?:interviews\/(?:interviewers|[a-f0-9]{24}\/(?:feedback|history))|applications\/[a-f0-9]{24}\/interviews)$/.test(
                  recruitmentPath,
                )
              ? interviewPageQuery
              : /^jobs\/[a-f0-9]{24}\/pipeline$/.test(recruitmentPath)
                ? pipelineListQuery
                : /^applications\/[a-f0-9]{24}\/(?:stage-history|notes)$/.test(recruitmentPath)
                  ? pipelinePageQuery
                  : recruitmentPath === 'candidates'
                    ? candidateQuery
                    : /^(?:applications|(?:candidates|jobs)\/[a-f0-9]{24}\/applications)$/.test(
                          recruitmentPath,
                        )
                      ? applicationQuery
                      : null;
      if (!querySchema || method || !tenantPrefix.test(path) || !expectedSession)
        throw new AuthError('Invalid recruitment query destination.');
      const parsed = querySchema.safeParse(options.recruitmentQuery);
      if (!parsed.success) throw new AuthError('Check the filters and try again.');
      for (const [key, value] of Object.entries(parsed.data))
        if (value !== undefined) url.searchParams.set(key, String(value));
    }
    if (
      options.pdf &&
      (method ||
        !expectedSession ||
        !tenantPrefix.test(path) ||
        !/^applications\/[a-f0-9]{24}\/resume$/.test(recruitmentPath))
    )
      throw new AuthError('Invalid resume download destination.');
    const tenantMutation = method !== undefined && path.startsWith('/organizations');
    const unknownOutcome = () =>
      new AuthError(
        'The workspace change may have been applied. Check the workspace before submitting again.',
        undefined,
        'TENANT_COMMIT_UNKNOWN',
      );
    const timeout = AbortSignal.timeout(tenantMutation ? 25000 : 8000);
    let response: Response;
    try {
      response = await fetcher(url.href, {
        mode: 'same-origin',
        method: method ?? 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Accept: 'application/json',
          ...(method ? { 'X-TalentFlow-CSRF': '1' } : {}),
          ...(expectedSession ? { 'X-TalentFlow-Session': expectedSession } : {}),
          ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      if (tenantMutation) throw unknownOutcome();
      throw new AuthError('Could not reach the service. Check your connection and try again.');
    }
    if (options.pdf && response.ok) {
      if (
        response.headers.get('content-type')?.split(';')[0] !== 'application/pdf' ||
        !response.headers.get('content-disposition')?.startsWith('attachment;')
      )
        throw new AuthError('The service did not return a PDF attachment.');
      return schema.parse(await response.blob());
    }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = errorResponseSchema.safeParse(json);
      if (response.status === 401 && path !== '/auth/login') {
        if (error.success && error.data.error.code === 'AUTH_REQUIRED')
          throw new AuthError('Your session has ended. Sign in again.', 401, 'AUTH_REQUIRED');
        throw new AuthError(
          'The service could not confirm your session. Try again.',
          401,
          'AUTH_UNCONFIRMED',
        );
      }
      if (tenantMutation && (!error.success || [502, 504].includes(response.status)))
        throw unknownOutcome();
      throw new AuthError(
        error.success ? error.data.error.message : 'The service could not complete this request.',
        response.status,
        error.success ? error.data.error.code : undefined,
      );
    }
    const result = z
      .object({ success: z.literal(true), data: schema, meta: z.object({ requestId: z.uuid() }) })
      .safeParse(json);
    if (!result.success) {
      if (tenantMutation) throw unknownOutcome();
      throw new AuthError('The service returned an unexpected response.');
    }
    return result.data.data;
  };
}

export function createAuthApi(baseUrl: string, fetcher?: typeof fetch) {
  const request = createSessionRequest(baseUrl, fetcher);
  const revoked = z.object({ revoked: z.literal(true) });
  return {
    me: (signal?: AbortSignal) => request('/auth/me', identity, signal ? { signal } : {}),
    login: (body: { email: string; password: string }) =>
      request('/auth/login', identity, { method: 'POST', body }),
    register: (body: { fullName: string; email: string; password: string }) =>
      request('/auth/register', z.object({ message: z.string() }), { method: 'POST', body }),
    emailCapabilities: (signal: AbortSignal) =>
      request('/auth/email/capabilities', z.object({ enroll: z.boolean(), recover: z.boolean() }), {
        signal,
      }),
    requestAccountEmail: (
      body: { email: string; purpose: 'enroll' | 'recover' },
      signal: AbortSignal,
    ) =>
      request('/auth/email/request', z.object({ accepted: z.literal(true) }), {
        method: 'POST',
        body,
        signal,
      }),
    completeAccountEmail: (
      body: { token: string; purpose: 'enroll' | 'recover'; password: string; fullName?: string },
      signal: AbortSignal,
    ) =>
      request('/auth/email/complete', z.object({ completed: z.literal(true) }), {
        method: 'POST',
        body,
        signal,
      }),
    logout: (expectedSession: string) =>
      request('/auth/logout', revoked, { method: 'POST', expectedSession }),
    profile: (expectedSession: string, fullName: string) =>
      request('/auth/me', z.object({ user }), {
        method: 'PATCH',
        expectedSession,
        body: { fullName },
      }),
    password: (expectedSession: string, currentPassword: string, newPassword: string) =>
      request('/auth/change-password', z.object({ reauthenticate: z.literal(true) }), {
        method: 'POST',
        expectedSession,
        body: { currentPassword, newPassword },
      }),
    sessions: (expectedSession: string, signal?: AbortSignal) =>
      request('/auth/sessions', z.object({ sessions: z.array(session) }), {
        expectedSession,
        ...(signal ? { signal } : {}),
      }),
    revoke: (expectedSession: string, id: string) =>
      request('/auth/sessions/' + encodeURIComponent(id), revoked, {
        method: 'DELETE',
        expectedSession,
      }),
  };
}
export const authApi = createAuthApi(appConfig.apiBaseUrl);
