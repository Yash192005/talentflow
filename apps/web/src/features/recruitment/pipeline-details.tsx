import { useCallback, useId, useMemo, useRef, useState } from 'react';
import { History, MessageSquare, RefreshCw } from 'lucide-react';
import { noteCreateInput, type JobDetail } from '@talentflow/shared';
import { Feedback } from '../../components/auth-controls';
import { Pages, Read } from '../jobs/read';
import { Confirm, DateValue } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import { useWrite, type HandleError } from '../workspace/state';
import type { Application, RecruitmentApi } from './client';
import { pipelineApi, type PipelineApi, type RecruiterNote } from './pipeline-client';
import { MoveDialog } from './pipeline-move';
import { stageName, stageOptions, terminal } from './pipeline-policy';
import {
  pipelineFailure,
  pipelineNeedsReview,
  setPipelineReview,
  type PipelineOutcome,
  type PipelineScope,
} from './pipeline-review';

type ReadProps = { onError: HandleError; onWriteError: HandleError };
type Draft = { note?: RecruiterNote };
const listLimit = '8';
const listQuery = (cursor?: string) => ({ limit: listLimit, ...(cursor ? { cursor } : {}) });

export function PipelineDetails({
  record,
  recruitment,
  account,
  session,
  onRecord,
  onError,
  onWriteError,
}: ReadProps & {
  record: Application;
  recruitment: RecruitmentApi;
  account: string;
  session: string;
  onRecord: (record: Application) => void;
}) {
  const { id, organizationId } = record;
  const scope = { account, organization: organizationId };
  const api = useMemo(() => pipelineApi(organizationId, session), [organizationId, session]);
  const [revision, refresh] = useState(0);
  const [reviewing, setReviewing] = useState(() => pipelineNeedsReview(scope, id));
  const [report, setReport] = useState<PipelineOutcome | null>(null);
  const focus = useRef<HTMLHeadingElement>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const [current, history, notes] = await Promise.all([
        recruitment.application(id, signal),
        api.history(id, listQuery(), signal),
        api.notes(id, listQuery(), signal),
      ]);
      const job = await recruitment.job(current.jobId, signal);
      if (!signal.aborted) onRecord(current);
      return { current, job, history, notes };
    },
    [api, recruitment, id, onRecord],
  );

  function reload(outcome: PipelineOutcome | null) {
    setReport(outcome);
    setReviewing(pipelineNeedsReview(scope, id));
    refresh((value) => value + 1);
    requestAnimationFrame(() => focus.current?.focus());
  }

  return (
    <section className="workspace-stack" aria-labelledby="application-pipeline">
      <div className="workspace-heading pipeline-detail-heading">
        <div>
          <h2 id="application-pipeline" ref={focus} tabIndex={-1}>
            Recruitment pipeline
          </h2>
        </div>
        <button type="button" className="action secondary" onClick={() => reload(null)}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh pipeline
        </button>
      </div>
      {reviewing && (
        <Feedback>
          A change may have been saved. Check the saved stage, history and notes before continuing.
        </Feedback>
      )}
      {report === 'conflict' && (
        <Feedback>
          The record changed. Review the latest saved information before trying again.
        </Feedback>
      )}
      {report === 'saved' && <Feedback positive>Pipeline change saved.</Feedback>}
      <Read
        key={revision}
        load={load}
        onError={onError}
        loading="Loading stage history and recruiter notes…"
      >
        {(data) => (
          <SavedPipeline
            {...data}
            api={api}
            scope={scope}
            reviewing={reviewing}
            onResult={reload}
            onError={onError}
            onWriteError={onWriteError}
            acknowledge={() => {
              setPipelineReview(scope, id, false);
              setReviewing(false);
              requestAnimationFrame(() => focus.current?.focus());
            }}
          />
        )}
      </Read>
    </section>
  );
}

