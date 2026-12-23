import { z } from 'zod';
import {
  applicationListView,
  applicationView,
  candidateListView,
  candidateView,
  jobDetailSchema,
  jobListSchema,
  organizationIdSchema,
  type OrganizationRole,
  type CandidateInput,
  type CandidateUpdate,
  type ManualApplication,
  type ResumeInput,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';
import { createSessionRequest } from '../auth/client';

export const canRecruit = (role: OrganizationRole) =>
  role === 'OWNER' || role === 'ADMIN' || role === 'RECRUITER';
const request = createSessionRequest(appConfig.apiBaseUrl);
export type Candidate = z.infer<typeof candidateView>;
export type Application = z.infer<typeof applicationView>;
export function recruitmentApi(org: string, expectedSession: string) {
  const root = '/organizations/' + organizationIdSchema.parse(org);
  const byId = organizationIdSchema.parse.bind(organizationIdSchema);
  const candidatePath = (id: string) => root + '/candidates/' + byId(id);
  const applicationPath = (id: string) => root + '/applications/' + byId(id);
  const jobPath = (id: string) => root + '/jobs/' + byId(id);
  const scopedCandidate = (id?: string) =>
    candidateView.refine((row) => row.organizationId === org && (!id || row.id === id));
  const scopedApplication = (id?: string) =>
    applicationView.refine((row) => row.organizationId === org && (!id || row.id === id));
  return {
    root,
    candidates: (query: Record<string, string>, signal: AbortSignal) =>
      request(
        root + '/candidates',
        candidateListView.refine((page) => page.items.every((r) => r.organizationId === org)),
        { expectedSession, recruitmentQuery: query, signal },
      ),
    candidate: (id: string, signal: AbortSignal) =>
      request(candidatePath(id), scopedCandidate(id), { expectedSession, signal }),
    create: (body: CandidateInput, signal: AbortSignal) =>
      request(root + '/candidates', scopedCandidate(), {
        expectedSession,
        method: 'POST',
        body,
        signal,
      }),
    update: (id: string, body: CandidateUpdate, signal: AbortSignal) =>
      request(candidatePath(id), scopedCandidate(id), {
        expectedSession,
        method: 'PATCH',
        body,
        signal,
      }),
    applications: (
      query: Record<string, string>,
      signal: AbortSignal,
      scope?: { candidate: string } | { job: string },
    ) => {
      const path = !scope
        ? root + '/applications'
        : 'candidate' in scope
          ? candidatePath(scope.candidate) + '/applications'
          : jobPath(scope.job) + '/applications';
      return request(
        path,
        applicationListView.refine((page) =>
          page.items.every(
            (r) =>
              r.organizationId === org &&
              (!scope ||
                ('candidate' in scope ? r.candidateId === scope.candidate : r.jobId === scope.job)),
          ),
        ),
        { expectedSession, recruitmentQuery: query, signal },
      );
    },
    application: (id: string, signal: AbortSignal) =>
      request(applicationPath(id), scopedApplication(id), { expectedSession, signal }),
    manual: (body: ManualApplication, signal: AbortSignal) =>
      request(root + '/applications', scopedApplication(), {
        expectedSession,
        method: 'POST',
        body,
        signal,
      }),
    attach: (id: string, body: ResumeInput, signal: AbortSignal) =>
      request(applicationPath(id) + '/resume', scopedApplication(id), {
        expectedSession,
        method: 'POST',
        body,
        signal,
      }),
    download: (id: string, signal: AbortSignal) =>
      request(applicationPath(id) + '/resume', z.instanceof(Blob), {
        expectedSession,
        signal,
        pdf: true,
      }),
    job: (id: string, signal: AbortSignal) =>
      request(
        jobPath(id),
        jobDetailSchema.refine((row) => row.organizationId === org && row.id === id),
        { expectedSession, signal },
      ),
    jobs: (query: Record<string, string>, signal: AbortSignal) =>
      request(root + '/jobs', jobListSchema, { expectedSession, jobQuery: query, signal }),
  };
}
export type RecruitmentApi = ReturnType<typeof recruitmentApi>;
