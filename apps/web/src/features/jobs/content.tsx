import type { JobContent, JobDetail } from '@talentflow/shared';
import { DateValue } from '../workspace/controls';
import { label } from './labels';

export function Content({ job, record }: { job: JobContent; record?: JobDetail }) {
  const { experience: x, salary: s } = job;
  const facts = [
    ['Department', job.department],
    ['Employment', job.employmentType && label(job.employmentType)],
    ['Workplace', job.workplaceArrangement && label(job.workplaceArrangement)],
    ['Location', job.location],
    ['Openings', job.openings],
    [
      'Experience',
      x &&
        (x.minYears === undefined
          ? 'Up to ' + x.maxYears
          : x.maxYears === undefined
            ? x.minYears + '+'
            : x.minYears + '–' + x.maxYears) + ' years',
    ],
    [
      'Salary',
      s &&
        s.currency +
          ' ' +
          s.min.toLocaleString() +
          ' – ' +
          s.max.toLocaleString() +
          ' per ' +
          s.period.toLowerCase(),
    ],
  ] as const;
  return (
    <div className="job-content">
      <aside className="workspace-panel">
        <h2>Job information</h2>
        <dl>
          {facts.map(([k, v]) =>
            v != null ? (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ) : null,
          )}
          {record &&
            (['createdAt', 'updatedAt', 'publishedAt', 'closedAt'] as const).map(
              (key, i) =>
                record[key] && (
                  <div key={key}>
                    <dt>{['Created', 'Updated', 'First published', 'Closed'][i]}</dt>
                    <dd>
                      <DateValue time value={record[key]} />
                    </dd>
                  </div>
                ),
            )}
          {record && (
            <div>
              <dt>Version</dt>
              <dd>{record.version}</dd>
            </div>
          )}
        </dl>
      </aside>
      <article className="workspace-panel">
        {job.summary && (
          <section>
            <h2>Summary</h2>
            <p>{job.summary}</p>
          </section>
        )}
        <section>
          <h2>Job description</h2>
          <p>{job.description || 'No description yet.'}</p>
        </section>
        {(
          [
            ['Responsibilities', job.responsibilities],
            ['Qualifications', job.qualifications],
            ['Required skills', job.requiredSkills],
            ['Preferred skills', job.preferredSkills],
          ] as const
        ).map(([title, items], i) =>
          items.length ? (
            <section key={title}>
              <h2>{title}</h2>
              <ul className={i > 1 ? 'skill-list' : ''}>
                {items.map((item, index) => (
                  <li key={index}>{item}</li>
                ))}
              </ul>
            </section>
          ) : null,
        )}
      </article>
    </div>
  );
}
