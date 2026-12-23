import { useCallback, useMemo, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import {
  analyticsQuery,
  analyticsView,
  plusDays,
  wallMinute,
  type Organization,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';
import { Feedback } from '../../components/auth-controls';
import { AuthError, createSessionRequest } from '../auth/client';
import { browserZone, zones } from '../interviews/time';
import { jobsApi } from '../jobs/client';
import { Read } from '../jobs/read';
import { ErrorPanel, Heading } from '../workspace/controls';
import { usePages, type HandleError } from '../workspace/state';
import { Report } from './report';

const request = createSessionRequest(appConfig.apiBaseUrl);
type Filter = { from: string; to: string; timeZone: string; jobId: string };
const defaultFilter = (): Filter => {
  const timeZone = browserZone();
  const to = wallMinute(Date.now(), timeZone).slice(0, 10);
  return { from: plusDays(to, -29), to, timeZone, jobId: '' };
};

export function AnalyticsDashboard({
  org,
  session,
  onError,
}: {
  org: Organization;
  session: string;
  onError: HandleError;
}) {
  const [draft, setDraft] = useState(defaultFilter);
  const [filters, setFilters] = useState(draft);
  const [revision, refresh] = useState(0);
  const [issue, setIssue] = useState('');
  const jobClient = useMemo(() => jobsApi(org.id, session), [org.id, session]);
  const loadJobs = useCallback(
    (cursor: string | null, signal: AbortSignal) =>
      jobClient.list({ limit: '20', ...(cursor ? { cursor } : {}) }, signal),
    [jobClient],
  );
  const jobs = usePages(loadJobs, onError);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const { jobId, ...range } = filters;
      const query = { ...range, ...(jobId ? { jobId } : {}) };
      try {
        return await request(
          '/organizations/' + org.id + '/analytics',
          analyticsView.refine(
            (data) =>
              data.organizationId === org.id &&
              data.jobId === (jobId || null) &&
              data.from === range.from &&
              data.to === range.to &&
              data.timeZone === range.timeZone,
          ),
          {
            expectedSession: session,
            signal,
            recruitmentQuery: query,
          },
        );
      } catch (error) {
        if (error instanceof AuthError && error.code === 'ANALYTICS_DISABLED') return null;
        throw error;
      }
    },
    [filters, org.id, session],
  );

  function update(key: keyof Filter, value: string) {
    setDraft((previous) => ({ ...previous, [key]: value }));
    if (issue) setIssue('');
  }
  return (
    <div className="analytics-dashboard workspace-stack">
      <Heading title={org.name} description="Recruitment analytics">
        <button
          className="action secondary"
          type="button"
          onClick={() => refresh((value) => value + 1)}
        >
          <RefreshCw size={16} aria-hidden="true" /> Refresh report
        </button>
      </Heading>
      <form
        className="workspace-panel analytics-filters"
        aria-label="Report filters"
        onSubmit={(event) => {
          event.preventDefault();
          const { jobId, ...range } = draft;
          const value = analyticsQuery.safeParse({ ...range, ...(jobId ? { jobId } : {}) });
          if (!value.success) {
            setIssue('Choose a valid date range of up to 93 days and a time zone.');
            return;
          }
          setIssue('');
          setFilters(draft);
          refresh((previous) => previous + 1);
        }}
      >
        <label className="form-field">
          Start date
          <input
            type="date"
            required
            value={draft.from}
            onChange={(event) => update('from', event.target.value)}
          />
        </label>
        <label className="form-field">
          End date
          <input
            type="date"
            required
            aria-invalid={!!issue}
            aria-describedby={issue ? 'analytics-filter-error' : undefined}
            value={draft.to}
            onChange={(event) => update('to', event.target.value)}
          />
        </label>
        <label className="form-field">
          Time zone
          <select
            value={draft.timeZone}
            onChange={(event) => update('timeZone', event.target.value)}
          >
            {[...new Set([draft.timeZone, ...zones])].sort().map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </select>
        </label>
        <label className="form-field">
          Job
          <select value={draft.jobId} onChange={(event) => update('jobId', event.target.value)}>
            <option value="">All jobs</option>
            {jobs.page?.items.map((job) => (
              <option key={job.id} value={job.id}>
                {job.title}
              </option>
            ))}
          </select>
        </label>
        <div className="analytics-filter-actions">
          <button className="action primary" type="submit">
            Apply filters
          </button>
          {jobs.page?.nextCursor && (
            <button
              className="action secondary"
              type="button"
              onClick={jobs.more}
              disabled={jobs.pending}
            >
              More jobs
            </button>
          )}
        </div>
        {jobs.error && (
          <div className="analytics-filter-error">
            <ErrorPanel
              message="Job filters could not load. The all-jobs report is still available."
              retry={jobs.reload}
            />
          </div>
        )}
        {issue && (
          <div id="analytics-filter-error" className="analytics-filter-error">
            <Feedback>{issue}</Feedback>
          </div>
        )}
      </form>
      <Read key={revision} load={load} onError={onError} loading="Loading recruitment analytics…">
        {(data) =>
          data ? (
            <Report data={data} />
          ) : (
            <section className="workspace-panel analytics-empty">
              <BarChart3 size={20} aria-hidden="true" />
              <p>Recruitment analytics is unavailable in this environment.</p>
            </section>
          )
        }
      </Read>
    </div>
  );
}