function SavedPipeline({
  current,
  job,
  history,
  notes,
  api,
  scope,
  reviewing,
  acknowledge,
  onResult,
  onError,
  onWriteError,
}: ReadProps & {
  current: Application;
  job: JobDetail;
  history: Awaited<ReturnType<PipelineApi['history']>>;
  notes: Awaited<ReturnType<PipelineApi['notes']>>;
  api: PipelineApi;
  scope: PipelineScope;
  reviewing: boolean;
  acknowledge: () => void;
  onResult: (outcome: PipelineOutcome) => void;
}) {
  const [moving, setMoving] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const { id, status, snapshot } = current;
  const writable = !reviewing && job.status !== 'CLOSED' && !terminal(status);
  const idFor = (actor: string) => (actor === scope.account ? 'You' : 'Member ' + actor);
  const loadHistory = useCallback(
    (cursor: string, signal: AbortSignal) => api.history(id, listQuery(cursor), signal),
    [api, id],
  );
  const loadNotes = useCallback(
    (cursor: string, signal: AbortSignal) => api.notes(id, listQuery(cursor), signal),
    [api, id],
  );

  return (
    <>
      <div className="workspace-panel pipeline-record-actions">
        <div>
          <p>Current stage</p>
          <strong>{stageName[status]}</strong>
          {job.status === 'CLOSED' ? (
            <p>This job is closed. The pipeline is read-only.</p>
          ) : terminal(status) ? (
            <p>This application is in a final stage.</p>
          ) : null}
        </div>
        <div className="workspace-actions">
          {reviewing && (
            <button className="action primary" type="button" onClick={acknowledge}>
              I reviewed the latest information
            </button>
          )}
          {writable && stageOptions(status, job.status).length > 0 && (
            <button className="action primary" type="button" onClick={() => setMoving(true)}>
              Move application
            </button>
          )}
          <WorkspaceLink
            className="action secondary"
            href={'/organizations/' + job.organizationId + '/jobs/' + job.id + '/pipeline'}
          >
            View job pipeline
          </WorkspaceLink>
        </div>
      </div>
      <div className="pipeline-detail-grid">
        <section className="workspace-panel workspace-stack" aria-labelledby="pipeline-history">
          <h3 id="pipeline-history">
            <History size={18} aria-hidden="true" /> Stage history
          </h3>
          <PipelineFeed
            initial={history}
            load={loadHistory}
            onError={onError}
            empty="No stage changes recorded."
          >
            {(event) => (
              <>
                <strong>
                  {stageName[event.from]} → {stageName[event.to]}
                </strong>
                <p className="pipeline-meta">
                  {idFor(event.actorId)} · <DateValue value={event.createdAt} time />
                </p>
                {event.reason && <p className="recruit-text">{event.reason}</p>}
              </>
            )}
          </PipelineFeed>
        </section>
        <section className="workspace-panel workspace-stack" aria-labelledby="pipeline-notes">
          <div className="pipeline-panel-heading">
            <h3 id="pipeline-notes">
              <MessageSquare size={18} aria-hidden="true" /> Recruiter notes
            </h3>
            {writable && (
              <button className="action secondary" type="button" onClick={() => setDraft({})}>
                Add note
              </button>
            )}
          </div>
          <PipelineFeed
            initial={notes}
            load={loadNotes}
            onError={onError}
            empty="No recruiter notes yet."
          >
            {(note) => (
              <>
                <p className="pipeline-meta">
                  {idFor(note.authorId)} · <DateValue value={note.createdAt} time />
                </p>
                {note.version > 1 && (
                  <p className="pipeline-meta">
                    Edited <DateValue value={note.updatedAt} time />
                  </p>
                )}
                <p className="recruit-text">{note.body}</p>
                {writable && note.authorId === scope.account && (
                  <button
                    className="action secondary"
                    type="button"
                    onClick={() => setDraft({ note })}
                  >
                    Edit note
                  </button>
                )}
              </>
            )}
          </PipelineFeed>
        </section>
      </div>
      {moving && (
        <MoveDialog
          api={api}
          scope={scope}
          row={current}
          job={job.status}
          name={snapshot.fullName}
          onError={onWriteError}
          onClose={() => setMoving(false)}
          onResult={onResult}
        />
      )}
      {draft && (
        <NoteDialog
          draft={draft}
          api={api}
          scope={scope}
          application={id}
          onClose={() => setDraft(null)}
          onResult={onResult}
          onError={onWriteError}
        />
      )}
    </>
  );
}

