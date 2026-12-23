import { useCallback, useRef, useState } from 'react';
import {
  feedbackCriteria,
  feedbackObservations,
  interviewFeedbackInput,
  interviewTransition,
  terminalRecruitmentStages,
  type FeedbackInput,
  type Interview,
  type InterviewFeedback,
  type InterviewTransition,
} from '@talentflow/shared';
import { Feedback } from '../../components/auth-controls';
import { AuthError } from '../auth/client';
import { Pages, Read } from '../jobs/read';
import type { RecruitmentApi } from '../recruitment/client';
import { Confirm, Heading } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import { useWrite, type HandleError } from '../workspace/state';
import { InterviewStatus } from './calendar';
import type { InterviewApi } from './client';
import { ScheduleForm } from './schedule';
import { statusLabel, typeLabel } from './labels';
import { localLabel } from './time';

const criteriaLabel = {
  ROLE_SKILLS: 'Role skills',
  WORK_SAMPLE: 'Work sample',
  JOB_RELATED_REASONING: 'Job-related reasoning',
};
const observationsLabel = {
  NOT_ASSESSED: 'Not assessed',
  EVIDENCE_OBSERVED: 'Evidence observed',
  EVIDENCE_INCOMPLETE: 'Evidence incomplete',
};
const eventLabel = { ...statusLabel, RESCHEDULED: 'Rescheduled' };
const pageQuery = (cursor?: string) => ({ limit: '8', ...(cursor ? { cursor } : {}) });
type Props = {
  api: InterviewApi;
  account: string;
  onError: HandleError;
  onWriteError: HandleError;
};

export function InterviewDetailPage({
  api,
  recruitment,
  id,
  account,
  onError,
  onWriteError,
}: Props & {
  recruitment: RecruitmentApi;
  id: string;
}) {
  const [revision, next] = useState(0);
  const [notice, inform] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const load = useCallback(
    async (signal: AbortSignal) => {
      const row = await api.detail(id, signal);
      const [application, job] = await Promise.all([
        recruitment.application(row.applicationId, signal),
        recruitment.job(row.jobId, signal),
      ]);
      return {
        row,
        canSchedule:
          job.status !== 'CLOSED' && !terminalRecruitmentStages.includes(application.status),
      };
    },
    [api, id, recruitment],
  );
  function refresh(note = '') {
    inform(note);
    next((value) => value + 1);
    requestAnimationFrame(() => heading.current?.focus());
  }
  return (
    <>
      <WorkspaceLink className="jobs-back" href={api.path}>
        ← Interviews
      </WorkspaceLink>
      <Heading title="Interview details" headingRef={heading}>
        <button className="action secondary" onClick={() => refresh()} type="button">
          Refresh interview
        </button>
      </Heading>
      <Feedback positive>{notice}</Feedback>
      <Read key={revision} load={load} onError={onError} loading="Loading interview…">
        {({ row, canSchedule }) => (
          <InterviewRecord
            row={row}
            canSchedule={canSchedule}
            api={api}
            account={account}
            onError={onError}
            onWriteError={onWriteError}
            refresh={refresh}
          />
        )}
      </Read>
    </>
  );
}

