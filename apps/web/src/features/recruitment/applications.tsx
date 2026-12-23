import { useCallback, useState } from 'react';
import { applicationQuery, manualApplicationInput, recruitmentStages } from '@talentflow/shared';
import { Download, FileText, Plus } from 'lucide-react';
import { AuthError } from '../auth/client';
import { Feedback, Pending } from '../../components/auth-controls';
import { Pages, Read } from '../jobs/read';
import { WorkspaceLink } from '../workspace/navigation';
import { DateValue, Heading } from '../workspace/controls';
import { useWrite, type HandleError } from '../workspace/state';
import type { Application, Candidate, RecruitmentApi } from './client';
import { CandidateList, type WorkspaceRecruitment } from './candidates';
import { FileField, Notes } from './forms';
import { PipelineDetails } from './pipeline-details';
import { ResumeAnalysis } from './resume-analysis';
import { CandidateMatch, MatchCoverageIndicator } from './candidate-match';
import { ApplicationInterviews } from '../interviews/application';
import { stageName, terminal } from './pipeline-policy';
import {
  encodeResume,
  fieldIssues,
  focusError,
  formValue,
  resumeIssue,
  safeWriteMessage,
  type Issues,
} from './values';

const sourceName = (source: 'PUBLIC' | 'MANUAL') =>
  source === 'PUBLIC' ? 'Careers portal' : 'Manual';
