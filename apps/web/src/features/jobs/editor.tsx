import { useState } from 'react';
import {
  employmentTypes,
  workplaceArrangements,
  salaryPeriods,
  type JobContent,
} from '@talentflow/shared';
import { Feedback, Pending } from '../../components/auth-controls';
import { label } from './labels';
import { WorkspaceLink } from '../workspace/navigation';

import { ready, parse, guidance, list, type Values } from './values';
const messages: Values = {
  title: 'Enter a title of 1–120 characters.',
  openings: 'Use a whole number from 1 to 1,000.',
  experience: 'Use 0–80 years, with minimum no higher than maximum.',
  salary:
    'Enter both whole amounts from 0 to 100,000,000 in ascending order, a currency and a period.',
  requiredSkills: 'Enter up to 24 skills of 64 characters each.',
  preferredSkills: 'Enter up to 24 skills of 64 characters each.',
};
export function Editor({
  values: v,
  change,
  busy,
  save,
  cancel,
  mode,
  locked,
}: {
  values: Values;
  change: (v: Values) => void;
  busy: boolean;
  save: (c: JobContent) => void;
  cancel: string;
  mode: string;
  locked: boolean;
}) {
  const [errors, set] = useState<Values>({});
  const [counts, count] = useState<Record<string, number>>({});
  function field(
    k: string,
    title: string,
    type = 'text',
    options?: readonly string[],
    hint = '',
    group = k,
  ) {
    const error = errors[k] ?? errors[group];
    const props = {
      id: 'j-' + k,
      name: k,
      value: v[k] ?? '',
      onChange: (e: { target: { value: string } }) => change({ ...v, [k]: e.target.value }),
      'aria-invalid': !!error,
      'aria-describedby': 'hint-' + k,
    };
    return (
      <div className="form-field">
        <label htmlFor={props.id}>{title}</label>
        {options ? (
          <select {...props}>
            <option value="">Select…</option>
            {options.map((x) => (
              <option key={x} value={x}>
                {k === 'currency' ? x : label(x)}
              </option>
            ))}
          </select>
        ) : type === 'textarea' ? (
          <textarea {...props} rows={k === 'description' ? 7 : 3} />
        ) : (
          <input
            {...props}
            type={type === 'number' ? 'text' : type}
            inputMode={
              type === 'number' ? (group === 'experience' ? 'decimal' : 'numeric') : undefined
            }
            required={k === 'title'}
          />
        )}
        <span id={'hint-' + k} className={error ? 'field-error' : 'field-hint'}>
          {error || hint}
        </span>
      </div>
    );
  }
  function entries(key: string, title: string) {
    const size = counts[key] ?? Math.max(1, list(v, key).findLastIndex(Boolean) + 1);
    return (
      <div className="workspace-stack">
        {Array.from({ length: size }, (_, i) => (
          <div key={i}>
            {field(
              key + i,
              title + ' ' + (i + 1),
              'textarea',
              undefined,
              'Up to 320 characters. Clear to remove.',
              key,
            )}
          </div>
        ))}
        {size < 15 && (
          <button
            className="action secondary"
            type="button"
            onClick={() => count({ ...counts, [key]: size + 1 })}
          >
            Add {title.toLowerCase()}
          </button>
        )}
      </div>
    );
  }
  return (
    <form
      className="workspace-stack job-editor"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || locked) return;
        const parsed = parse(v);
        const issues: Values = {};
        if (!parsed.success)
          for (const issue of parsed.error.issues) {
            const key = String(issue.path[0]);
            const fieldKey =
              (key === 'experience' || key === 'salary') && issue.path[1]
                ? String(issue.path[1])
                : key;
            issues[fieldKey] =
              messages[key] ?? 'Check the length and remove angle brackets or control characters.';
          }
        else if (mode !== 'DRAFT' && !ready(parsed.data)) issues.description = guidance;
        else if (new TextEncoder().encode(JSON.stringify(parsed.data)).length > 32720)
          issues.description = 'Shorten the posting to fit the 32 KB request limit.';
        else {
          set({});
          save(parsed.data);
          return;
        }
        set(issues);
        const form = e.currentTarget;
        requestAnimationFrame(() =>
          form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
        );
      }}
    >
      <fieldset disabled={busy || locked} className="workspace-stack">
        <section className="workspace-panel workspace-stack">
          <h2>Job information</h2>
          {field('title', 'Job title', 'text', undefined, 'Required · up to 120 characters')}
          <div className="job-grid">
            {field('department', 'Department', 'text', undefined, 'Up to 100 characters')}
            {field('openings', 'Openings', 'number')}
            {field('employmentType', 'Employment type', 'text', employmentTypes)}
            {field('workplaceArrangement', 'Workplace', 'text', workplaceArrangements)}
          </div>
          {field('location', 'Location', 'text', undefined, 'Up to 160 characters')}
        </section>
        <section className="workspace-panel workspace-stack">
          <h2>Job description</h2>
          {field('summary', 'Summary', 'textarea', undefined, 'Up to 500 characters')}
          {field(
            'description',
            'Description',
            'textarea',
            undefined,
            'Plain text · up to 6,000 characters',
          )}
          <div className="job-grid">
            {entries('responsibilities', 'Responsibility')}
            {entries('qualifications', 'Qualification')}
          </div>
        </section>
        <section className="workspace-panel workspace-stack">
          <h2>Skills and experience</h2>
          <div className="job-grid">
            {field(
              'requiredSkills',
              'Required skills',
              'textarea',
              undefined,
              'One per line. Duplicates are merged.',
            )}
            {field(
              'preferredSkills',
              'Preferred skills',
              'textarea',
              undefined,
              'One per line. Duplicates are merged.',
            )}
            {field('minYears', 'Minimum years', 'number', undefined, '', 'experience')}
            {field('maxYears', 'Maximum years', 'number', undefined, '', 'experience')}
          </div>
        </section>
        <section className="workspace-panel workspace-stack">
          <h2>Compensation</h2>
          <p>Optional. Complete all four fields to include salary.</p>
          <div className="job-grid">
            {field('min', 'Minimum salary', 'number', undefined, '', 'salary')}
            {field('max', 'Maximum salary', 'number', undefined, '', 'salary')}
            {field(
              'currency',
              'Currency',
              'text',
              Intl.supportedValuesOf('currency'),
              '',
              'salary',
            )}
            {field('period', 'Salary period', 'text', salaryPeriods, '', 'salary')}
          </div>
        </section>
      </fieldset>
      <Feedback>{Object.keys(errors).length > 0 ? 'Review the highlighted fields.' : ''}</Feedback>
      <div className="workspace-actions">
        <button className="action primary" disabled={busy || locked}>
          {busy ? <Pending>Saving…</Pending> : mode === 'DRAFT' ? 'Save draft' : 'Save changes'}
        </button>
        {!busy && (
          <WorkspaceLink className="action secondary" href={cancel}>
            Cancel
          </WorkspaceLink>
        )}
      </div>
    </form>
  );
}
