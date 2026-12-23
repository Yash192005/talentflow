import { useCallback, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Interview } from '@talentflow/shared';
import { Read, Pages } from '../jobs/read';
import { Heading } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import type { HandleError } from '../workspace/state';
import type { InterviewApi } from './client';
import { statusLabel, typeLabel } from './labels';
import {
  browserZone,
  dayLabel,
  localLabel,
  monday,
  plusDays,
  startOfDate,
  wallMinute,
  zones,
} from './time';

export function InterviewStatus({ row }: { row: Interview }) {
  return (
    <span className="interview-status" data-status={row.status}>
      {statusLabel[row.status]}
    </span>
  );
}
export function InterviewRow({
  row,
  api,
  zone,
}: {
  row: Interview;
  api: InterviewApi;
  zone: string;
}) {
  return (
    <li className="interview-agenda-row">
      <time dateTime={row.startAt}>{localLabel(row.startAt, zone)}</time>
      <div>
        <WorkspaceLink href={api.path + '/' + row.id}>{row.candidateName}</WorkspaceLink>
        <small>
          {row.jobTitle} · Round {row.round} · {typeLabel[row.type]}
        </small>
      </div>
      <InterviewStatus row={row} />
    </li>
  );
}

export function InterviewCalendarPage({
  api,
  onError,
}: {
  api: InterviewApi;
  onError: HandleError;
}) {
  const [zone, setZone] = useState(browserZone);
  const [week, setWeek] = useState(() => monday(wallMinute(Date.now(), zone).slice(0, 10)));
  const [pages, setPage] = useState<string[]>([]);
  const [upcoming, setUpcoming] = useState<string[]>([]);
  const [now] = useState(() => new Date());
  const days = Array.from({ length: 7 }, (_, index) => plusDays(week, index));
  const from = startOfDate(week, zone),
    to = startOfDate(plusDays(week, 7), zone);
  const cursor = pages.at(-1),
    upcomingCursor = upcoming.at(-1);
  const load = useCallback(
    (signal: AbortSignal) =>
      api.calendar(
        {
          from,
          to,
          limit: '24',
          ...(cursor ? { cursor } : {}),
        },
        signal,
      ),
    [api, cursor, from, to],
  );
  const next = useCallback(
    (signal: AbortSignal) =>
      api.calendar(
        {
          from: now.toISOString(),
          to: new Date(now.valueOf() + 30 * 86_400_000).toISOString(),
          status: 'SCHEDULED',
          limit: '8',
          ...(upcomingCursor ? { cursor: upcomingCursor } : {}),
        },
        signal,
      ),
    [api, now, upcomingCursor],
  );
  function move(date: string) {
    setWeek(date);
    setPage([]);
  }
  return (
    <>
      <Heading title="Interviews" description="Schedule rounds and review interviewer feedback.">
        <WorkspaceLink className="action primary" href={api.path + '/new'}>
          <CalendarDays size={17} aria-hidden="true" /> Schedule interview
        </WorkspaceLink>
      </Heading>
      <section
        className="workspace-panel workspace-stack interview-calendar"
        aria-labelledby="weekly-calendar"
      >
        <div className="interview-toolbar">
          <div>
            <h2 id="weekly-calendar">Weekly calendar</h2>
            <p>
              {dayLabel(week)} – {dayLabel(days[6]!)}
            </p>
          </div>
          <div className="workspace-actions">
            <button
              className="action secondary"
              type="button"
              aria-label="Previous week"
              onClick={() => move(plusDays(week, -7))}
            >
              <ChevronLeft size={18} aria-hidden="true" />
            </button>
            <button
              className="action secondary"
              type="button"
              onClick={() => move(monday(wallMinute(Date.now(), zone).slice(0, 10)))}
            >
              This week
            </button>
            <button
              className="action secondary"
              type="button"
              aria-label="Next week"
              onClick={() => move(plusDays(week, 7))}
            >
              <ChevronRight size={18} aria-hidden="true" />
            </button>
          </div>
          <label className="form-field interview-view-zone">
            Display time zone
            <select
              value={zone}
              onChange={(event) => {
                setZone(event.target.value);
                setPage([]);
              }}
            >
              {[...new Set([zone, ...zones])].sort().map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </div>
        <Read
          key={[from, to, cursor].join(':')}
          load={load}
          onError={onError}
          loading="Loading the interview week…"
        >
          {(data) => (
            <>
              <div className="interview-week">
                {days.map((date) => {
                  const rows = data.items.filter((row) => {
                    const start = wallMinute(row.startAt, zone).slice(0, 10);
                    return (start < week ? week : start) === date;
                  });
                  return (
                    <section key={date} className="interview-day" data-filled={rows.length > 0}>
                      <h3>{dayLabel(date)}</h3>
                      {rows.length ? (
                        <ul>
                          {rows.map((row) => (
                            <li key={row.id}>
                              <time dateTime={row.startAt}>
                                {localLabel(row.startAt, zone, false)}
                              </time>
                              <WorkspaceLink href={api.path + '/' + row.id}>
                                {row.candidateName}
                              </WorkspaceLink>
                              <small>
                                Round {row.round} · {typeLabel[row.type]}
                              </small>
                              <InterviewStatus row={row} />
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>No interviews</p>
                      )}
                    </section>
                  );
                })}
              </div>
              {!data.items.length && (
                <p className="interview-agenda-empty">No interviews this week.</p>
              )}
              <Pages next={data.nextCursor} stack={pages} change={setPage} />
            </>
          )}
        </Read>
      </section>
      <section className="workspace-panel workspace-stack" aria-labelledby="upcoming-interviews">
        <h2 id="upcoming-interviews">Upcoming interviews</h2>
        <Read
          key={upcomingCursor ?? ''}
          load={next}
          onError={onError}
          loading="Loading upcoming interviews…"
        >
          {(data) => (
            <>
              {data.items.length ? (
                <ul className="interview-agenda">
                  {data.items.map((row) => (
                    <InterviewRow key={row.id} row={row} api={api} zone={zone} />
                  ))}
                </ul>
              ) : (
                <p>No scheduled interviews in the next 30 days.</p>
              )}
              <Pages next={data.nextCursor} stack={upcoming} change={setUpcoming} />
            </>
          )}
        </Read>
      </section>
    </>
  );
}