function PipelineFeed<T extends { id: string }>({
  initial,
  load,
  onError,
  empty,
  children,
}: {
  initial: { items: T[]; nextCursor: string | null };
  load: (cursor: string, signal: AbortSignal) => Promise<{ items: T[]; nextCursor: string | null }>;
  onError: HandleError;
  empty: string;
  children: (row: T) => React.ReactNode;
}) {
  const [stack, setStack] = useState<string[]>([]);
  const focus = useRef<HTMLDivElement>(null);
  const cursor = stack.at(-1);
  const read = useCallback((signal: AbortSignal) => load(cursor!, signal), [load, cursor]);
  const render = ({ items, nextCursor }: typeof initial) => (
    <>
      {items.length ? (
        <ul className="pipeline-feed">
          {items.map((row) => (
            <li key={row.id}>{children(row)}</li>
          ))}
        </ul>
      ) : (
        <p>{empty}</p>
      )}
      <Pages
        stack={stack}
        next={nextCursor}
        change={(value) => {
          focus.current?.focus();
          setStack(value);
        }}
      />
    </>
  );
  return (
    <div className="workspace-stack" ref={focus} tabIndex={-1}>
      {cursor ? (
        <Read key={cursor} load={read} onError={onError} loading="Loading more records…">
          {render}
        </Read>
      ) : (
        render(initial)
      )}
    </div>
  );
}

function NoteDialog({
  draft,
  api,
  scope,
  application,
  onClose,
  onResult,
  onError,
}: {
  draft: Draft;
  api: PipelineApi;
  scope: PipelineScope;
  application: string;
  onClose: () => void;
  onResult: (outcome: PipelineOutcome) => void;
  onError: HandleError;
}) {
  const { note } = draft;
  const [body, setBody] = useState(note?.body ?? '');
  const [issue, setIssue] = useState('');
  const errorId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const mutation = useWrite((error) => {
    const result = pipelineFailure(error);
    if (result !== 'unknown') setPipelineReview(scope, application, false);
    if (result === 'error') return onError(error);
    onResult(result);
    return '';
  });
  function submit() {
    if (
      mutation.busy ||
      pipelineNeedsReview(scope, application) ||
      (note && note.authorId !== scope.account)
    )
      return;
    const parsed = noteCreateInput.safeParse({ body });
    if (!parsed.success) {
      setIssue('Enter a note of up to 2,000 characters of plain text without angle brackets.');
      input.current?.focus();
      return;
    }
    setIssue('');
    setPipelineReview(scope, application, true);
    void mutation.run(
      (signal) =>
        note
          ? api.editNote(
              application,
              scope.account,
              note.id,
              { ...parsed.data, version: note.version },
              signal,
            )
          : api.addNote(application, scope.account, parsed.data, signal),
      () => {
        setPipelineReview(scope, application, false);
        onResult('saved');
      },
    );
  }
  return (
    <Confirm
      title={note ? 'Edit recruiter note' : 'Add recruiter note'}
      action="Save note"
      description="Notes are internal to this workspace. Avoid unnecessary personal information."
      busy={mutation.busy}
      error={mutation.error}
      onClose={onClose}
      onConfirm={submit}
    >
      <label className="form-field pipeline-dialog-fields">
        Note
        <textarea
          ref={input}
          rows={5}
          value={body}
          maxLength={2000}
          disabled={mutation.busy}
          aria-invalid={!!issue}
          aria-describedby={issue ? errorId : undefined}
          onChange={(event) => {
            setBody(event.currentTarget.value);
            setIssue('');
          }}
        />
        {issue && (
          <span role="alert" className="field-error" id={errorId}>
            {issue}
          </span>
        )}
      </label>
    </Confirm>
  );
}
