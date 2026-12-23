import { useCallback, useState } from 'react';
import {
  interviewCreate,
  interviewReschedule,
  interviewTypes,
  terminalRecruitmentStages,
  type Interview,
  type InterviewCreate,
  type InterviewReschedule,
} from '@talentflow/shared';
import { AuthError } from '../auth/client';
import { Feedback, Pending } from '../../components/auth-controls';
import { Read, Pages } from '../jobs/read';
import type { RecruitmentApi } from '../recruitment/client';
import { usePages, useWrite, type HandleError } from '../workspace/state';
import { ErrorPanel, Heading } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import type { InterviewApi } from './client';
import { browserZone, offsetLabel, possibleInstants, wallMinute, zones } from './time';
import { typeLabel } from './labels';
type Option = { id: string; label: string; available: boolean };
const paging = (cursor: string | null) => ({ limit: '12', ...(cursor ? { cursor } : {}) });

export function SchedulePage({
  api,
  recruitment,
  application,
  onError,
  onWriteError,
  onSaved,
}: {
  api: InterviewApi;
  recruitment: RecruitmentApi;
  application?: string;
  onError: HandleError;
  onWriteError: HandleError;
  onSaved: (interview: Interview) => void;
}) {
  const [selection, select] = useState<Option | null>(null);
  const bound = useCallback(
    async (signal: AbortSignal) => {
      const row = await recruitment.application(application!, signal);
      const [candidate, job] = await Promise.all([
        recruitment.candidate(row.candidateId, signal),
        recruitment.job(row.jobId, signal),
      ]);
      return {
        id: row.id,
        label: candidate.fullName + ' · ' + job.title,
        available: job.status !== 'CLOSED' && !terminalRecruitmentStages.includes(row.status),
      };
    },
    [application, recruitment],
  );

  const form = (value: Option) =>
    value.available ? (
      <ScheduleForm
        key={value.id}
        api={api}
        application={value.id}
        onError={onError}
        onWriteError={onWriteError}
        onSaved={onSaved}
      />
    ) : (
      <Feedback>A closed job or final application cannot be scheduled.</Feedback>
    );

  return (
    <>
      <WorkspaceLink className="jobs-back" href={api.path}>
        ← Interviews
      </WorkspaceLink>
      <Heading title="Schedule interview" />
      {application ? (
        <Read load={bound} onError={onError} loading="Checking application eligibility…">
          {(value) => (
            <>
              <p className="interview-context">{value.label}</p>
              {form(value)}
            </>
          )}
        </Read>
      ) : (
        <>
          <ApplicationPicker
            recruitment={recruitment}
            onError={onError}
            onChoose={select}
            selected={selection}
          />
          {selection && form(selection)}
        </>
      )}
    </>
  );
}

function ApplicationPicker({
  recruitment,
  onError,
  onChoose,
  selected,
}: {
  recruitment: RecruitmentApi;
  onError: HandleError;
  onChoose: (option: Option | null) => void;
  selected: Option | null;
}) {
  const [stack, setStack] = useState<string[]>([]);
  const cursor = stack.at(-1) ?? null;
  const read = useCallback(
    async (signal: AbortSignal) => {
      const page = await recruitment.applications(paging(cursor), signal);
      const apps = page.items.filter((item) => !terminalRecruitmentStages.includes(item.status));
      const jobs = await Promise.all(
        [...new Set(apps.map((item) => item.jobId))].map(
          async (id) => [id, await recruitment.job(id, signal)] as const,
        ),
      );
      const byId = new Map(jobs);
      const items = await Promise.all(
        apps
          .filter((row) => byId.get(row.jobId)?.status !== 'CLOSED')
          .map(async (row) => ({
            id: row.id,
            label:
              (await recruitment.candidate(row.candidateId, signal)).fullName +
              ' · ' +
              byId.get(row.jobId)!.title,
            available: true,
          })),
      );
      return { items, nextCursor: page.nextCursor };
    },
    [cursor, recruitment],
  );
  return (
    <section className="workspace-panel">
      <Read key={cursor ?? ''} load={read} onError={onError} loading="Loading applications…">
        {(page) => (
          <>
            <label className="form-field">
              Application
              <select
                value={selected?.id ?? ''}
                onChange={(event) =>
                  onChoose(page.items.find((row) => row.id === event.target.value) ?? null)
                }
              >
                <option value="">Choose an eligible application</option>
                {selected && !page.items.some((row) => row.id === selected.id) && (
                  <option value={selected.id}>{selected.label}</option>
                )}
                {page.items.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.label}
                  </option>
                ))}
              </select>
            </label>
            {!page.items.length && <p>No eligible applications on this page.</p>}
            <Pages next={page.nextCursor} stack={stack} change={setStack} />
          </>
        )}
      </Read>
    </section>
  );
}

