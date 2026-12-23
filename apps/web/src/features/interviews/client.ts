import { z } from 'zod';
import {
  eligibleInterviewerList,
  interviewFeedbackList,
  interviewFeedbackView,
  interviewHistoryList,
  interviewList,
  interviewView,
  organizationIdSchema,
  type FeedbackInput,
  type InterviewCreate,
  type InterviewReschedule,
  type InterviewTransition,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';
import { createSessionRequest } from '../auth/client';

const request = createSessionRequest(appConfig.apiBaseUrl);
export function interviewApi(organization: string, expectedSession: string) {
  const id = (value: string) => organizationIdSchema.parse(value);
  const root = '/organizations/' + id(organization);
  const path = root + '/interviews';
  const scoped = (key?: string, application?: string) =>
    interviewView.refine(
      (row) =>
        row.organizationId === organization &&
        (!key || row.id === key) &&
        (!application || row.applicationId === application),
    );
  const list = (application?: string) =>
    interviewList.refine(({ items }) =>
      items.every(
        (item) =>
          item.organizationId === organization &&
          (!application || item.applicationId === application),
      ),
    );
  function read<T>(
    url: string,
    schema: z.ZodType<T>,
    signal: AbortSignal,
    query?: Record<string, string>,
  ) {
    return request(url, schema, {
      expectedSession,
      signal,
      ...(query ? { recruitmentQuery: query } : {}),
    });
  }
  function write<T>(
    url: string,
    schema: z.ZodType<T>,
    method: 'POST' | 'PATCH',
    body: object,
    signal: AbortSignal,
  ) {
    return request(url, schema, { expectedSession, method, body, signal });
  }
  return {
    root,
    path,
    calendar: (query: Record<string, string>, signal: AbortSignal) =>
      read(path, list(), signal, query),
    application: (key: string, query: Record<string, string>, signal: AbortSignal) =>
      read(root + '/applications/' + id(key) + '/interviews', list(key), signal, query),
    detail: (key: string, signal: AbortSignal) => read(path + '/' + id(key), scoped(key), signal),
    interviewers: (query: Record<string, string>, signal: AbortSignal) =>
      read(path + '/interviewers', eligibleInterviewerList, signal, query),
    create: (body: InterviewCreate, signal: AbortSignal) =>
      write(path, scoped(undefined, body.applicationId), 'POST', body, signal),
    reschedule: (key: string, body: InterviewReschedule, signal: AbortSignal) =>
      write(path + '/' + id(key), scoped(key), 'PATCH', body, signal),
    outcome: (key: string, body: InterviewTransition, signal: AbortSignal) =>
      write(path + '/' + id(key) + '/outcome', scoped(key), 'POST', body, signal),
    history: (key: string, query: Record<string, string>, signal: AbortSignal) =>
      read(
        path + '/' + id(key) + '/history',
        interviewHistoryList.refine(({ items }) => items.every((row) => row.interviewId === key)),
        signal,
        query,
      ),
    feedback: (key: string, query: Record<string, string>, signal: AbortSignal) =>
      read(
        path + '/' + id(key) + '/feedback',
        interviewFeedbackList.refine(({ items }) => items.every((row) => row.interviewId === key)),
        signal,
        query,
      ),
    addFeedback: (key: string, account: string, body: FeedbackInput, signal: AbortSignal) =>
      write(
        path + '/' + id(key) + '/feedback',
        interviewFeedbackView.refine((row) => row.interviewId === key && row.authorId === account),
        'POST',
        body,
        signal,
      ),
    editFeedback: (
      key: string,
      account: string,
      feedback: string,
      body: FeedbackInput & { version: number },
      signal: AbortSignal,
    ) =>
      write(
        path + '/' + id(key) + '/feedback/' + id(feedback),
        interviewFeedbackView.refine(
          (row) =>
            row.interviewId === key &&
            row.authorId === account &&
            row.id === feedback &&
            row.version === body.version + 1,
        ),
        'PATCH',
        body,
        signal,
      ),
  };
}
export type InterviewApi = ReturnType<typeof interviewApi>;