export function ApplicationList({
  api,
  onError,
  job,
  candidate,
  filters = false,
}: {
  api: RecruitmentApi;
  onError: HandleError;
  job?: string;
  candidate?: string;
  filters?: boolean;
}) {
  const [query, apply] = useState<Record<string, string>>({});
  const [stack, page] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [jobFilter, setJob] = useState('');
  const load = useCallback(
    async (signal: AbortSignal) => {
      const data = await api.applications(
        { ...query, limit: '8', ...(stack.length ? { cursor: stack.at(-1)! } : {}) },
        signal,
        job ? { job } : candidate ? { candidate } : undefined,
      );
      const candidateIds = candidate ? [] : [...new Set(data.items.map((row) => row.candidateId))];
      const jobIds = job ? [] : [...new Set(data.items.map((row) => row.jobId))];
      const [people, postings] = await Promise.all([
        Promise.all(
          candidateIds.map(async (id) => [id, (await api.candidate(id, signal)).fullName] as const),
        ),
        Promise.all(jobIds.map(async (id) => [id, (await api.job(id, signal)).title] as const)),
      ]);
      return {
        ...data,
        people: new Map(people),
        postings: new Map(postings),
        showCoverage: !!job && data.items.some((row) => row.matchCoverage),
      };
    },
    [api, query, stack, job, candidate],
  );
  return (
    <>
      {filters && (
        <form
          className="workspace-panel recruit-filters"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget),
              next: Record<string, string> = {};
            for (const key of ['source', 'status']) {
              const value = formValue(data, key);
              if (value) next[key] = value;
            }
            if (jobFilter) next.jobId = jobFilter;
            for (const key of ['from', 'to']) {
              const value = formValue(data, key);
              if (value) {
                const date = new Date(value + 'T00:00:00Z');
                if (Number.isNaN(date.valueOf())) {
                  setError('Enter valid UTC dates.');
                  return;
                }
                next[key] = date.toISOString();
              }
            }
            if (!applicationQuery.safeParse(next).success) {
              setError('The start date must be before the end date.');
              return;
            }
            setError('');
            apply(next);
            page([]);
          }}
        >
          <JobFilter api={api} onError={onError} value={jobFilter} onChange={setJob} />
          <label className="form-field">
            Source
            <select name="source">
              <option value="">All sources</option>
              <option value="PUBLIC">Careers portal</option>
              <option value="MANUAL">Manual</option>
            </select>
          </label>
          <label className="form-field">
            Status
            <select name="status">
              <option value="">All statuses</option>
              {recruitmentStages.map((stage) => (
                <option key={stage} value={stage}>
                  {stageName[stage]}
                </option>
              ))}
            </select>
          </label>
          <label className="form-field">
            From date (UTC)
            <input name="from" type="date" />
          </label>
          <label className="form-field">
            Before date (UTC)
            <input name="to" type="date" />
          </label>
          <button className="action secondary">Apply filters</button>
        </form>
      )}
      <Feedback>{error}</Feedback>
      <Read
        key={JSON.stringify([query, stack])}
        load={load}
        onError={onError}
        loading="Loading applications…"
      >
        {(data) => (
          <>
            {data.items.length ? (
              <div className="workspace-table-frame">
                <table className="workspace-table recruit-table" aria-label="Applications">
                  <thead>
                    <tr>
                      {!candidate && <th>Candidate</th>}
                      {!job && <th>Job</th>}
                      <th>Source</th>
                      <th>Submitted</th>
                      <th>Status</th>
                      {data.showCoverage && <th>Match coverage</th>}
                      <th>Application</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.id}>
                        {!candidate && (
                          <td data-label="Candidate">
                            <WorkspaceLink href={api.root + '/candidates/' + row.candidateId}>
                              {data.people.get(row.candidateId)}
                            </WorkspaceLink>
                          </td>
                        )}
                        {!job && (
                          <td data-label="Job">
                            <WorkspaceLink href={api.root + '/jobs/' + row.jobId}>
                              {data.postings.get(row.jobId)}
                            </WorkspaceLink>
                            <small>
                              <WorkspaceLink href={api.root + '/jobs/' + row.jobId + '/pipeline'}>
                                Job pipeline
                              </WorkspaceLink>
                            </small>
                          </td>
                        )}
                        <td data-label="Source">{sourceName(row.source)}</td>
                        <td data-label="Submitted">
                          <DateValue value={row.submittedAt} />
                        </td>
                        <td data-label="Status">
                          <span className="job-status pipeline-stage-tag" data-stage={row.status}>
                            {stageName[row.status]}
                          </span>
                        </td>
                        {data.showCoverage && (
                          <td data-label="Match coverage">
                            {row.matchCoverage ? (
                              <MatchCoverageIndicator coverage={row.matchCoverage} />
                            ) : (
                              'Unavailable'
                            )}
                          </td>
                        )}
                        <td data-label="Application">
                          <WorkspaceLink href={api.root + '/applications/' + row.id}>
                            View application
                          </WorkspaceLink>
                          {row.hasResume && <small>PDF attached</small>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="workspace-panel">
                {Object.keys(query).length
                  ? 'No applications match these filters.'
                  : 'No applications yet.'}
              </div>
            )}
            <Pages next={data.nextCursor} stack={stack} change={page} />
          </>
        )}
      </Read>
    </>
  );
}
function JobFilter({
  api,
  onError,
  value,
  onChange,
}: {
  api: RecruitmentApi;
  onError: HandleError;
  value: string;
  onChange: (id: string) => void;
}) {
  const [cursor, setCursor] = useState<string | null>(null);
  const load = useCallback(
    (signal: AbortSignal) => api.jobs({ limit: '20', ...(cursor ? { cursor } : {}) }, signal),
    [api, cursor],
  );
  const [label, setLabel] = useState('');
  return (
    <Read key={cursor ?? ''} load={load} onError={onError} loading="Loading job filters…">
      {(page) => (
        <div className="form-field">
          <label>
            Job
            <select
              value={value}
              onChange={(event) => {
                onChange(event.target.value);
                setLabel(event.target.selectedOptions[0]?.text ?? '');
              }}
            >
              <option value="">All jobs</option>
              {value && !page.items.some((row) => row.id === value) && (
                <option value={value}>{label}</option>
              )}
              {page.items.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.title}
                </option>
              ))}
            </select>
          </label>
          <div className="workspace-actions">
            {cursor && (
              <button className="action secondary" type="button" onClick={() => setCursor(null)}>
                First jobs
              </button>
            )}
            {page.nextCursor && (
              <button
                className="action secondary"
                type="button"
                onClick={() => setCursor(page.nextCursor)}
              >
                More jobs
              </button>
            )}
          </div>
        </div>
      )}
    </Read>
  );
}