function TimeZoneSelect({ zone, change }: { zone: string; change: (zone: string) => void }) {
  return (
    <label className="form-field">
      Time zone
      <select value={zone} onChange={(event) => change(event.target.value)}>
        {[...new Set([zone, ...zones])].sort().map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
    </label>
  );
}

function resolveTime(value: string, zone: string, selected: string) {
  const candidates = possibleInstants(value, zone);
  return candidates.length === 1
    ? candidates[0]
    : candidates.find((instant) => instant === selected);
}

function ScheduleTime({
  title,
  value,
  change,
  option,
  choose,
  zone,
}: {
  title: string;
  value: string;
  change: (value: string) => void;
  option: string;
  choose: (value: string) => void;
  zone: string;
}) {
  const matches = possibleInstants(value, zone);
  return (
    <div className="workspace-stack interview-clock">
      <label className="form-field">
        {title}
        <input
          type="datetime-local"
          required
          value={value}
          onChange={(event) => change(event.currentTarget.value)}
        />
      </label>
      {matches.length > 1 && (
        <label className="form-field">
          {title} offset
          <select value={option} required onChange={(event) => choose(event.target.value)}>
            <option value="">Choose an offset for the repeated time</option>
            {matches.map((instant) => (
              <option key={instant} value={instant}>
                {offsetLabel(instant, zone)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function EligibleInterviewers({
  api,
  selected,
  toggle,
  onError,
  prior,
}: {
  api: InterviewApi;
  selected: string[];
  toggle: (id: string) => void;
  onError: HandleError;
  prior: Interview['interviewers'];
}) {
  const read = useCallback(
    (cursor: string | null, signal: AbortSignal) => api.interviewers(paging(cursor), signal),
    [api],
  );
  const state = usePages(read, onError);
  return (
    <fieldset className="interview-people">
      <legend>Interviewers</legend>
      <p>Choose up to eight active workspace recruiters, admins or owners.</p>
      {state.pending && <Pending>Loading interviewers…</Pending>}
      {state.error && <ErrorPanel message={state.error} retry={state.reload} />}
      {state.page?.items.length === 0 && !state.page.nextCursor && (
        <p>No eligible interviewers were found.</p>
      )}
      <div className="interview-checkboxes">
        {prior
          .filter(
            (row) =>
              selected.includes(row.id) && !state.page?.items.some((item) => item.id === row.id),
          )
          .map((row) => (
            <button
              key={row.id}
              type="button"
              className="action secondary"
              onClick={() => toggle(row.id)}
            >
              Remove {row.name}
            </button>
          ))}
        {state.page?.items.map((row) => (
          <label key={row.id}>
            <input
              type="checkbox"
              checked={selected.includes(row.id)}
              onChange={() => toggle(row.id)}
            />
            {row.name}
          </label>
        ))}
      </div>
      {state.page?.nextCursor && (
        <button
          type="button"
          className="action secondary"
          disabled={state.pending}
          onClick={state.more}
        >
          More interviewers
        </button>
      )}
    </fieldset>
  );
}

export function ScheduleForm({
  api,
  application,
  existing,
  onError,
  onWriteError,
  onSaved,
  reload,
}: {
  api: InterviewApi;
  application: string;
  existing?: Interview;
  onError: HandleError;
  onWriteError: HandleError;
  onSaved: (interview: Interview) => void;
  reload?: () => void;
}) {
  const [zone, setZone] = useState(() => existing?.timeZone ?? browserZone());
  const [start, setStart] = useState(() =>
    existing ? wallMinute(existing.startAt, existing.timeZone) : '',
  );
  const [end, setEnd] = useState(() =>
    existing ? wallMinute(existing.endAt, existing.timeZone) : '',
  );
  const [startOffset, setStartOffset] = useState(existing?.startAt ?? '');
  const [endOffset, setEndOffset] = useState(existing?.endAt ?? '');
  const [type, setType] = useState<InterviewCreate['type']>(existing?.type ?? 'VIDEO');
  const [selected, choose] = useState<string[]>(existing?.interviewerIds ?? []);
  const [issue, setIssue] = useState('');
  const [blocked, block] = useState(false);
  const write = useWrite((error) => {
    if (
      error instanceof AuthError &&
      ['TENANT_COMMIT_UNKNOWN', 'INTERVIEW_VERSION_CHANGED', 'INTERVIEW_FINAL'].includes(
        error.code ?? '',
      )
    ) {
      block(true);
      return error.code === 'TENANT_COMMIT_UNKNOWN'
        ? 'The interview may have been saved. Check the workspace before submitting again.'
        : 'The interview changed. Reload the saved record before editing.';
    }
    return onWriteError(error);
  });
  return (
    <form
      className="workspace-panel workspace-stack interview-form"
      onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const startAt = resolveTime(start, zone, startOffset),
          endAt = resolveTime(end, zone, endOffset);
        if (!startAt || !endAt) {
          setIssue(
            'Choose valid start and end times in this time zone. For repeated times, choose the intended offset.',
          );
          return;
        }
        const data = {
          startAt,
          endAt,
          timeZone: zone,
          type,
          interviewerIds: selected,
          location: type === 'VIDEO' ? null : String(form.get('location') ?? '').trim() || null,
          meetingLink:
            type === 'VIDEO' ? String(form.get('meetingLink') ?? '').trim() || null : null,
        };
        const result = existing
          ? interviewReschedule.safeParse({ ...data, version: existing.version })
          : interviewCreate.safeParse({
              ...data,
              applicationId: application,
              round: Number(form.get('round')),
            });
        if (!result.success) {
          setIssue(
            !selected.length
              ? 'Choose at least one interviewer.'
              : 'Enter a valid interview type and location or HTTPS link, with a duration of 5 minutes to 8 hours.',
          );
          return;
        }
        setIssue('');
        void write.run(
          (signal) =>
            existing
              ? api.reschedule(existing.id, result.data as InterviewReschedule, signal)
              : api.create(result.data as InterviewCreate, signal),
          onSaved,
        );
      }}
    >
      <Feedback>{issue || write.error}</Feedback>
      {blocked && reload && (
        <button className="action secondary" type="button" onClick={reload}>
          Reload saved interview
        </button>
      )}
      <fieldset className="interview-form-fields" disabled={write.busy || blocked}>
        {!existing && (
          <label className="form-field">
            Round number
            <input name="round" type="number" min="1" max="20" defaultValue="1" required />
          </label>
        )}
        <label className="form-field">
          Interview type
          <select
            value={type}
            onChange={(event) => {
              const pick = interviewTypes.find((item) => item === event.target.value);
              if (pick) setType(pick);
            }}
          >
            {interviewTypes.map((item) => (
              <option key={item} value={item}>
                {typeLabel[item]}
              </option>
            ))}
          </select>
        </label>
        <TimeZoneSelect
          zone={zone}
          change={(value) => {
            setZone(value);
            setStartOffset('');
            setEndOffset('');
          }}
        />
        <ScheduleTime
          title="Start time"
          value={start}
          change={(value) => {
            setStart(value);
            setStartOffset('');
          }}
          option={startOffset}
          choose={setStartOffset}
          zone={zone}
        />
        <ScheduleTime
          title="End time"
          value={end}
          change={(value) => {
            setEnd(value);
            setEndOffset('');
          }}
          option={endOffset}
          choose={setEndOffset}
          zone={zone}
        />
        {type === 'VIDEO' ? (
          <label key="link" className="form-field">
            Meeting link
            <input
              type="url"
              maxLength={500}
              name="meetingLink"
              required
              defaultValue={existing?.meetingLink ?? ''}
            />
          </label>
        ) : (
          <label key="location" className="form-field">
            {type === 'PHONE' ? 'Call location (optional)' : 'Location'}
            <input
              name="location"
              maxLength={160}
              required={type === 'ONSITE'}
              defaultValue={existing?.location ?? ''}
            />
          </label>
        )}
      </fieldset>
      <fieldset className="interview-fieldset" disabled={write.busy || blocked}>
        <EligibleInterviewers
          api={api}
          selected={selected}
          onError={onError}
          prior={existing?.interviewers ?? []}
          toggle={(id) => {
            if (selected.includes(id)) choose(selected.filter((value) => value !== id));
            else if (selected.length < 8) choose([...selected, id]);
            else setIssue('Choose no more than eight interviewers.');
          }}
        />
      </fieldset>
      <button type="submit" className="action primary" disabled={write.busy || blocked}>
        {write.busy ? 'Saving interview…' : existing ? 'Save new schedule' : 'Schedule interview'}
      </button>
    </form>
  );
}
