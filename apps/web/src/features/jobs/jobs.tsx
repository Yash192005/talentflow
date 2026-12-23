import { useLayoutEffect, useCallback, useMemo, useState } from 'react';
import type { JobDetail, Organization, TransitionJobInput, JobContent } from '@talentflow/shared';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { JobApplicants } from '../recruitment/workspace';
import { canRecruit } from '../recruitment/client';
import { PipelineBoard } from '../recruitment/pipeline-board';
import { AuthError } from '../auth/client';
import { Feedback } from '../../components/auth-controls';
import { useWrite, type HandleError } from '../workspace/state';
import { Heading, Confirm } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import type { Navigate } from '../workspace/routes';
import { jobsApi, type JobsApi } from './client';
import { Read } from './read';
import { Content } from './content';
import { Directory } from './directory';
import { Editor } from './editor';
import { guidance, initial, ready, type Values } from './values';
import { needsCreationReview, setCreationReview } from './creation-review';
import { careerPath, label } from './labels';

type Action = TransitionJobInput['action'];
type Lock = 'unknown' | 'conflict' | '';
export type Snapshot = {
  session: string;
  path: string;
  values: Values;
  version: number;
  lock: Lock;
  notice?: string;
};
export type DraftMemory = { current: Snapshot | null; store: (s: Snapshot | null) => void };
type Props = {
  org: Organization;
  session: string;
  account: string;
  route: string;
  memory: DraftMemory;
  onError: HandleError;
  onWriteError: HandleError;
  navigate: Navigate;
};
const actions: Record<JobDetail['status'], Action[]> = {
  DRAFT: ['PUBLISH'],
  PUBLISHED: ['PAUSE', 'CLOSE'],
  PAUSED: ['RESUME', 'CLOSE'],
  CLOSED: [],
};
const warning: Record<Action, string> = {
  PUBLISH: 'This posting will be visible to anyone with the development career link.',
  PAUSE: 'This removes the job from public listings until you resume it.',
  RESUME: 'This job will be visible on the career page again.',
  CLOSE:
    'Closing is permanent. This job cannot be reopened or edited and will disappear from the career page.',
};
export function Jobs(props: Props) {
  const { org, session, route, onError } = props;
  const api = useMemo(() => jobsApi(org.id, session), [org.id, session]);
  const write = ['OWNER', 'ADMIN', 'RECRUITER'].includes(org.role);
  const [id] = route.split('/');
  const load = useCallback((signal: AbortSignal) => api.get(id!, signal), [api, id]);
  const editing = route === 'new' || route.endsWith('/edit');
  if (!route)
    return (
      <>
        {write && needsCreationReview(props.account, org.id) && (
          <Feedback>
            Outcome unknown for a previous job creation. Review the directory before{' '}
            <WorkspaceLink className="workspace-inline-link" href={api.root + '/new'}>
              reconciling the attempt
            </WorkspaceLink>
            .
          </Feedback>
        )}
        <Directory api={api} write={write} orgPublic={org.publicId} onError={onError} />
      </>
    );
  if (route.endsWith('/pipeline'))
    return canRecruit(org.role) ? (
      <Read load={load} onError={onError}>
        {(job) => (
          <PipelineBoard
            job={job}
            account={props.account}
            session={session}
            onError={onError}
            onWriteError={props.onWriteError}
          />
        )}
      </Read>
    ) : (
      <Heading
        title="Access denied"
        description="Your workspace role doesn’t include pipeline access."
      />
    );
  const page = (job?: JobDetail) => (
    <RecordView {...props} api={api} editing={editing} write={write} original={job} />
  );
  return (
    <>
      <WorkspaceLink className="jobs-back" href={api.root}>
        <ArrowLeft size={16} />
        All jobs
      </WorkspaceLink>
      {editing && !write ? (
        <Heading
          title="Access denied"
          description="Your workspace role allows read-only access to jobs."
        />
      ) : route === 'new' ? (
        page()
      ) : (
        <Read load={load} onError={onError}>
          {page}
        </Read>
      )}
    </>
  );
}

