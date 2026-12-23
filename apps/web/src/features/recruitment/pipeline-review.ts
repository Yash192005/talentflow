import { AuthError } from '../auth/client';

export type PipelineScope = { account: string; organization: string };
const local = new Map<string, boolean>();
const keyFor = ({ account, organization }: PipelineScope, application: string) =>
  'talentflow.pipeline-review.' + account + '.' + organization + '.' + application;

// Only a boolean marker and scoped identifiers survive navigation. No form values are saved.
export function pipelineNeedsReview(scope: PipelineScope, application: string) {
  const key = keyFor(scope, application);
  try {
    return local.get(key) ?? window.sessionStorage.getItem(key) === '1';
  } catch {
    return local.get(key) ?? false;
  }
}
export function setPipelineReview(scope: PipelineScope, application: string, pending: boolean) {
  const key = keyFor(scope, application);
  try {
    if (pending) window.sessionStorage.setItem(key, '1');
    else window.sessionStorage.removeItem(key);
    local.delete(key);
  } catch {
    local.set(key, pending);
  }
}

export function pipelineFailure(error: unknown) {
  if (!(error instanceof AuthError)) return 'error';
  if (error.code === 'TENANT_COMMIT_UNKNOWN') return 'unknown';
  if (error.status === 409) return 'conflict';
  return 'error';
}
export type PipelineOutcome = 'saved' | 'unknown' | 'conflict';
