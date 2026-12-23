import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { careerJobListSchema, careerJobResponseSchema, publicIdSchema } from '@talentflow/shared';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { appConfig } from '../../app/config';
import { Brand } from '../../components/auth-controls';
import { ApplyEntry, ApplyPage } from '../recruitment/public';
import { Content } from './content';
import { Read, Pages } from './read';
import { label, careerPath } from './labels';
import { DateValue } from '../workspace/controls';

async function readCareer(
  org: string,
  job: string | undefined,
  cursor: string | undefined,
  signal: AbortSignal,
) {
  const base = appConfig.apiBaseUrl;
  if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+$/i.test(base)) throw new Error();
  const url = new URL(
    base + '/public/careers/' + org + '/jobs' + (job ? '/' + job : ''),
    window.location.origin,
  );
  if (cursor) url.searchParams.set('cursor', cursor);
  const response = await fetch(url.href, {
    credentials: 'omit',
    mode: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) throw response.status;
  const result = z
    .object({
      success: z.literal(true),
      meta: z.object({ requestId: z.uuid() }),
      data: job ? careerJobResponseSchema : careerJobListSchema,
    })
    .parse(await response.json()).data;
  if (result.organization.publicId !== org || ('job' in result && result.job.publicId !== job))
    throw new Error();
  return result;
}
function message(status: unknown) {
  if (status === 404) return 'This career page or opening is no longer available.';
  if (status === 403) return 'Careers are unavailable in this environment.';
  if (status === 429) return 'Too many requests. Please wait a minute before retrying.';
  return 'Unable to load careers right now.';
}
export function Careers({ path }: { path: string }) {
  const [, , org = '', segment, job, tail] = path.split('/');
  const applying = tail === 'apply' && path === careerPath(org, job) + '/apply';
  const valid =
    publicIdSchema.safeParse(org).success &&
    (path === careerPath(org) ||
      (segment === 'jobs' &&
        publicIdSchema.safeParse(job).success &&
        (path === careerPath(org, job) || applying)));
  const [stack, page] = useState<string[]>([]);
  const [revision, set] = useState(0);
  const load = useCallback(
    (signal: AbortSignal) => readCareer(org, job, stack.at(-1), signal),
    [org, job, stack],
  );
  useEffect(() => {
    document.title = 'Careers · TalentFlow AI';
    const refresh = () => {
      if (!applying) set((v) => v + 1);
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [applying]);
  return (
    <main className="careers workspace-stack">
      <header>
        <Brand />
        {valid && job && (
          <a href={careerPath(org)}>
            <ArrowLeft size={15} />
            All openings
          </a>
        )}
      </header>
      {!valid ? (
        <h1>Career page unavailable</h1>
      ) : (
        <Read key={JSON.stringify([stack, revision])} load={load} onError={message}>
          {(data) => (
            <>
              <div className="career-intro">
                <strong>{data.organization.name}</strong>
                <h1>{'job' in data ? data.job.title : 'Open positions'}</h1>
                {'job' in data && (
                  <span>
                    Posted <DateValue value={data.job.publishedAt} />
                  </span>
                )}
              </div>
              {'job' in data ? (
                applying ? (
                  <ApplyPage
                    org={org}
                    job={data.job.publicId}
                    jobTitle={data.job.title}
                    company={data.organization.name}
                    back={careerPath(org, data.job.publicId)}
                  />
                ) : (
                  <>
                    <ApplyEntry href={careerPath(org, data.job.publicId) + '/apply'} />
                    <Content job={data.job} />
                  </>
                )
              ) : (
                <>
                  <div className="career-list workspace-panel">
                    {data.items.length === 0 ? (
                      <p>There are no open positions right now.</p>
                    ) : (
                      data.items.map((j) => (
                        <a key={j.publicId} href={careerPath(org, j.publicId)}>
                          <div>
                            <h2>{j.title}</h2>
                            <p>
                              {[
                                j.department,
                                label(j.employmentType),
                                label(j.workplaceArrangement),
                                j.location,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                            {j.summary && <p>{j.summary}</p>}
                          </div>
                          <ArrowUpRight size={21} />
                        </a>
                      ))
                    )}
                  </div>
                  <Pages next={data.nextCursor} stack={stack} change={page} />
                </>
              )}
            </>
          )}
        </Read>
      )}
    </main>
  );
}
