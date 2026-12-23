import { BriefcaseBusiness, CalendarDays, ClipboardList, Clock3, UserCheck } from 'lucide-react';
import {
  analyticsFunnel,
  recruitmentStages,
  type Analytics,
  type RecruitmentStage,
} from '@talentflow/shared';
import { WorkspaceLink } from '../workspace/navigation';
import { stageName } from '../recruitment/pipeline-policy';
import { typeLabel } from '../interviews/labels';
import { localLabel } from '../interviews/time';

const integer = new Intl.NumberFormat();
const decimal = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat(undefined, {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
});
const labelDate = (value: string) => shortDate.format(new Date(value + 'T00:00:00Z'));
const format = (value: number | null) =>
  value === null ? 'Unavailable' : decimal.format(value) + ' days';
const ratio = (numerator: number, denominator: number) =>
  denominator ? percent.format(numerator / denominator) : '—';

function Cards({ data }: { data: Analytics }) {
  const { kpis } = data;
  const cards = [
    {
      label: 'Active jobs',
      value: integer.format(kpis.activeJobs),
      caption: 'Published now',
      Icon: BriefcaseBusiness,
      color: 'navy',
    },
    {
      label: 'Applications',
      value: integer.format(kpis.applications),
      caption: 'Submitted in range',
      Icon: ClipboardList,
      color: 'blue',
    },
    {
      label: 'Interviews',
      value: integer.format(kpis.interviews),
      caption: 'Start in range, excluding cancellations',
      Icon: CalendarDays,
      color: 'blue',
    },
    {
      label: 'Hires',
      value: integer.format(kpis.hires),
      caption: 'First recorded hire in range',
      Icon: UserCheck,
      color: 'teal',
    },
    {
      label: 'Avg. time to hire',
      value: format(kpis.averageDaysToHire),
      caption: kpis.timedHires
        ? integer.format(kpis.timedHires) + ' with usable submission dates'
        : 'No hires with usable dates',
      Icon: Clock3,
      color: 'teal',
    },
  ];
  return (
    <section aria-label="Key recruitment metrics" className="analytics-kpis">
      {cards.map(({ label, value, caption, Icon, color }) => (
        <div className="workspace-panel analytics-kpi" key={label} data-tone={color}>
          <Icon size={19} aria-hidden="true" />
          <dl>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </dl>
          <p>{caption}</p>
        </div>
      ))}
    </section>
  );
}

