import { useCallback, useState } from 'react';
import {
  employmentTypes,
  jobStatuses,
  workplaceArrangements,
  jobListQuerySchema,
} from '@talentflow/shared';
import { Plus, Search, ArrowUpRight } from 'lucide-react';
import type { JobsApi } from './client';
import type { HandleError } from '../workspace/state';
import { DateValue, Heading } from '../workspace/controls';
import { WorkspaceLink } from '../workspace/navigation';
import { Feedback } from '../../components/auth-controls';
import { Pages, Read } from './read';
import { careerPath, label } from './labels';

export function Directory({
  api,
  write,
  orgPublic,
  onError,
}: {
  api: JobsApi;
  write: boolean;
  orgPublic: string | undefined;
  onError: HandleError;
}) {
  const [filters, set] = useState<Record<string, string>>({});
  const [stack, page] = useState<string[]>([]);
  const [error, fail] = useState('');
  const load = useCallback(
    (signal: AbortSignal) =>
      api.list(
        { ...filters, limit: '10', ...(stack.length ? { cursor: stack.at(-1)! } : {}) },
        signal,
      ),
    [api, filters, stack],
  );
  return (
    <>
      <Heading
        title="Jobs"
        description={
          write
            ? 'Manage openings and review job postings.'
            : 'Review job postings in this workspace.'
        }
      >
        <div className="workspace-actions">
          {orgPublic && (
            <a
              className="action secondary"
              href={careerPath(orgPublic)}
              target="_blank"
              rel="noreferrer"
            >
              Career page <ArrowUpRight size={16} />
            </a>
          )}
          {write && (
            <WorkspaceLink className="action primary" href={api.root + '/new'}>
              <Plus size={17} />
              Create job
            </WorkspaceLink>
          )}
        </div>
      </Heading>
      <form
        className="job-filters"
        onReset={() => {
          set({});
          page([]);
          fail('');
        }}
        onSubmit={(e) => {
          e.preventDefault();
          const values: Record<string, string> = {};
          new FormData(e.currentTarget).forEach((v, k) => {
            if (typeof v === 'string' && v.trim()) values[k] = v.trim();
          });
          const [sort, order] = values.sort!.split(':');
          values.sort = sort!;
          values.order = order!;
          if (!jobListQuerySchema.safeParse(values).success)
            return fail(
              'Check the title and department. Angle brackets and control characters are not allowed.',
            );
          fail('');
          set(values);
          page([]);
        }}
      >
        <label>
          Title starts with
          <input name="q" placeholder="Search by prefix" maxLength={120} />
        </label>
        <label>
          Department
          <input name="department" placeholder="Exact name" maxLength={100} />
        </label>
        {(
          [
            ['status', 'Status', jobStatuses],
            ['employmentType', 'Employment type', employmentTypes],
            ['workplaceArrangement', 'Workplace', workplaceArrangements],
          ] as const
        ).map(([key, title, options]) => (
          <label key={key}>
            {title}
            <select name={key}>
              <option value="">All</option>
              {options.map((v) => (
                <option key={v} value={v}>
                  {label(v)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <label>
          Sort by
          <select name="sort">
            <option value="createdAt:desc">Newest first</option>
            <option value="createdAt:asc">Oldest first</option>
            <option value="title:asc">Title A–Z</option>
            <option value="title:desc">Title Z–A</option>
          </select>
        </label>
        <div className="workspace-actions">
          <button className="action primary">
            <Search size={16} />
            Search
          </button>
          <button className="action secondary" type="reset">
            Reset
          </button>
        </div>
      </form>
      <Feedback>{error}</Feedback>
      <Read key={JSON.stringify([filters, stack])} load={load} onError={onError}>
        {(data) => (
          <>
            {!data.items.length ? (
              <div className="workspace-panel">
                <h2>
                  {stack.length || Object.keys(filters).some((k) => !['sort', 'order'].includes(k))
                    ? 'No matching jobs'
                    : 'No jobs yet'}
                </h2>
                <p>
                  {stack.length || Object.keys(filters).length
                    ? 'Reset the filters to see the latest jobs.'
                    : write
                      ? 'Create a draft to get started.'
                      : 'Jobs will appear here when created.'}
                </p>
              </div>
            ) : (
              <div className="workspace-table-frame">
                <table className="workspace-table job-table" aria-label="Jobs">
                  <thead>
                    <tr>
                      {[
                        'Job title',
                        'Department',
                        'Employment',
                        'Workplace',
                        'Status',
                        'Updated',
                        'Actions',
                      ].map((t) => (
                        <th key={t} scope="col">
                          {t}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((j) => {
                      const href = api.root + '/' + j.id;
                      return (
                        <tr key={j.id}>
                          <th scope="row">
                            <WorkspaceLink href={href}>{j.title}</WorkspaceLink>
                          </th>
                          <td data-label="Department">{j.department ?? '—'}</td>
                          <td data-label="Employment">{label(j.employmentType)}</td>
                          <td data-label="Workplace">
                            {label(j.workplaceArrangement)}
                            {j.location && <small>{j.location}</small>}
                          </td>
                          <td data-label="Status">
                            <span className={'job-status ' + j.status}>{label(j.status)}</span>
                          </td>
                          <td data-label="Updated">
                            <DateValue value={j.updatedAt} />
                          </td>
                          <td>
                            <WorkspaceLink href={href}>View</WorkspaceLink>
                            {write && j.status !== 'CLOSED' && (
                              <>
                                {' '}
                                · <WorkspaceLink href={href + '/edit'}>Edit</WorkspaceLink>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <Pages stack={stack} next={data.nextCursor} change={page} />
          </>
        )}
      </Read>
    </>
  );
}
