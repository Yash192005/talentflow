import { useCallback, useMemo, useState } from 'react';
import type { Interview } from '@talentflow/shared';
import { AuthError } from '../auth/client';
import { Read, Pages } from '../jobs/read';
import type { RecruitmentApi } from '../recruitment/client';
import { WorkspaceLink } from '../workspace/navigation';
import type { HandleError } from '../workspace/state';
import { InterviewRow } from './calendar';
import { interviewApi } from './client';

export function ApplicationInterviews({
  recruitment,
  application,
  job,
  session,
  terminal,
  onError,
}: {
  recruitment: RecruitmentApi;
  application: string;
  job: string;
  session: string;
  terminal: boolean;
  onError: HandleError;
}) {
  const org = recruitment.root.split('/').at(-1)!;
  const api = useMemo(() => interviewApi(org, session), [org, session]);
  const [stack, page] = useState<string[]>([]);
  const cursor = stack.at(-1);
  const load = useCallback(
    async (signal: AbortSignal) => {
      try {
        const data = await api.application(
          application,
          { limit: '5', ...(cursor ? { cursor } : {}) },
          signal,
        );
        const active = !terminal && (await recruitment.job(job, signal)).status !== 'CLOSED';
        return { ...data, active };
      } catch (error) {
        if (error instanceof AuthError && error.code === 'INTERVIEWS_DISABLED')
          return { items: [] as Interview[], nextCursor: null, active: false, disabled: true };
        throw error;
      }
    },
    [api, application, cursor, recruitment, job, terminal],
  );
  return (
    <section className="workspace-panel workspace-stack" aria-labelledby="application-interviews">
      <h2 id="application-interviews">Interview history</h2>
      <Read key={cursor ?? ''} load={load} onError={onError} loading="Loading interview history…">
        {(data) => (
          <>
            {'disabled' in data ? (
              <p>Interviews are unavailable in this environment.</p>
            ) : data.items.length ? (
              <ul className="interview-agenda">
                {data.items.map((row) => (
                  <InterviewRow key={row.id} api={api} row={row} zone={row.timeZone} />
                ))}
              </ul>
            ) : (
              <p>No interviews are recorded for this application.</p>
            )}
            {data.active && (
              <WorkspaceLink
                className="action secondary interview-fit"
                href={api.path + '/new/' + application}
              >
                Schedule interview
              </WorkspaceLink>
            )}
            <Pages next={data.nextCursor} stack={stack} change={page} />
          </>
        )}
      </Read>
    </section>
  );
}