function InterviewRecord({
  row,
  canSchedule,
  api,
  account,
  onError,
  onWriteError,
  refresh,
}: Props & {
  row: Interview;
  canSchedule: boolean;
  refresh: (message?: string) => void;
}) {
  const [editing, edit] = useState(false);
  const [action, choose] = useState<InterviewTransition['status'] | null>(null);
  const [reason, setReason] = useState('');
  const [issue, setIssue] = useState('');
  const [review, setReview] = useState<InterviewFeedback | 'new' | null>(null);
  const [historyPages, historyPage] = useState<string[]>([]);
  const [feedbackPages, feedbackPage] = useState<string[]>([]);
  const hc = historyPages.at(-1),
    fc = feedbackPages.at(-1);
  const history = useCallback(
    (signal: AbortSignal) => api.history(row.id, pageQuery(hc), signal),
    [api, row.id, hc],
  );
  const feedback = useCallback(
    (signal: AbortSignal) => api.feedback(row.id, pageQuery(fc), signal),
    [api, row.id, fc],
  );
  const scheduled = row.status === 'SCHEDULED';
  const assigned = row.interviewerIds.includes(account);
  const [checkedAt] = useState(Date.now);
  const mayRecordOutcome = scheduled && Date.parse(row.endAt) <= checkedAt;
  const stale = (error: unknown) => {
    if (error instanceof AuthError && error.code === 'INTERVIEWER_REQUIRED') return error.message;
    if (
      error instanceof AuthError &&
      [
        'INTERVIEW_VERSION_CHANGED',
        'INTERVIEW_FINAL',
        'TENANT_COMMIT_UNKNOWN',
        'INTERVIEW_FEEDBACK_EXISTS',
      ].includes(error.code ?? '')
    ) {
      refresh('The saved interview was reloaded. Check the current record before trying again.');
      return '';
    }
    return onWriteError(error);
  };
  const mutation = useWrite(stale);
  const note = useWrite(stale);

  return (
    <>
      <section
        className="workspace-panel workspace-stack interview-record"
        aria-labelledby="interview-context"
      >
        <div className="interview-toolbar">
          <div>
            <h2 id="interview-context">{row.candidateName}</h2>
            <p>
              {row.jobTitle} · Round {row.round} · {typeLabel[row.type]}
            </p>
          </div>
          <InterviewStatus row={row} />
        </div>
        <dl className="recruit-facts interview-facts">
          <div>
            <dt>Starts</dt>
            <dd>
              <time dateTime={row.startAt}>{localLabel(row.startAt, row.timeZone)}</time>
            </dd>
          </div>
          <div>
            <dt>Ends</dt>
            <dd>
              <time dateTime={row.endAt}>{localLabel(row.endAt, row.timeZone)}</time>
            </dd>
          </div>
          <div>
            <dt>Time zone</dt>
            <dd>{row.timeZone}</dd>
          </div>
          <div>
            <dt>Interviewers</dt>
            <dd>{row.interviewers.map((item) => item.name).join(', ')}</dd>
          </div>
          {row.location && (
            <div>
              <dt>Location</dt>
              <dd>{row.location}</dd>
            </div>
          )}
          {row.meetingLink && (
            <div>
              <dt>Meeting</dt>
              <dd>
                <a href={row.meetingLink} target="_blank" rel="noreferrer">
                  Open meeting link
                </a>
              </dd>
            </div>
          )}
        </dl>
        <div className="workspace-actions">
          <WorkspaceLink
            className="action secondary"
            href={api.root + '/applications/' + row.applicationId}
          >
            View application
          </WorkspaceLink>
          {scheduled && canSchedule && (
            <button
              type="button"
              className="action secondary"
              aria-expanded={editing}
              onClick={() => edit(!editing)}
            >
              {editing ? 'Close reschedule form' : 'Reschedule'}
            </button>
          )}
          {scheduled && (
            <button
              type="button"
              className="action secondary"
              onClick={() => {
                setIssue('');
                choose('CANCELLED');
              }}
            >
              Cancel interview
            </button>
          )}
          {mayRecordOutcome && (
            <>
              <button type="button" className="action primary" onClick={() => choose('COMPLETED')}>
                Mark completed
              </button>
              <button type="button" className="action secondary" onClick={() => choose('NO_SHOW')}>
                Mark no-show
              </button>
            </>
          )}
        </div>
        {scheduled && !canSchedule && (
          <p>This application is closed or final. Rescheduling is unavailable.</p>
        )}
        {scheduled && !mayRecordOutcome && (
          <p>Refresh after the interview ends to record its outcome.</p>
        )}
      </section>
      {editing && (
        <ScheduleForm
          api={api}
          existing={row}
          application={row.applicationId}
          onError={onError}
          onWriteError={onWriteError}
          onSaved={() => refresh('Interview rescheduled.')}
          reload={() => refresh()}
        />
      )}
      {action && (
        <Confirm
          title={action === 'CANCELLED' ? 'Cancel interview?' : 'Record interview outcome?'}
          action={action === 'CANCELLED' ? 'Confirm cancellation' : 'Confirm outcome'}
          description={
            action === 'CANCELLED'
              ? 'This releases the reserved time. The cancellation reason stays in the interview history.'
              : 'This records the outcome without changing the application stage.'
          }
          busy={mutation.busy}
          error={issue || mutation.error}
          danger={action === 'CANCELLED'}
          onClose={() => {
            choose(null);
            setReason('');
            setIssue('');
          }}
          onConfirm={() => {
            const result = interviewTransition.safeParse({
              version: row.version,
              status: action,
              ...(action === 'CANCELLED' ? { reason } : {}),
            });
            if (!result.success) {
              setIssue('Enter a cancellation reason of up to 400 characters.');
              return;
            }
            setIssue('');
            void mutation.run(
              (signal) => api.outcome(row.id, result.data, signal),
              () => refresh('Interview outcome saved.'),
            );
          }}
        >
          {action === 'CANCELLED' && (
            <label className="form-field interview-reason">
              Cancellation reason
              <textarea
                rows={3}
                maxLength={400}
                value={reason}
                aria-invalid={!!issue}
                required
                onChange={(event) => {
                  setReason(event.target.value);
                  setIssue('');
                }}
              />
            </label>
          )}
        </Confirm>
      )}
      <div className="interview-detail-grid">
        <section className="workspace-panel workspace-stack" aria-labelledby="interview-changes">
          <h2 id="interview-changes">Scheduling history</h2>
          <Read
            key={hc ?? ''}
            load={history}
            onError={onError}
            loading="Loading interview changes…"
          >
            {(page) => (
              <>
                <ul className="interview-feed">
                  {page.items.map((event) => (
                    <li key={event.id}>
                      <strong>{eventLabel[event.action]}</strong>
                      <small>
                        {event.actorName} ·{' '}
                        <time dateTime={event.at}>{localLabel(event.at, row.timeZone)}</time>
                      </small>
                      {event.previous && (
                        <p>
                          Previous · {localLabel(event.previous.startAt, event.previous.timeZone)} –{' '}
                          {localLabel(event.previous.endAt, event.previous.timeZone, false)}
                        </p>
                      )}
                      {event.next && (
                        <p>
                          Reserved · {localLabel(event.next.startAt, event.next.timeZone)} –{' '}
                          {localLabel(event.next.endAt, event.next.timeZone, false)}
                        </p>
                      )}
                      {event.reason && <p className="recruit-text">{event.reason}</p>}
                    </li>
                  ))}
                </ul>
                <Pages next={page.nextCursor} stack={historyPages} change={historyPage} />
              </>
            )}
          </Read>
        </section>
        <section className="workspace-panel workspace-stack" aria-labelledby="interview-feedback">
          <h2 id="interview-feedback">Interviewer feedback</h2>
          {row.status !== 'COMPLETED' ? (
            <p>Feedback is available for completed interviews.</p>
          ) : (
            <Read
              key={fc ?? ''}
              load={feedback}
              onError={onError}
              loading="Loading interviewer feedback…"
            >
              {(data) => (
                <>
                  {assigned &&
                    !data.items.some((item) => item.authorId === account) &&
                    data.nextCursor === null &&
                    feedbackPages.length === 0 && (
                      <button
                        className="action secondary interview-fit"
                        type="button"
                        onClick={() => setReview('new')}
                      >
                        Add feedback
                      </button>
                    )}
                  {!data.items.length && <p>No feedback recorded.</p>}
                  <ul className="interview-feed">
                    {data.items.map((item) => (
                      <li key={item.id}>
                        <strong>{item.authorName}</strong>
                        <small>
                          <time dateTime={item.updatedAt}>
                            {localLabel(item.updatedAt, row.timeZone)}
                          </time>
                        </small>
                        <dl className="interview-rubric">
                          {feedbackCriteria.map((criterion) => (
                            <div key={criterion}>
                              <dt>{criteriaLabel[criterion]}</dt>
                              <dd>{observationsLabel[item.criteria[criterion]]}</dd>
                            </div>
                          ))}
                        </dl>
                        <p className="recruit-text">{item.observations}</p>
                        {assigned && item.authorId === account && (
                          <button
                            type="button"
                            className="action secondary"
                            onClick={() => setReview(item)}
                          >
                            Edit feedback
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                  <Pages next={data.nextCursor} stack={feedbackPages} change={feedbackPage} />
                </>
              )}
            </Read>
          )}
        </section>
      </div>
      {review && (
        <FeedbackForm
          current={review === 'new' ? null : review}
          busy={note.busy}
          error={note.error}
          cancel={() => setReview(null)}
          save={(input) =>
            void note.run(
              (signal) =>
                review === 'new'
                  ? api.addFeedback(row.id, account, input, signal)
                  : api.editFeedback(
                      row.id,
                      account,
                      review.id,
                      { ...input, version: review.version },
                      signal,
                    ),
              () => refresh('Feedback saved.'),
            )
          }
        />
      )}
    </>
  );
}

function FeedbackForm({
  current,
  busy,
  error,
  save,
  cancel,
}: {
  current: InterviewFeedback | null;
  busy: boolean;
  error: string;
  save: (value: FeedbackInput) => void;
  cancel: () => void;
}) {
  const [criteria, setCriteria] = useState<FeedbackInput['criteria']>(
    current?.criteria ?? {
      ROLE_SKILLS: 'NOT_ASSESSED',
      WORK_SAMPLE: 'NOT_ASSESSED',
      JOB_RELATED_REASONING: 'NOT_ASSESSED',
    },
  );
  const [observations, setObservations] = useState(current?.observations ?? '');
  const [issue, setIssue] = useState('');
  return (
    <Confirm
      title={current ? 'Edit interviewer feedback' : 'Add interviewer feedback'}
      description="Use job-related observations. Leave personal information and hiring decisions out of this record."
      action="Save feedback"
      busy={busy}
      error={issue || error}
      onClose={cancel}
      onConfirm={() => {
        const parsed = interviewFeedbackInput.safeParse({ criteria, observations });
        if (!parsed.success) {
          setIssue('Enter written observations of up to 3,000 characters.');
          return;
        }
        setIssue('');
        save(parsed.data);
      }}
    >
      <fieldset className="workspace-stack interview-feedback-form" disabled={busy}>
        {feedbackCriteria.map((criterion) => (
          <label key={criterion} className="form-field">
            {criteriaLabel[criterion]}
            <select
              value={criteria[criterion]}
              onChange={(event) => {
                const value = feedbackObservations.find((item) => item === event.target.value);
                if (value) setCriteria({ ...criteria, [criterion]: value });
              }}
            >
              {feedbackObservations.map((value) => (
                <option key={value} value={value}>
                  {observationsLabel[value]}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label className="form-field">
          Written observations
          <textarea
            value={observations}
            rows={3}
            maxLength={3000}
            required
            aria-invalid={!!issue}
            onChange={(event) => {
              setObservations(event.target.value);
              setIssue('');
            }}
          />
        </label>
      </fieldset>
    </Confirm>
  );
}