export function JobApplications({
  api,
  onError,
  onWriteError,
  navigate,
  job,
  closed,
}: { job: string; closed: boolean } & WorkspaceRecruitment) {
  const [adding, show] = useState(false);
  return (
    <section className="workspace-panel workspace-stack" aria-labelledby="job-applicants">
      <div className="workspace-heading">
        <div>
          <h2 id="job-applicants">Applications</h2>
          <p>Review submissions for this posting.</p>
        </div>
        {!closed && (
          <button
            type="button"
            className="action secondary"
            aria-expanded={adding}
            aria-controls="manual-application"
            onClick={() => show(!adding)}
          >
            <Plus size={16} aria-hidden="true" />
            {adding ? 'Close form' : 'Add manual application'}
          </button>
        )}
      </div>
      <div id="manual-application">
        {adding && (
          <Manual
            api={api}
            onError={onError}
            onWriteError={onWriteError}
            navigate={navigate}
            job={job}
          />
        )}
      </div>
      <ApplicationList api={api} onError={onError} job={job} />
    </section>
  );
}
function Manual({
  api,
  onError,
  onWriteError,
  navigate,
  job,
}: { job: string } & WorkspaceRecruitment) {
  const [candidate, setCandidate] = useState<Candidate | null>(null);
  const [issues, setIssues] = useState<Issues>({});
  const [unknown, setUnknown] = useState(false);
  const write = useWrite((error) => {
    if (error instanceof AuthError && error.code === 'TENANT_COMMIT_UNKNOWN') {
      setUnknown(true);
      return '';
    }
    if (error instanceof AuthError && error.code === 'APPLICATION_EXISTS')
      return safeWriteMessage(error);
    return onWriteError(error);
  });
  return (
    <div className="workspace-stack">
      {!candidate && !unknown && (
        <>
          <h3>Choose a candidate</h3>
          <CandidateList api={api} onError={onError} pick={setCandidate} />
        </>
      )}
      {candidate && (
        <form
          className="recruit-form workspace-stack"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (unknown || write.busy) return;
            const form = event.currentTarget;
            const coverLetter = formValue(new FormData(form), 'coverLetter');
            const parsed = manualApplicationInput.safeParse({
              candidateId: candidate.id,
              jobId: job,
              ...(coverLetter ? { coverLetter } : {}),
            });
            if (!parsed.success) {
              setIssues(fieldIssues(parsed.error));
              focusError(form);
              return;
            }
            const body = parsed.data;
            void write.run(
              (signal) => api.manual(body, signal),
              (value) => navigate(api.root + '/applications/' + value.id),
            );
          }}
        >
          <p>
            Selected candidate <strong>{candidate.fullName}</strong>
          </p>
          <fieldset disabled={write.busy || unknown} className="workspace-stack">
            <Notes error={issues.coverLetter} />
          </fieldset>
          <Feedback>{write.error}</Feedback>
          <Feedback>
            {unknown
              ? 'The result is unknown. Reload the job and review existing applications before creating again.'
              : ''}
          </Feedback>
          <div className="workspace-actions">
            <button className="action primary" disabled={write.busy || unknown}>
              {write.busy ? <Pending>Creating…</Pending> : 'Create application'}
            </button>
            {!unknown && !write.busy && (
              <button className="action secondary" type="button" onClick={() => setCandidate(null)}>
                Choose another candidate
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

export function ApplicationDetail({
  record,
  api,
  account,
  session,
  onError,
  onWriteError,
}: {
  record: Application;
  api: RecruitmentApi;
  account: string;
  session: string;
  onError: HandleError;
  onWriteError: HandleError;
}) {
  const [current, setCurrent] = useState(record);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState('');
  const [status, setStatus] = useState('');
  const [unknown, lock] = useState(false);
  const candidate = useCallback(
    (signal: AbortSignal) => api.candidate(record.candidateId, signal),
    [api, record.candidateId],
  );
  const job = useCallback(
    (signal: AbortSignal) => api.job(record.jobId, signal),
    [api, record.jobId],
  );
  const refresh = useCallback(
    (signal: AbortSignal) => api.application(record.id, signal),
    [api, record.id],
  );
  const upload = useWrite((error) => {
    if (resumeIssue(error)) {
      setProblem(safeWriteMessage(error));
      return '';
    }
    if (
      error instanceof AuthError &&
      ['TENANT_COMMIT_UNKNOWN', 'VERSION_CONFLICT', 'RESUME_EXISTS'].includes(error.code ?? '')
    ) {
      lock(true);
      return '';
    }
    return onWriteError(error);
  });
  const download = useWrite(onError);
  return (
    <>
      <Heading
        title="Application details"
        description="Review the original submission and its linked records."
      >
        <span className="job-status pipeline-stage-tag" data-stage={current.status}>
          {stageName[current.status]}
        </span>
      </Heading>
      <div className="recruit-detail-grid">
        <section className="workspace-panel workspace-stack">
          <h2>Submitted contact snapshot</h2>
          <dl className="recruit-facts">
            <div>
              <dt>Full name</dt>
              <dd>{current.snapshot.fullName}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{current.snapshot.email}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{current.snapshot.phone ?? '—'}</dd>
            </div>
          </dl>
          {current.coverLetter && (
            <>
              <h2>Cover letter</h2>
              <p className="recruit-text">{current.coverLetter}</p>
            </>
          )}
        </section>
        <section className="workspace-panel workspace-stack">
          <h2>Application record</h2>
          <dl className="recruit-facts">
            <div>
              <dt>Source</dt>
              <dd>{sourceName(current.source)}</dd>
            </div>
            <div>
              <dt>Submitted</dt>
              <dd>
                <DateValue value={current.submittedAt} />
              </dd>
            </div>
            <div>
              <dt>Current candidate profile</dt>
              <dd>
                <Read load={candidate} onError={onError} loading="Loading candidate…">
                  {(row) => (
                    <WorkspaceLink href={api.root + '/candidates/' + row.id}>
                      {row.fullName}
                    </WorkspaceLink>
                  )}
                </Read>
              </dd>
            </div>
            <div>
              <dt>Job</dt>
              <dd>
                <Read load={job} onError={onError} loading="Loading posting…">
                  {(row) => (
                    <WorkspaceLink href={api.root + '/jobs/' + row.id}>{row.title}</WorkspaceLink>
                  )}
                </Read>
              </dd>
            </div>
          </dl>
        </section>
      </div>
      <section className="workspace-panel workspace-stack">
        <h2>Resume</h2>
        <Feedback>{download.error || upload.error}</Feedback>
        <Feedback positive>{status}</Feedback>
        {current.resume ? (
          <div className="workspace-actions">
            <span className="recruit-file">
              <FileText size={18} aria-hidden="true" />
              PDF · {Math.ceil(current.resume.size / 1024)} KB
            </span>
            <button
              className="action secondary"
              type="button"
              disabled={download.busy}
              onClick={() =>
                void download.run(
                  (signal) => api.download(current.id, signal),
                  (blob) => {
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = 'resume.pdf';
                    document.body.append(link);
                    link.click();
                    link.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                  },
                )
              }
            >
              <Download size={16} aria-hidden="true" />
              Download resume
            </button>
          </div>
        ) : (
          <p>No resume attached.</p>
        )}
        {unknown ? (
          <>
            <Feedback>
              The attachment may already exist. Check the saved application before uploading again.
            </Feedback>
            <Read load={refresh} onError={onError} loading="Checking the saved application…">
              {(value) => (
                <button
                  className="action secondary"
                  type="button"
                  onClick={() => {
                    setCurrent(value);
                    lock(false);
                    setFile(null);
                  }}
                >
                  Use current application
                </button>
              )}
            </Read>
          </>
        ) : (
          !current.resume &&
          !terminal(current.status) && (
            <form
              className="workspace-stack recruit-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                const form = event.currentTarget;
                if (!file) {
                  setProblem('Choose a PDF to upload.');
                  focusError(form);
                  return;
                }
                setProblem('');
                void upload.run(
                  async (signal) => {
                    const resume = await encodeResume(file);
                    if (signal.aborted) throw new Error();
                    return api.attach(current.id, { version: current.version, resume }, signal);
                  },
                  (value) => {
                    setCurrent(value);
                    setFile(null);
                    setStatus('Resume attached.');
                  },
                );
              }}
            >
              <fieldset disabled={upload.busy}>
                <FileField
                  error={problem}
                  onChange={(value) => {
                    setFile(value);
                    setProblem('');
                  }}
                />
              </fieldset>
              <button className="action primary" disabled={upload.busy}>
                {upload.busy ? <Pending>Uploading…</Pending> : 'Attach PDF'}
              </button>
            </form>
          )
        )}
      </section>
      {current.resume && (
        <ResumeAnalysis
          key={current.resume.id}
          root={api.root}
          application={current.id}
          resume={current.resume.id}
          session={session}
          account={account}
          onError={onError}
          onWriteError={onWriteError}
        />
      )}
      {current.resume && (
        <CandidateMatch
          key={current.resume.id}
          root={api.root}
          application={current.id}
          jobId={current.jobId}
          resumeId={current.resume.id}
          session={session}
          account={account}
          onError={onError}
          onWriteError={onWriteError}
        />
      )}
      <ApplicationInterviews
        recruitment={api}
        application={current.id}
        job={current.jobId}
        terminal={terminal(current.status)}
        session={session}
        onError={onError}
      />
      <PipelineDetails
        record={record}
        recruitment={api}
        account={account}
        session={session}
        onRecord={setCurrent}
        onError={onError}
        onWriteError={onWriteError}
      />
    </>
  );
}
