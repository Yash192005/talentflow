import { useEffect, useState } from 'react';
import { z } from 'zod';
import {
  applicationNoticeView,
  errorResponseSchema,
  publicApplicationAccepted,
  publicApplicationInput,
  publicIdSchema,
  type PublicApplication,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';
import { AuthError } from '../auth/client';
import { Feedback, Pending } from '../../components/auth-controls';
import { useWrite } from '../workspace/state';
import { Read } from '../jobs/read';
import { FileField, Input, Notes } from './forms';
import {
  encodeResume,
  fieldIssues,
  focusError,
  focusHeading,
  formValue,
  resumeIssue,
  type Issues,
} from './values';

type Notice = z.infer<typeof applicationNoticeView>;
const noticePath = '/application-notice';
async function anonymous<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  body?: PublicApplication,
) {
  const base = appConfig.apiBaseUrl;
  if (!/^\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+$/i.test(base))
    throw new AuthError('Applications are unavailable.');
  const url = new URL(base + '/public/careers' + path, window.location.origin);
  const unknown = () =>
    new AuthError(
      'We could not confirm receipt. The application may have been received. Avoid submitting again until the outcome is checked.',
      undefined,
      'TENANT_COMMIT_UNKNOWN',
    );
  let response: Response;
  try {
    response = await fetch(url.href, {
      credentials: 'omit',
      mode: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(body ? 25000 : 8000)]),
      ...(body
        ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }
        : {}),
    });
  } catch {
    throw body ? unknown() : new AuthError('Unable to load the notice.');
  }
  const json: unknown = await response.json().catch(() => null);
  const error = errorResponseSchema.safeParse(json);
  if (!response.ok) {
    if (
      body &&
      (!error.success ||
        [502, 504].includes(response.status) ||
        error.data.error.code === 'TENANT_COMMIT_UNKNOWN')
    )
      throw unknown();
    throw new AuthError(
      'The application could not be completed.',
      response.status,
      error.success ? error.data.error.code : undefined,
    );
  }
  const result = z
    .object({ success: z.literal(true), data: schema, meta: z.object({ requestId: z.uuid() }) })
    .safeParse(json);
  if (!result.success) throw body ? unknown() : new AuthError('Unable to read the notice.');
  return result.data.data;
}
const loadNotice = (signal: AbortSignal) => anonymous(noticePath, applicationNoticeView, signal);
function publicError(error: unknown) {
  if (error instanceof AuthError) {
    if (error.code === 'TENANT_COMMIT_UNKNOWN') return error.message;
    if (error.status === 404) return 'This posting is no longer accepting applications.';
    if (error.status === 403) return 'Applications are unavailable.';
    if (error.status === 429) return 'Too many requests. Wait before trying again.';
    if (error.status === 413) return 'Choose a smaller PDF.';
    if (error.status === 400) return 'Review your application details and PDF.';
  }
  return 'The service is temporarily unavailable. Try again later.';
}
export function ApplyEntry({ href }: { href: string }) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void loadNotice(controller.signal)
      .then(() => {
        if (!controller.signal.aborted) setEnabled(true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  return enabled ? (
    <div>
      <a className="action primary" href={href}>
        Apply for this job
      </a>
    </div>
  ) : null;
}
export function ApplyPage({
  org,
  job,
  jobTitle,
  company,
  back,
}: {
  org: string;
  job: string;
  jobTitle: string;
  company: string;
  back: string;
}) {
  return (
    <Read load={loadNotice} onError={publicError} loading="Loading the data-use notice…">
      {(notice) => (
        <ApplicationForm
          org={org}
          job={job}
          notice={notice}
          company={company}
          jobTitle={jobTitle}
          back={back}
        />
      )}
    </Read>
  );
}
function ApplicationForm({
  org,
  job,
  notice,
  company,
  jobTitle,
  back,
}: {
  org: string;
  job: string;
  notice: Notice;
  company: string;
  jobTitle: string;
  back: string;
}) {
  const [issues, setIssues] = useState<Issues>({});
  const [file, setFile] = useState<File | null>(null);
  const [outcome, setOutcome] = useState<'accepted' | 'unknown' | 'closed' | null>(null);
  const write = useWrite((error) => {
    if (resumeIssue(error)) {
      setIssues({
        resume:
          error instanceof AuthError && error.status === 413
            ? 'Choose a smaller PDF.'
            : 'Choose a valid PDF resume.',
      });
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>('input[type=file]')?.focus(),
      );
      return '';
    }
    if (error instanceof AuthError && error.code === 'TENANT_COMMIT_UNKNOWN') {
      setFile(null);
      setOutcome('unknown');
      focusHeading('application-outcome');
    }
    if (error instanceof AuthError && (error.status === 404 || error.status === 403)) {
      setFile(null);
      setOutcome('closed');
      focusHeading('application-outcome');
    }
    return publicError(error);
  });
  if (outcome)
    return (
      <section className="workspace-panel workspace-stack recruit-public-form">
        <h2 tabIndex={-1} id="application-outcome">
          {outcome === 'accepted'
            ? 'Application received'
            : outcome === 'closed'
              ? 'Applications unavailable'
              : 'Receipt could not be confirmed'}
        </h2>
        <p role="status">
          {outcome === 'accepted' ? 'Your submission for this posting was received.' : write.error}
        </p>
        <a className="action secondary" href={back}>
          Back to the posting
        </a>
      </section>
    );
  return (
    <section className="workspace-panel workspace-stack recruit-public-form">
      <div>
        <h2>Apply for {jobTitle}</h2>
        <p>{company}</p>
      </div>
      <Feedback>{write.error}</Feedback>
      <form
        className="workspace-stack recruit-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (write.busy) return;
          const form = event.currentTarget,
            data = new FormData(form);
          const phone = formValue(data, 'phone'),
            coverLetter = formValue(data, 'coverLetter');
          const input = publicApplicationInput.safeParse({
            fullName: formValue(data, 'fullName'),
            email: formValue(data, 'email'),
            ...(phone ? { phone } : {}),
            ...(coverLetter ? { coverLetter } : {}),
            acknowledgement: { accepted: data.has('notice'), version: notice.version },
          });
          setIssues(input.success ? {} : fieldIssues(input.error));
          if (!input.success) {
            focusError(form);
            return;
          }
          const dataFields = input.data;
          void write.run(
            async (signal) => {
              const resume = file ? await encodeResume(file) : undefined;
              if (signal.aborted) throw new Error();
              return anonymous(
                '/' +
                  publicIdSchema.parse(org) +
                  '/jobs/' +
                  publicIdSchema.parse(job) +
                  '/applications',
                publicApplicationAccepted,
                signal,
                { ...dataFields, ...(resume ? { resume } : {}) },
              );
            },
            () => {
              setFile(null);
              setOutcome('accepted');
              focusHeading('application-outcome');
            },
          );
        }}
      >
        <fieldset disabled={write.busy} className="workspace-stack">
          <div className="recruit-grid">
            <Input name="fullName" label="Full name" error={issues.fullName} required />
            <Input name="email" label="Email" type="email" error={issues.email} required />
          </div>
          <Input name="phone" label="Phone (optional)" type="tel" error={issues.phone} />
          <Notes error={issues.coverLetter} />
          <FileField error={issues.resume} onChange={setFile} />
          <div className="recruit-notice">
            <h3>Data-use notice</h3>
            <p id="recruit-notice-text">{notice.text}</p>
            <label>
              <input
                name="notice"
                type="checkbox"
                required
                aria-invalid={!!issues.acknowledgement}
                aria-describedby={
                  issues.acknowledgement
                    ? 'recruit-notice-text recruit-notice-error'
                    : 'recruit-notice-text'
                }
              />{' '}
              I acknowledge the data-use notice.
            </label>
            {issues.acknowledgement && (
              <span className="field-error" id="recruit-notice-error">
                {issues.acknowledgement}
              </span>
            )}
          </div>
        </fieldset>
        <div className="workspace-actions">
          <button className="action primary" disabled={write.busy}>
            {write.busy ? <Pending>Submitting…</Pending> : 'Submit application'}
          </button>
          <a className="action secondary" href={back}>
            Cancel
          </a>
        </div>
      </form>
    </section>
  );
}
