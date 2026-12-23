import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { candidateInput } from '@talentflow/shared';
import { AuthError } from '../auth/client';
import { Feedback, Pending } from '../../components/auth-controls';
import { WorkspaceLink } from '../workspace/navigation';
import { Confirm, DateValue, Heading } from '../workspace/controls';
import { useWrite, type HandleError } from '../workspace/state';
import type { Navigate } from '../workspace/routes';
import { needsCreationReview, setCreationReview } from '../jobs/creation-review';
import { Pages, Read } from '../jobs/read';
import type { Candidate, RecruitmentApi } from './client';
import { Input } from './forms';
import { fieldIssues, focusError, formValue, safeWriteMessage, type Issues } from './values';
import { ApplicationList } from './applications';

export type WorkspaceRecruitment = {
  api: RecruitmentApi;
  onError: HandleError;
  onWriteError: HandleError;
  navigate: Navigate;
};
const fields = [
  ['fullName', 'Full name', 'text'],
  ['email', 'Email', 'email'],
  ['phone', 'Phone', 'tel'],
  ['location', 'Location', 'text'],
  ['headline', 'Professional headline', 'text'],
  ['linkedinUrl', 'LinkedIn URL', 'url'],
  ['portfolioUrl', 'Portfolio URL', 'url'],
] as const;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toUpperCase();
export function CandidateList({
  api,
  onError,
  pick,
}: {
  api: RecruitmentApi;
  onError: HandleError;
  pick?: (value: Candidate) => void;
}) {
  const [query, setQuery] = useState('');
  const [stack, page] = useState<string[]>([]);
  const load = useCallback(
    (signal: AbortSignal) =>
      api.candidates(
        {
          limit: '10',
          ...(query ? { q: query } : {}),
          ...(stack.length ? { cursor: stack.at(-1)! } : {}),
        },
        signal,
      ),
    [api, query, stack],
  );
  return (
    <>
      <form
        className="workspace-panel recruit-search"
        onSubmit={(event) => {
          event.preventDefault();
          setQuery(formValue(new FormData(event.currentTarget), 'q'));
          page([]);
        }}
      >
        <label className="form-field">
          Name or email starts with
          <input name="q" maxLength={100} placeholder="Search candidates" />
        </label>
        <button className="action secondary">Search</button>
      </form>
      <Read
        key={JSON.stringify([query, stack])}
        load={load}
        onError={onError}
        loading="Loading candidates…"
      >
        {(data) => (
          <>
            {data.items.length ? (
              <div className="workspace-table-frame">
                <table className="workspace-table recruit-table" aria-label="Candidates">
                  <thead>
                    <tr>
                      <th>Candidate</th>
                      <th>Email</th>
                      <th>Location</th>
                      <th>Updated</th>
                      {pick && <th>Selection</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((row) => (
                      <tr key={row.id}>
                        <th scope="row">
                          <div className="recruit-person">
                            <span className="recruit-avatar" aria-hidden="true">
                              {initials(row.fullName)}
                            </span>
                            <div>
                              <WorkspaceLink href={api.root + '/candidates/' + row.id}>
                                {row.fullName}
                              </WorkspaceLink>
                              {row.headline && <small>{row.headline}</small>}
                            </div>
                          </div>
                        </th>
                        <td data-label="Email">{row.email}</td>
                        <td data-label="Location">{row.location ?? '—'}</td>
                        <td data-label="Updated">
                          <DateValue value={row.updatedAt} />
                        </td>
                        {pick && (
                          <td>
                            <button
                              type="button"
                              className="action secondary"
                              onClick={() => pick(row)}
                              aria-label={'Select ' + row.fullName}
                            >
                              Select
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="workspace-panel">
                {query ? 'No candidates match that prefix.' : 'No candidates yet.'}
              </div>
            )}
            <Pages next={data.nextCursor} stack={stack} change={page} />
          </>
        )}
      </Read>
    </>
  );
}

export function CandidateProfile({
  candidate,
  api,
  onError,
}: {
  candidate: Candidate;
  api: RecruitmentApi;
  onError: HandleError;
}) {
  return (
    <>
      <Heading
        title={candidate.fullName}
        {...(candidate.headline ? { description: candidate.headline } : {})}
      >
        <WorkspaceLink
          href={api.root + '/candidates/' + candidate.id + '/edit'}
          className="action secondary"
        >
          Edit profile
        </WorkspaceLink>
      </Heading>
      <div className="workspace-panel recruit-profile">
        <span className="recruit-avatar" aria-hidden="true">
          {initials(candidate.fullName)}
        </span>
        <div>
          <h2>Contact and links</h2>
          <dl className="recruit-facts">
            <div>
              <dt>Email</dt>
              <dd>{candidate.email}</dd>
            </div>
            <div>
              <dt>Phone</dt>
              <dd>{candidate.phone ?? '—'}</dd>
            </div>
            <div>
              <dt>Location</dt>
              <dd>{candidate.location ?? '—'}</dd>
            </div>
            {candidate.linkedinUrl && (
              <div>
                <dt>LinkedIn</dt>
                <dd>
                  <a href={candidate.linkedinUrl} target="_blank" rel="noreferrer">
                    Open LinkedIn
                  </a>
                </dd>
              </div>
            )}
            {candidate.portfolioUrl && (
              <div>
                <dt>Portfolio</dt>
                <dd>
                  <a href={candidate.portfolioUrl} target="_blank" rel="noreferrer">
                    Open portfolio
                  </a>
                </dd>
              </div>
            )}
          </dl>
        </div>
      </div>
      <h2>Application history</h2>
      <ApplicationList api={api} onError={onError} candidate={candidate.id} />
    </>
  );
}
export function CandidateEditor({
  existing,
  account,
  organization,
  api,
  onError,
  onWriteError,
  navigate,
}: {
  existing?: Candidate | undefined;
  account: string;
  organization: string;
} & WorkspaceRecruitment) {
  const [issues, setIssues] = useState<Issues>({});
  const [record, setRecord] = useState(existing);
  const [blocked, block] = useState<'conflict' | 'unknown' | null>(() =>
    !existing && needsCreationReview(account, organization, 'candidate') ? 'unknown' : null,
  );
  const [resetVersion, resetForm] = useState(0);
  const [confirmReview, setConfirmReview] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (!existing) heading.current?.focus();
  }, [existing]);
  const inspect = useCallback(
    (signal: AbortSignal) => api.candidates({ limit: '5' }, signal),
    [api],
  );
  const id = existing?.id;
  const path = api.root + '/candidates' + (id ? '/' + id : '');
  const latest = useCallback((signal: AbortSignal) => api.candidate(id!, signal), [api, id]);
  const mutation = useWrite((error) => {
    const uncertain =
      error instanceof AuthError &&
      ['TENANT_COMMIT_UNKNOWN', 'AUTH_UNCONFIRMED'].includes(error.code ?? '');
    if (!id && !uncertain) setCreationReview(account, organization, false, 'candidate');
    if (error instanceof AuthError) {
      if (error.code === 'AUTH_UNCONFIRMED') return onWriteError(error);
      if (error.code === 'CANDIDATE_EXISTS') {
        setIssues({ email: safeWriteMessage(error) });
        requestAnimationFrame(() =>
          document.querySelector<HTMLInputElement>('.recruit-form [name=email]')?.focus(),
        );
        return '';
      }
      if (error.code === 'VERSION_CONFLICT') {
        block('conflict');
        return '';
      }
      if (uncertain) {
        block('unknown');
        return '';
      }
      if (error.status === 400)
        return 'The server rejected these details. Review the fields before saving.';
    }
    return onWriteError(error);
  });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      blocked ||
      mutation.busy ||
      (!id && needsCreationReview(account, organization, 'candidate'))
    )
      return;
    const form = event.currentTarget,
      data = new FormData(form);
    const parsed = candidateInput.safeParse(
      Object.fromEntries(
        fields.map(([key]) => [
          key,
          formValue(data, key) || (key === 'fullName' || key === 'email' ? '' : null),
        ]),
      ),
    );
    setIssues(parsed.success ? {} : fieldIssues(parsed.error));
    if (!parsed.success) {
      focusError(form);
      return;
    }
    const body = parsed.data;
    if (!id) setCreationReview(account, organization, true, 'candidate');
    void mutation.run(
      (signal) =>
        record
          ? api.update(record.id, { ...body, version: record.version }, signal)
          : api.create(body, signal),
      (value) => {
        if (!id) setCreationReview(account, organization, false, 'candidate');
        navigate(api.root + '/candidates/' + value.id, true);
      },
    );
  }
  return (
    <>
      <Heading
        title={id ? 'Edit candidate' : 'Add candidate'}
        headingRef={!id ? heading : undefined}
        description="Manage the contact information used by your workspace."
      />
      <Feedback>{mutation.error}</Feedback>
      {blocked && (
        <div className="workspace-panel workspace-stack">
          <Feedback>
            {blocked === 'conflict'
              ? 'This profile changed. Your unsaved fields are still shown.'
              : 'The save outcome is unknown. Review the workspace before submitting again.'}
          </Feedback>
          {id ? (
            <Read load={latest} onError={onError} loading="Checking the saved profile…">
              {(current) => (
                <>
                  <p>
                    Latest saved version {current.version} · <DateValue value={current.updatedAt} />
                  </p>
                  <button
                    type="button"
                    className="action secondary"
                    onClick={() => {
                      setRecord(current);
                      resetForm((version) => version + 1);
                      setIssues({});
                      block(null);
                    }}
                  >
                    Reload saved profile and discard my edits
                  </button>
                </>
              )}
            </Read>
          ) : (
            <>
              <Read load={inspect} onError={onError} loading="Checking recent candidates…">
                {(page) => (
                  <>
                    <h2>Recent candidates</h2>
                    {page.items.length ? (
                      <ul>
                        {page.items.map((row) => (
                          <li key={row.id}>
                            <WorkspaceLink
                              href={path + '/' + row.id}
                              className="workspace-inline-link"
                            >
                              {row.fullName}
                            </WorkspaceLink>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>No candidates appeared in this read.</p>
                    )}
                    <button
                      type="button"
                      className="action secondary"
                      onClick={() => setConfirmReview(true)}
                    >
                      Confirm review
                    </button>
                  </>
                )}
              </Read>
              <WorkspaceLink className="workspace-inline-link" href={path}>
                Review the candidate directory
              </WorkspaceLink>
              {confirmReview && (
                <Confirm
                  title="Allow a new candidate creation?"
                  description="Confirm you reviewed the directory. A matching name or an empty list cannot establish whether the previous attempt succeeded. Another attempt may overlap a delayed write."
                  action="Allow a new attempt"
                  busy={false}
                  error=""
                  onClose={() => setConfirmReview(false)}
                  onConfirm={() => {
                    setCreationReview(account, organization, false, 'candidate');
                    setConfirmReview(false);
                    block(null);
                    requestAnimationFrame(() =>
                      editor.current?.querySelector<HTMLInputElement>('[name=fullName]')?.focus(),
                    );
                  }}
                />
              )}
            </>
          )}
        </div>
      )}
      <form
        key={resetVersion}
        ref={editor}
        className="workspace-panel workspace-stack recruit-form"
        noValidate
        onSubmit={submit}
      >
        <fieldset className="recruit-grid" disabled={mutation.busy || !!blocked}>
          {fields.map(([key, label, type]) => (
            <Input
              key={key}
              name={key}
              label={label}
              type={type}
              initial={record?.[key]}
              required={key === 'fullName' || key === 'email'}
              error={issues[key]}
            />
          ))}
        </fieldset>
        <div className="workspace-actions">
          <button className="action primary" disabled={mutation.busy || !!blocked}>
            {mutation.busy ? <Pending>Saving…</Pending> : 'Save candidate'}
          </button>
          <WorkspaceLink className="action secondary" href={path}>
            Cancel
          </WorkspaceLink>
        </div>
      </form>
    </>
  );
}
