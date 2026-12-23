import { jobContentSchema, type JobContent, type JobDetail } from '@talentflow/shared';
export type Values = Record<string, string>;
export function initial(job?: JobDetail): Values {
  const result: Values = {};
  if (!job) return result;
  for (const key of [
    'title',
    'department',
    'employmentType',
    'workplaceArrangement',
    'location',
    'openings',
    'summary',
    'description',
  ] as const)
    result[key] = String(job[key] ?? '');
  for (const key of ['requiredSkills', 'preferredSkills'] as const)
    result[key] = job[key].join('\n');
  for (const key of ['responsibilities', 'qualifications'] as const)
    job[key].forEach((v, i) => (result[key + i] = v));
  for (const range of [job.salary, job.experience])
    if (range) for (const [k, v] of Object.entries(range)) result[k] = String(v);
  return result;
}
export const list = (values: Values, key: string) =>
  Array.from({ length: 15 }, (_, i) => values[key + i]?.trim() ?? '');
export function parse(v: Values) {
  const num = (key: string) => {
    const raw = v[key] ?? '';
    if (raw === '') return undefined;
    // Keep malformed input distinct from an intentionally cleared optional field.
    if (key !== 'minYears' && key !== 'maxYears')
      return /^[0-9]+$/.test(raw) ? Number(raw) : Number.NaN;
    return /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i.test(raw)
      ? Number(raw)
      : Number.NaN;
  };
  const skills = (k: string) =>
    v[k]
      ?.split('\n')
      .map((s) => s.trim())
      .filter(Boolean) ?? [];
  return jobContentSchema.safeParse({
    title: v.title ?? '',
    department: v.department?.trim() || null,
    employmentType: v.employmentType || null,
    workplaceArrangement: v.workplaceArrangement || null,
    location: v.location?.trim() || null,
    openings: num('openings') ?? null,
    summary: v.summary?.trim() || null,
    description: v.description?.trim() || null,
    responsibilities: list(v, 'responsibilities').filter(Boolean),
    qualifications: list(v, 'qualifications').filter(Boolean),
    requiredSkills: skills('requiredSkills'),
    preferredSkills: skills('preferredSkills'),
    experience:
      v.minYears || v.maxYears ? { minYears: num('minYears'), maxYears: num('maxYears') } : null,
    salary:
      v.min || v.max || v.currency?.trim() || v.period
        ? { min: num('min'), max: num('max'), currency: v.currency, period: v.period }
        : null,
  });
}
export const guidance =
  'To publish, add employment type, workplace and a description with at least 40 characters including 20 letters or digits. Onsite and hybrid jobs also need a location.';
export function ready(j: JobContent) {
  return !!(
    j.employmentType &&
    j.workplaceArrangement &&
    (j.location || j.workplaceArrangement === 'REMOTE') &&
    j.description &&
    j.description.length >= 40 &&
    (j.description.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 20
  );
}
