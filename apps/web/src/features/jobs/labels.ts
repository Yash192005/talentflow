export const label = (value: string | null) =>
  value ? value[0] + value.slice(1).replaceAll('_', ' ').toLowerCase() : '—';
export const careerPath = (org: string, job?: string) =>
  '/careers/' + org + (job ? '/jobs/' + job : '');
