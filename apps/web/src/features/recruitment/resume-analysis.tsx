import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FileSearch, RefreshCw } from 'lucide-react';
import {
  organizationIdSchema,
  resumeAnalysisSections,
  resumeAnalysisView,
  type ResumeAnalysisError,
  type ResumeAnalysisView,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';
import { Feedback, Pending } from '../../components/auth-controls';
import { AuthError, createSessionRequest } from '../auth/client';
import { Confirm, DateValue } from '../workspace/controls';
import { useWrite, type HandleError } from '../workspace/state';

const request = createSessionRequest(appConfig.apiBaseUrl);
const labels = {
  headline: 'Professional headline',
  skills: 'Technical skills',
  experience: 'Work experience',
  education: 'Education',
  certifications: 'Certifications',
  projects: 'Projects',
  summary: 'Professional summary',
};
const failures: Record<ResumeAnalysisError, string> = {
  PDF_INVALID: 'The PDF could not be read. Review the original file.',
  PDF_ENCRYPTED: 'The PDF is password-protected. Analysis cannot read it.',
  PDF_NO_TEXT: 'The PDF has no readable text. Review the original file. OCR is unavailable.',
  PDF_LIMIT: 'The PDF exceeded an extraction limit. Review the original file.',
  PDF_TIMEOUT: 'PDF extraction timed out.',
  STORAGE_UNAVAILABLE: 'The PDF could not be read from private storage.',
  PROVIDER_UNAVAILABLE: 'The analysis provider is temporarily unavailable.',
  PROVIDER_INVALID: 'The analysis provider returned an invalid result. No claims were saved.',
  PROVIDER_LIMIT: 'The daily provider allowance has been used. Try again after the UTC reset.',
  SYNTHETIC_REQUIRED: 'This PDF is outside the set of approved synthetic Gemini fixtures.',
  LEASE_EXHAUSTED: 'The worker stopped during processing and the automatic attempts ran out.',
};

type View =
  | { kind: 'loading' | 'disabled' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: ResumeAnalysisView };
const progressing = (data: ResumeAnalysisView) =>
  ['QUEUED', 'PROCESSING'].includes(data.job?.status ?? '');
export function ResumeAnalysis({
  root,
  application,
  resume,
  session,
  account,
  onError,
  onWriteError,
}: {
  root: string;
  application: string;
  resume: string;
  session: string;
  account: string;
  onError: HandleError;
  onWriteError: HandleError;
}) {
  const path =
    root + '/applications/' + organizationIdSchema.parse(application) + '/resume-analysis';
  const schema = useMemo(
    () =>
      resumeAnalysisView.refine(
        (value) => value.applicationId === application && value.resumeId === resume,
      ),
    [application, resume],
  );
  const [view, show] = useState<View>({ kind: 'loading' });
  const [revision, refresh] = useState(0);
  const [feedback, notice] = useState('');
  const [reviewing, setReviewing] = useState(false);
  const reader = useRef(onError);
  useLayoutEffect(() => {
    reader.current = onError;
  }, [onError]);

  const load = useCallback(
    (signal: AbortSignal) => request(path, schema, { expectedSession: session, signal }),
    [path, schema, session],
  );
  useLayoutEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function read() {
      try {
        const data = await load(controller.signal);
        if (controller.signal.aborted) return;
        show({ kind: 'ready', data });
        if (progressing(data)) timer = setTimeout(() => void read(), 2500);
      } catch (failure) {
        if (controller.signal.aborted) return;
        if (failure instanceof AuthError && failure.code === 'ANALYSIS_DISABLED')
          show({ kind: 'disabled' });
        else show({ kind: 'error', message: reader.current(failure) });
      }
    }
    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, revision]);

  function reload() {
    show({ kind: 'loading' });
    refresh((current) => current + 1);
  }
  const mutation = useWrite((failure) => {
    setReviewing(false);
    if (
      failure instanceof AuthError &&
      ['ANALYSIS_CHANGED', 'TENANT_COMMIT_UNKNOWN'].includes(failure.code ?? '')
    ) {
      notice(
        failure.code === 'ANALYSIS_CHANGED'
          ? 'The saved analysis changed. Check the current version before continuing.'
          : 'The request may have been saved. Check the current status before submitting again.',
      );
      reload();
      return '';
    }
    return onWriteError(failure);
  });
  function action(kind: 'start' | 'retry' | 'review') {
    if (view.kind !== 'ready' || mutation.busy) return;
    const job = view.data.job;
    if (kind !== 'start' && !job) return;
    notice('');
    void mutation.run(
      (signal) =>
        request(kind === 'start' ? path : path + '/' + kind, schema, {
          expectedSession: session,
          method: 'POST',
          signal,
          body: { resumeId: resume, ...(kind === 'start' ? {} : { revision: job!.revision }) },
        }),
      () => {
        setReviewing(false);
        reload();
      },
    );
  }
  const job = view.kind === 'ready' ? view.data.job : null;
  return (
    <section
      className="workspace-panel workspace-stack resume-analysis"
      aria-labelledby="resume-analysis-heading"
    >
      <div className="workspace-heading">
        <h2 id="resume-analysis-heading">
          <FileSearch size={19} aria-hidden="true" /> AI Resume Analysis
        </h2>
        {view.kind !== 'disabled' && (
          <button
            className="action secondary"
            type="button"
            disabled={mutation.busy}
            onClick={() => {
              notice('');
              reload();
            }}
          >
            <RefreshCw size={16} aria-hidden="true" /> Refresh analysis
          </button>
        )}
      </div>
      <Feedback>{mutation.error || feedback}</Feedback>
      {view.kind === 'disabled' && <p>Resume analysis is unavailable in this environment.</p>}
      {view.kind === 'loading' && <Pending>Checking resume analysis…</Pending>}
      {view.kind === 'error' && <Feedback>{view.message}</Feedback>}
      {view.kind === 'ready' && !job && (
        <div className="workspace-stack">
          <p>
            Extract resume excerpts for recruiter review. The original application stays unchanged.
          </p>
          <button
            type="button"
            className="action primary"
            disabled={mutation.busy}
            onClick={() => action('start')}
          >
            Start analysis
          </button>
        </div>
      )}
      {job?.status === 'QUEUED' && (
        <p role="status">Queued. Analysis will start when a worker is available.</p>
      )}
      {job?.status === 'PROCESSING' && <Pending>Processing resume…</Pending>}
      {job?.status === 'SUPERSEDED' && (
        <p role="status">
          This analysis was superseded. Refresh the application to check its current resume.
        </p>
      )}
      {job?.status === 'FAILED' && (
        <div className="workspace-stack">
          <Feedback>
            {job.error ? failures[job.error] : 'Resume analysis could not be completed.'}
          </Feedback>
          {job.canRetry && (
            <button
              type="button"
              className="action secondary"
              disabled={mutation.busy}
              onClick={() => action('retry')}
            >
              Retry analysis
            </button>
          )}
        </div>
      )}
      {job?.status === 'SUCCEEDED' && job.result && (
        <>
          <div className="resume-analysis-summary">
            <div>
              <strong>{job.reviewed ? 'Reviewed' : 'Ready for review'}</strong>
              <p>These excerpts are applicant-provided. Compare them with the original PDF.</p>
              {job.reviewed && (
                <p>
                  Reviewed by {job.reviewed.by === account ? 'you' : 'a workspace member'} ·{' '}
                  <DateValue value={job.reviewed.at} time />
                </p>
              )}
            </div>
            {!job.reviewed && (
              <button
                type="button"
                className="action secondary"
                disabled={mutation.busy}
                onClick={() => setReviewing(true)}
              >
                Mark reviewed
              </button>
            )}
          </div>
          <div className="resume-analysis-grid">
            {resumeAnalysisSections.map((section) => {
              const value = job.result![section];
              const evidence = value ? (Array.isArray(value) ? value : [value]) : [];
              return (
                <section
                  key={section}
                  aria-labelledby={'resume-analysis-' + section}
                  className="resume-evidence"
                  data-section={section}
                >
                  <h3 id={'resume-analysis-' + section}>{labels[section]}</h3>
                  {evidence.length ? (
                    <ul>
                      {evidence.map((item, index) => (
                        <li key={index}>
                          <span>{item.text}</span>
                          <small>PDF page {item.page}</small>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>Unknown</p>
                  )}
                </section>
              );
            })}
          </div>
        </>
      )}
      {reviewing && (
        <Confirm
          title="Mark analysis reviewed?"
          action="Mark reviewed"
          busy={mutation.busy}
          description="Record that you reviewed these excerpts against the PDF. This does not change the application stage."
          error={mutation.error}
          onClose={() => setReviewing(false)}
          onConfirm={() => action('review')}
        />
      )}
    </section>
  );
}