function Trends({ data }: { data: Analytics }) {
  const width = data.trend.length > 31 ? 7 : 1;
  const buckets = data.trend.flatMap((entry, index) => {
    if (index % width !== 0) return [];
    const group = data.trend.slice(index, index + width);
    return [
      {
        date: entry.date,
        end: group.at(-1)!.date,
        applications: group.reduce((sum, day) => sum + day.applications, 0),
        hires: group.reduce((sum, day) => sum + day.hires, 0),
      },
    ];
  });
  const peak = Math.max(1, ...buckets.flatMap(({ applications, hires }) => [applications, hires]));
  const max = peak <= 4 ? peak : Math.ceil(peak / 4) * 4;
  const total = data.kpis.applications + data.kpis.hires;
  return (
    <section
      className="workspace-panel analytics-panel analytics-trends"
      aria-labelledby="analytics-trend-title"
    >
      <div className="analytics-panel-head">
        <h2 id="analytics-trend-title">Applications and hires</h2>
        <p>{width === 1 ? 'Daily' : 'Seven-day groups from the start of the range'}</p>
      </div>
      {total ? (
        <>
          <div className="analytics-legend">
            <span>Applications</span>
            <span>Hires</span>
          </div>
          <div
            className="analytics-chart"
            role="img"
            aria-label={
              data.kpis.applications +
              ' applications and ' +
              data.kpis.hires +
              (data.kpis.hires === 1 ? ' hire' : ' hires') +
              ' across the selected dates'
            }
          >
            <div aria-hidden="true" className="analytics-chart-scale">
              <span>{integer.format(max)}</span>
              <span>{decimal.format(max / 2)}</span>
              <span>0</span>
            </div>
            <div className="analytics-chart-data" aria-hidden="true">
              <div className="analytics-bars">
                {buckets.map((bucket) => (
                  <div
                    key={bucket.date}
                    title={
                      labelDate(bucket.date) +
                      ' · ' +
                      bucket.applications +
                      ' applications · ' +
                      bucket.hires +
                      ' hires'
                    }
                  >
                    <i style={{ height: (100 * bucket.applications) / max + '%' }} />
                    <i style={{ height: (100 * bucket.hires) / max + '%' }} />
                  </div>
                ))}
              </div>
              <div className="analytics-chart-dates">
                <span>{labelDate(buckets[0]!.date)}</span>
                {buckets.length > 3 && (
                  <span>{labelDate(buckets[Math.floor(buckets.length / 2)]!.date)}</span>
                )}
                {buckets.length > 1 && <span>{labelDate(buckets.at(-1)!.end)}</span>}
              </div>
            </div>
          </div>
          <details className="analytics-chart-table">
            <summary>View daily data</summary>
            <table aria-label="Daily applications and hires">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  <th scope="col">Applications</th>
                  <th scope="col">Hires</th>
                </tr>
              </thead>
              <tbody>
                {data.trend.map((row) => (
                  <tr key={row.date}>
                    <th scope="row">
                      <time dateTime={row.date}>{labelDate(row.date)}</time>
                    </th>
                    <td>{integer.format(row.applications)}</td>
                    <td>{integer.format(row.hires)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <p className="analytics-empty">No submissions or first recorded hires in this range.</p>
      )}
    </section>
  );
}

function Sources({ data }: { data: Analytics }) {
  const sources = [
    { label: 'Careers portal', value: data.source.PUBLIC },
    { label: 'Manual', value: data.source.MANUAL },
  ];
  const sum = sources.reduce((total, item) => total + item.value, 0);
  return (
    <section className="workspace-panel analytics-panel" aria-labelledby="analytics-source-title">
      <div className="analytics-panel-head">
        <h2 id="analytics-source-title">Application sources</h2>
        <p>Applications submitted in range</p>
      </div>
      {sum ? (
        <ul className="analytics-measurements">
          {sources.map(({ label, value }) => (
            <li key={label}>
              <div>
                <span>{label}</span>
                <strong>
                  {integer.format(value)} · {ratio(value, sum)}
                </strong>
              </div>
              <div className="analytics-track" aria-hidden="true">
                <span style={{ width: (100 * value) / sum + '%' }} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="analytics-empty">No application sources to show yet.</p>
      )}
    </section>
  );
}

function StageList({
  values,
  stages,
  total,
}: {
  values: Analytics['reachedStages'];
  stages: readonly RecruitmentStage[];
  total: number;
}) {
  return (
    <ul className="analytics-measurements">
      {stages.map((stage) => (
        <li key={stage}>
          <div>
            <span>{stageName[stage]}</span>
            <strong>{integer.format(values[stage])}</strong>
          </div>
          <div className="analytics-track" aria-hidden="true">
            <span style={{ width: (100 * values[stage]) / Math.max(1, total) + '%' }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Pipeline({ data }: { data: Analytics }) {
  const total = data.kpis.applications;
  return (
    <>
      <section className="workspace-panel analytics-panel" aria-labelledby="analytics-funnel-title">
        <div className="analytics-panel-head">
          <h2 id="analytics-funnel-title">Historical funnel</h2>
          <p>Recorded stage arrivals for applications submitted in range</p>
        </div>
        {total ? (
          <>
            <StageList values={data.reachedStages} stages={analyticsFunnel} total={total} />
            <p className="analytics-footnote">
              {data.reachedStages.REJECTED} reached Rejected · {data.reachedStages.WITHDRAWN}{' '}
              reached Withdrawn
            </p>
            {!!data.hiredWithoutHistoryInWindow && (
              <p className="analytics-footnote">
                {data.hiredWithoutHistoryInWindow} currently hired in this cohort without a recorded
                hire by the report end.
              </p>
            )}
          </>
        ) : (
          <p className="analytics-empty">No applications in this cohort.</p>
        )}
      </section>
      <section
        className="workspace-panel analytics-panel analytics-conversion"
        aria-labelledby="analytics-conversion-title"
      >
        <div className="analytics-panel-head">
          <h2 id="analytics-conversion-title">Stage conversion</h2>
          <p>Recorded arrivals in the next stage, among those who reached the prior stage</p>
        </div>
        <ul className="analytics-simple-list">
          {data.conversion.map((item) => (
            <li key={item.from}>
              <span>
                {stageName[item.from]} → {stageName[item.to]}
              </span>
              <strong>
                {item.rate === null ? '—' : percent.format(item.rate)}
                <small>
                  {item.eligible
                    ? item.advanced + ' of ' + item.eligible
                    : 'No prior-stage arrivals'}
                </small>
              </strong>
            </li>
          ))}
        </ul>
      </section>
      <section
        className="workspace-panel analytics-panel"
        aria-labelledby="analytics-current-title"
      >
        <div className="analytics-panel-head">
          <h2 id="analytics-current-title">Current stage distribution</h2>
          <p>Current status of applications submitted in range</p>
        </div>
        {total ? (
          <StageList values={data.currentStages} stages={recruitmentStages} total={total} />
        ) : (
          <p className="analytics-empty">No current stages for this cohort.</p>
        )}
      </section>
    </>
  );
}

function Upcoming({ data, root }: { data: Analytics; root: string }) {
  return (
    <section className="workspace-panel analytics-panel" aria-labelledby="analytics-upcoming-title">
      <div className="analytics-panel-head">
        <h2 id="analytics-upcoming-title">Upcoming interviews</h2>
        <p>Next seven calendar days including today · {data.timeZone}</p>
      </div>
      {data.upcoming.length ? (
        <ul className="analytics-simple-list">
          {data.upcoming.map((row) => (
            <li key={row.id}>
              <div>
                <WorkspaceLink href={root + '/interviews/' + row.id}>{row.title}</WorkspaceLink>
                <small>{typeLabel[row.type]}</small>
              </div>
              <time dateTime={row.startAt}>{localLabel(row.startAt, data.timeZone)}</time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="analytics-empty">No upcoming interviews for this job selection.</p>
      )}
    </section>
  );
}

function Performance({ data, root }: { data: Analytics; root: string }) {
  return (
    <section className="workspace-panel analytics-panel" aria-labelledby="analytics-jobs-title">
      <div className="analytics-panel-head">
        <h2 id="analytics-jobs-title">Job performance</h2>
        <p>
          {data.jobCount > data.jobs.length
            ? 'Showing ' +
              data.jobs.length +
              ' of ' +
              data.jobCount +
              ' jobs with activity · ordered by applications'
            : 'Applications, interviews and first recorded hires in the selected range'}
        </p>
      </div>
      {data.jobs.length ? (
        <table className="analytics-job-table" aria-label="Job performance">
          <thead>
            <tr>
              <th scope="col">Job</th>
              <th scope="col">Applications</th>
              <th scope="col">Interviews</th>
              <th scope="col">Hires</th>
              <th scope="col">Avg. time to hire</th>
            </tr>
          </thead>
          <tbody>
            {data.jobs.map((job) => (
              <tr key={job.id}>
                <th scope="row" data-label="Job">
                  <WorkspaceLink href={root + '/jobs/' + job.id}>{job.title}</WorkspaceLink>
                </th>
                <td data-label="Applications">{job.applications}</td>
                <td data-label="Interviews">{job.interviews}</td>
                <td data-label="Hires">{job.hires}</td>
                <td data-label="Avg. time to hire">{format(job.averageDaysToHire)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="analytics-empty">
          Job performance appears when there is activity in the selected range.
        </p>
      )}
    </section>
  );
}

export function Report({ data }: { data: Analytics }) {
  const root = '/organizations/' + data.organizationId;
  return (
    <>
      <p className="analytics-report-range">
        <time dateTime={data.from}>{labelDate(data.from)}</time> –{' '}
        <time dateTime={data.to}>{labelDate(data.to)}</time> · {data.timeZone} ·{' '}
        {data.jobId ? (data.jobs[0]?.title ?? 'Selected job') : 'All jobs'}
      </p>
      <Cards data={data} />
      <div className="analytics-charts">
        <Trends data={data} />
        <Sources data={data} />
      </div>
      <div className="analytics-pipeline">
        <Pipeline data={data} />
      </div>
      <div className="analytics-lower">
        <Performance data={data} root={root} />
        <Upcoming data={data} root={root} />
      </div>
    </>
  );
}
