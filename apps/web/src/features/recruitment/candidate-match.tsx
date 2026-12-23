import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ClipboardCheck, RefreshCw } from 'lucide-react';
import {
  candidateMatchView,
  matchGroups,
  organizationIdSchema,
  type CandidateMatchView,
  type MatchCoverage,
  type MatchGroup,
  type MatchRequirement,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';
import { Feedback, Pending } from '../../components/auth-controls';
import { AuthError, createSessionRequest } from '../auth/client';
import { Confirm, DateValue } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import { useWrite, type HandleError } from '../workspace/state';

const request = createSessionRequest(appConfig.apiBaseUrl);
const coverageLabel: Record<MatchGroup, string> = {
  requiredSkills: 'Required skills',
  preferredSkills: 'Preferred skills',
  experience: 'Relevant experience',
  qualifications: 'Qualifications',
};
const states = { EVIDENCED: 'Evidenced', NOT_EVIDENCED: 'Not evidenced', UNCERTAIN: 'Uncertain' };
const explanations: Record<MatchRequirement['reason'], string> = {
  SOURCE_MATCH: 'Supported by a resume excerpt.',
  NO_SOURCE: 'No supporting excerpt was found in the saved analysis.',
  AMBIGUOUS_SOURCE: 'A mention was qualified or ambiguous. Check the resume.',
  MANUAL_REQUIREMENT: 'Review the original job requirement and resume manually.',
  DOCUMENTED_MONTHS: 'Documented relevant months meet the stated minimum.',
  PARTIAL_DATES: 'The excerpts do not establish enough dated relevant work.',
  INSUFFICIENT_MONTHS: 'The documented relevant months fall below the stated minimum.',
};
type Load =
  | { state: 'pending' | 'disabled' }
  | { state: 'error'; error: string }
  | { state: 'done'; data: CandidateMatchView };
const total = (coverage: MatchCoverage[MatchGroup]) =>
  coverage.evidenced + coverage.notEvidenced + coverage.uncertain;

export function MatchCoverageIndicator({ coverage }: { coverage: MatchCoverage }) {
  return (
    <ul className="match-indicators">
      {matchGroups
        .filter((group) => total(coverage[group]) > 0)
        .map((group) => (
          <li key={group}>
            {coverageLabel[group]} ·{' '}
            <strong>
              {coverage[group].evidenced}/{total(coverage[group])} evidenced
            </strong>
          </li>
        ))}
      {!matchGroups.some((group) => total(coverage[group]) > 0) && (
        <li>No comparable requirements</li>
      )}
    </ul>
  );
}

export function CandidateMatch({
  root,
  application,
  jobId,
  resumeId,
  session,
  account,
  onError,
  onWriteError,
}: {
  root: string;
  application: string;
  jobId: string;
  resumeId: string;
  session: string;
  account: string;
  onError: HandleError;
  onWriteError: HandleError;
}) {
  const path = root + '/applications/' + organizationIdSchema.parse(application) + '/match';
  const schema = useMemo(
    () =>
      candidateMatchView.refine(
        (value) =>
          value.applicationId === application &&
          (!value.input || (value.input.jobId === jobId && value.input.resumeId === resumeId)),
      ),
    [application, jobId, resumeId],
  );
  const [data, display] = useState<Load>({ state: 'pending' });
  const [revision, next] = useState(0);
  const [notice, setNotice] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const readError = useRef(onError);
  useLayoutEffect(() => {
    readError.current = onError;
  }, [onError]);
  const load = useCallback(
    (signal: AbortSignal) => request(path, schema, { expectedSession: session, signal }),
    [path, schema, session],
  );
  useLayoutEffect(() => {
    const control = new AbortController();
    void load(control.signal)
      .then((value) => {
        if (!control.signal.aborted) display({ state: 'done', data: value });
      })
      .catch((error: unknown) => {
        if (control.signal.aborted) return;
        if (error instanceof AuthError && error.code === 'MATCH_DISABLED')
          display({ state: 'disabled' });
        else display({ state: 'error', error: readError.current(error) });
      });
    return () => control.abort();
  }, [load, revision]);

  function reload() {
    display({ state: 'pending' });
    next((value) => value + 1);
  }
  const write = useWrite((error) => {
    setReviewing(false);
    if (
      error instanceof AuthError &&
      ['MATCH_CHANGED', 'TENANT_COMMIT_UNKNOWN'].includes(error.code ?? '')
    ) {
      setNotice(
        error.code === 'MATCH_CHANGED'
          ? 'Matching inputs changed. Review the current status before continuing.'
          : 'The request may have been saved. Check the current result before trying again.',
      );
      reload();
      return '';
    }
    return onWriteError(error);
  });
  const current = data.state === 'done' ? data.data : null;
  function submit(review: boolean) {
    const input = current?.input,
      result = current?.result;
    if (!input || write.busy || (review ? !result || !!result.reviewed : !!result)) return;
    setNotice('');
    void write.run(
      (signal) =>
        request(path + (review ? '/review' : ''), schema, {
          expectedSession: session,
          method: 'POST',
          signal,
          body: {
            ...input,
            ...(review ? { matchId: result!.id, revision: result!.revision } : {}),
          },
        }),
      () => {
        setReviewing(false);
        reload();
      },
    );
  }

  return (
    <section
      className="workspace-panel workspace-stack candidate-match"
      aria-labelledby="candidate-match-heading"
    >
      <div className="workspace-heading">
        <h2 id="candidate-match-heading">
          <ClipboardCheck size={19} aria-hidden="true" /> Candidate Match Analysis
        </h2>
        {data.state !== 'disabled' && (
          <button
            className="action secondary"
            type="button"
            disabled={write.busy}
            onClick={() => {
              setNotice('');
              reload();
            }}
          >
            <RefreshCw size={16} aria-hidden="true" /> Refresh match
          </button>
        )}
      </div>
      <Feedback>{write.error || notice}</Feedback>
      {data.state === 'pending' && <Pending>Checking candidate match…</Pending>}
      {data.state === 'error' && <Feedback>{data.error}</Feedback>}
      {data.state === 'disabled' && <p>Candidate matching is unavailable in this environment.</p>}
      {current?.status === 'NEEDS_ANALYSIS' && (
        <p>
          Complete the resume analysis, then refresh to compare its evidence with the job
          requirements.
        </p>
      )}
      {current?.status === 'STALE' && (
        <Feedback>
          Job requirements or resume evidence changed. The previous match is out of date.
        </Feedback>
      )}
      {current?.status === 'STALE' && !current.input && (
        <p>Complete the current resume analysis before running another match.</p>
      )}
      {current?.input && !current.result && (
        <div className="workspace-stack">
          <p>Compare saved resume excerpts with the current job requirements.</p>
          <button
            className="action primary"
            type="button"
            disabled={write.busy}
            onClick={() => submit(false)}
          >
            {write.busy
              ? 'Matching…'
              : current.status === 'STALE'
                ? 'Run updated match'
                : 'Run match'}
          </button>
        </div>
      )}
      {current?.result && (
        <>
          <div className="match-summary">
            <div>
              <strong>
                {current.result.reviewed ? 'Coverage reviewed' : 'Ready for recruiter review'}
              </strong>
              <p>
                Coverage shows which job requirements have supporting resume evidence. A missing
                excerpt leaves the requirement unverified.
              </p>
              {current.result.reviewed && (
                <p>
                  Reviewed by{' '}
                  {current.result.reviewed.by === account ? 'you' : 'a workspace member'} ·{' '}
                  <DateValue value={current.result.reviewed.at} time />
                </p>
              )}
            </div>
            {!current.result.reviewed && (
              <button
                className="action secondary"
                type="button"
                disabled={write.busy}
                onClick={() => setReviewing(true)}
              >
                Mark match reviewed
              </button>
            )}
          </div>
          <WorkspaceLink href={root + '/jobs/' + jobId}>
            View original job requirements
          </WorkspaceLink>
          <div className="match-grid">
            {matchGroups.map((group) => {
              const counts = current.result!.coverage[group];
              const rows = current.result!.requirements.filter(
                (requirement) => requirement.group === group,
              );
              return (
                <section key={group} className="match-group" aria-labelledby={'match-' + group}>
                  <h3 id={'match-' + group}>{coverageLabel[group]}</h3>
                  {total(counts) ? (
                    <>
                      <p className="match-counts">
                        <strong>
                          {counts.evidenced}/{total(counts)} evidenced
                        </strong>
                        <span>{counts.notEvidenced} not evidenced</span>
                        <span>{counts.uncertain} uncertain</span>
                      </p>
                      <ul className="match-requirements">
                        {rows.map((row) => (
                          <li key={row.key}>
                            <div>
                              <strong>{row.label}</strong>
                              <span className="match-status" data-match-status={row.status}>
                                {states[row.status]}
                              </span>
                            </div>
                            <p>{explanations[row.reason]}</p>
                            {row.months !== undefined && row.minimumMonths !== undefined && (
                              <p>
                                {row.months} complete months documented · {row.minimumMonths}{' '}
                                required
                              </p>
                            )}
                            {!!row.evidence.length && (
                              <ul aria-label="Supporting resume evidence">
                                {row.evidence.map((item) => (
                                  <li key={item.page + ':' + item.text}>
                                    <span>{item.text}</span>
                                    <small>PDF page {item.page}</small>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p>No requirements in this category.</p>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
      {reviewing && (
        <Confirm
          title="Mark match reviewed?"
          description="Record that you reviewed this coverage against the job requirements and original resume."
          action="Confirm match review"
          busy={write.busy}
          error={write.error}
          onClose={() => setReviewing(false)}
          onConfirm={() => submit(true)}
        />
      )}
    </section>
  );
}
