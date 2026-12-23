import {
  jobPipelineView,
  stageTransitionView,
  stageHistoryView,
  recruiterNotesView,
  recruiterNoteView,
  organizationIdSchema,
  type StageTransitionInput,
  type NoteCreateInput,
  type NoteUpdateInput,
  type RecruitmentStage,
  type pipelineApplicationView,
} from '@talentflow/shared';
import type { z } from 'zod';
import { appConfig } from '../../app/config';
import { createSessionRequest } from '../auth/client';

const request = createSessionRequest(appConfig.apiBaseUrl);
type Query = { limit: string; cursor?: string };
export type PipelineCard = z.infer<typeof pipelineApplicationView>;
export type RecruiterNote = z.infer<typeof recruiterNoteView>;
export type PipelineApi = ReturnType<typeof pipelineApi>;

export function pipelineApi(org: string, expectedSession: string) {
  const id = (value: string) => organizationIdSchema.parse(value);
  const root = '/organizations/' + id(org);
  const applicationPath = (application: string) => root + '/applications/' + id(application);
  return {
    board: (job: string, query: Query & { status?: RecruitmentStage }, signal: AbortSignal) =>
      request(
        root + '/jobs/' + id(job) + '/pipeline',
        jobPipelineView.refine(({ items }) =>
          items.every((row) => row.jobId === job && (!query.status || row.status === query.status)),
        ),
        { expectedSession, signal, recruitmentQuery: query },
      ),
    move: (application: string, body: StageTransitionInput, signal: AbortSignal) =>
      request(
        applicationPath(application) + '/transition',
        stageTransitionView.refine(
          ({ application: row, event }) =>
            row.id === application &&
            event.applicationId === application &&
            row.status === body.status &&
            event.to === row.status &&
            row.version === body.version + 1 &&
            event.applicationVersion === row.version,
        ),
        { expectedSession, method: 'POST', body, signal },
      ),
    history: (application: string, query: Query, signal: AbortSignal) =>
      request(
        applicationPath(application) + '/stage-history',
        stageHistoryView.refine(({ items }) =>
          items.every((row) => row.applicationId === application),
        ),
        { expectedSession, signal, recruitmentQuery: query },
      ),
    notes: (application: string, query: Query, signal: AbortSignal) =>
      request(
        applicationPath(application) + '/notes',
        recruiterNotesView.refine(({ items }) =>
          items.every((row) => row.applicationId === application),
        ),
        { expectedSession, signal, recruitmentQuery: query },
      ),
    addNote: (application: string, author: string, body: NoteCreateInput, signal: AbortSignal) =>
      request(
        applicationPath(application) + '/notes',
        recruiterNoteView.refine(
          (row) =>
            row.applicationId === application && row.authorId === author && row.version === 1,
        ),
        { expectedSession, method: 'POST', body, signal },
      ),
    editNote: (
      application: string,
      author: string,
      note: string,
      body: NoteUpdateInput,
      signal: AbortSignal,
    ) =>
      request(
        applicationPath(application) + '/notes/' + id(note),
        recruiterNoteView.refine(
          (row) =>
            row.applicationId === application &&
            row.id === note &&
            row.authorId === author &&
            row.version === body.version + 1,
        ),
        { expectedSession, method: 'PATCH', body, signal },
      ),
  };
}
