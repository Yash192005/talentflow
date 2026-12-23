// The flag stores no form contents or session credentials.
type Resource = 'job' | 'candidate';
const memory = new Map<string, boolean>();
const keyFor = (account: string, organization: string, resource: Resource) =>
  'talentflow.' + resource + '-create-review.' + account + '.' + organization;

export function needsCreationReview(
  account: string,
  organization: string,
  resource: Resource = 'job',
) {
  const key = keyFor(account, organization, resource);
  const local = memory.get(key);
  if (local !== undefined) return local;
  try {
    return window.sessionStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function setCreationReview(
  account: string,
  organization: string,
  pending: boolean,
  resource: Resource = 'job',
) {
  const key = keyFor(account, organization, resource);
  try {
    if (pending) window.sessionStorage.setItem(key, '1');
    else window.sessionStorage.removeItem(key);
    memory.delete(key);
  } catch {
    memory.set(key, pending);
  }
}