function RecordView({
  api,
  org,
  original,
  editing,
  write,
  onError,
  onWriteError,
  navigate,
  memory,
  session,
  account,
  route,
}: Props & { api: JobsApi; original: JobDetail | undefined; editing: boolean; write: boolean }) {
  const path = api.root + '/' + route;
  const [job, update] = useState(original);
  const [draft, set] = useState<Snapshot>(() =>
    memory.current?.session === session && memory.current.path === path
      ? memory.current
      : { path, session, version: original?.version ?? 0, values: initial(original), lock: '' },
  );
  const creating = route === 'new';
  const [creationReview, reviewCreation] = useState(
    () => creating && needsCreationReview(account, org.id),
  );
  const [confirmReview, askReview] = useState(false);
  const [showApplicants, setShowApplicants] = useState(false);
  const [action, ask] = useState<Action | null>(null);
  const [notice, notify] = useState(draft.notice ?? '');
  const lock =
    (creationReview ? 'unknown' : draft.lock) ||
    (editing && job && job.version !== draft.version ? 'conflict' : '');
  const detail = job ? api.root + '/' + job.id : api.root;
  const compare = useCallback((signal: AbortSignal) => api.get(job!.id, signal), [api, job]);
  const recent = useCallback((signal: AbortSignal) => api.list({ limit: '5' }, signal), [api]);
  function remember(delta: Partial<Snapshot>) {
    memory.store({ ...draft, ...delta });
    set({ ...draft, ...delta });
  }
  const mutation = useWrite((error) => {
    ask(null);
    if (creating) {
      const unknown = error instanceof AuthError && error.code === 'TENANT_COMMIT_UNKNOWN';
      setCreationReview(account, org.id, unknown);
      reviewCreation(unknown);
      return unknown ? '' : onWriteError(error);
    }
    if (
      error instanceof AuthError &&
      (error.code === 'TENANT_COMMIT_UNKNOWN' ||
        (error.status === 409 &&
          (error.code?.startsWith('JOB_') || error.code === 'INVALID_JOB_TRANSITION')))
    ) {
      remember({
        notice: '',
        lock: error.code === 'TENANT_COMMIT_UNKNOWN' ? 'unknown' : 'conflict',
      });
      return '';
    }
    memory.store({ ...draft, notice: '' });
    return onWriteError(error);
  });
  useLayoutEffect(() => {
    if (memory.current?.notice) memory.store(null);
  }, [memory]);
  useLayoutEffect(() => {
    if (lock || mutation.error || notice) {
      document.getElementById('main')?.focus();
      document.getElementById('main')?.scrollIntoView?.();
    }
  }, [lock, mutation.error, notice]);
  function submit(content: JobContent | Action) {
    if (lock || mutation.busy || (creating && needsCreationReview(account, org.id))) return;
    notify('');
    // A focus-triggered session check can unmount this view before a response arrives.
    if (creating) setCreationReview(account, org.id, true);
    memory.store({ ...draft, notice: '', lock: creating ? '' : 'unknown' });
    void mutation.run(
      (signal) =>
        typeof content === 'string'
          ? api.transition(job!.id, { version: job!.version, action: content }, signal)
          : job
            ? api.edit(job.id, draft.version, content, signal)
            : api.create(content, signal, crypto.randomUUID()),
      (result) => {
        if (creating) setCreationReview(account, org.id, false);
        memory.store(null);
        ask(null);
        if (editing) {
          const target = api.root + '/' + result.id;
          memory.store({
            path: target,
            session,
            values: {},
            version: result.version,
            lock: '',
            notice: job ? 'Changes saved.' : 'Draft saved.',
          });
          navigate(target, true);
        } else {
          update(result);
          notify('Job status changed to ' + label(result.status) + '.');
        }
      },
    );
  }
  return (
    <>
      {editing ? (
        <Heading
          title={job ? 'Edit job' : 'Create job'}
          description={
            (job?.status === 'PUBLISHED'
              ? 'Saved changes appear publicly. '
              : job?.status === 'PAUSED'
                ? 'This job stays paused. '
                : 'Save a private draft with just a title. ') + guidance
          }
        />
      ) : (
        job && (
          <>
            <span className={'job-status ' + job.status}>{label(job.status)}</span>
            <Heading title={job.title} />
          </>
        )
      )}
      <Feedback>{mutation.error}</Feedback>
      <Feedback positive>{notice}</Feedback>
      {lock && (
        <div className="workspace-panel workspace-stack">
          <Feedback>
            {lock === 'unknown'
              ? 'Outcome unknown. The change may have been applied. Check the latest records before trying again.'
              : 'Another change occurred. Your edits have not been submitted again.'}
          </Feedback>
          {job ? (
            <Read load={compare} onError={onError}>
              {(latest) => (
                <>
                  <p>
                    Latest saved job · {latest.title} · {label(latest.status)} · version{' '}
                    {latest.version}
                  </p>
                  <details>
                    <summary>Review latest saved content</summary>
                    <Content job={latest} record={latest} />
                  </details>
                  <button
                    className="action secondary"
                    onClick={() => {
                      memory.store(null);
                      window.location.reload();
                    }}
                  >
                    Reload current job{editing ? ' and discard edits' : ''}
                  </button>
                </>
              )}
            </Read>
          ) : (
            <>
              <h2>Recently created jobs</h2>
              <Read load={recent} onError={onError}>
                {(page) => (
                  <>
                    {page.items.length ? (
                      page.items.map((item) => (
                        <WorkspaceLink
                          key={item.id}
                          className="workspace-inline-link"
                          href={api.root + '/' + item.id}
                        >
                          {item.title}
                        </WorkspaceLink>
                      ))
                    ) : (
                      <p>No jobs visible yet.</p>
                    )}
                    <button
                      type="button"
                      className="action secondary"
                      onClick={() => askReview(true)}
                    >
                      Confirm review
                    </button>
                  </>
                )}
              </Read>
              <WorkspaceLink className="workspace-inline-link" href={api.root}>
                Inspect all jobs
              </WorkspaceLink>
              {confirmReview && (
                <Confirm
                  title="Allow a new job creation?"
                  description="Confirm you reviewed the postings. A matching title or an empty list cannot establish whether the earlier request succeeded. Creating again may produce a duplicate if the earlier request still commits."
                  action="Allow a new attempt"
                  busy={false}
                  error=""
                  onClose={() => askReview(false)}
                  onConfirm={() => {
                    setCreationReview(account, org.id, false);
                    reviewCreation(false);
                    askReview(false);
                    requestAnimationFrame(() => document.getElementById('j-title')?.focus());
                  }}
                />
              )}
            </>
          )}
        </div>
      )}
      {editing && job?.status === 'CLOSED' && !lock ? (
        <Feedback>Closed jobs cannot be edited.</Feedback>
      ) : editing ? (
        <Editor
          values={draft.values}
          change={(values) => remember({ values })}
          save={submit}
          cancel={detail}
          mode={job?.status ?? 'DRAFT'}
          busy={mutation.busy}
          locked={!!lock}
        />
      ) : (
        job && (
          <>
            {!lock && (
              <div className="workspace-actions">
                {write && job.status !== 'CLOSED' && (
                  <WorkspaceLink className="action secondary" href={detail + '/edit'}>
                    Edit job
                  </WorkspaceLink>
                )}
                {write &&
                  actions[job.status].map((a) => (
                    <button
                      key={a}
                      className={'action ' + (a === 'CLOSE' ? 'danger' : 'primary')}
                      disabled={mutation.busy}
                      onClick={() => {
                        mutation.clear();
                        ask(a);
                      }}
                    >
                      {label(a)}
                    </button>
                  ))}
                {job.status === 'PUBLISHED' && org.publicId && (
                  <a
                    className="action secondary"
                    target="_blank"
                    rel="noreferrer"
                    href={careerPath(org.publicId, job.publicId)}
                  >
                    Public job <ArrowUpRight size={16} />
                  </a>
                )}
              </div>
            )}
            {job.status === 'DRAFT' && !ready(job) && <p>{guidance}</p>}
            {job.status === 'CLOSED' && <p>This job is permanently closed.</p>}
            <Content job={job} record={job} />
            {canRecruit(org.role) && (
              <div className="workspace-stack">
                <WorkspaceLink
                  className="action primary applicant-toggle"
                  href={detail + '/pipeline'}
                >
                  Open recruitment pipeline
                </WorkspaceLink>
                <button
                  type="button"
                  className="action secondary applicant-toggle"
                  aria-expanded={showApplicants}
                  aria-controls="job-applicant-panel"
                  onClick={() => setShowApplicants(!showApplicants)}
                >
                  {showApplicants ? 'Hide applications' : 'View job applications'}
                </button>
                <div id="job-applicant-panel">
                  {showApplicants && (
                    <JobApplicants
                      org={org}
                      session={session}
                      job={job.id}
                      closed={job.status === 'CLOSED'}
                      onError={onError}
                      onWriteError={onWriteError}
                      navigate={navigate}
                    />
                  )}
                </div>
              </div>
            )}
            {action && (
              <Confirm
                title={label(action) + ' job?'}
                action={label(action) + ' job'}
                description={warning[action]}
                danger={action === 'CLOSE'}
                busy={mutation.busy}
                error=""
                onClose={() => ask(null)}
                onConfirm={() => submit(action)}
              />
            )}
          </>
        )
      )}
    </>
  );
}
