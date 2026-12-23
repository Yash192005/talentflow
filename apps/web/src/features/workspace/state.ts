import { useLayoutEffect, useRef, useState } from 'react';
import { managedRoles, type ManagedRole, type OrganizationRole } from '@talentflow/shared';
import { AuthError } from '../auth/client';

export const roleText: Record<OrganizationRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  RECRUITER: 'Recruiter',
  HIRING_MANAGER: 'Hiring manager',
  VIEWER: 'Viewer',
};
export const canManage = (role: OrganizationRole) => role === 'OWNER' || role === 'ADMIN';
export const rolesFor = (role: OrganizationRole): readonly ManagedRole[] =>
  role === 'OWNER'
    ? managedRoles
    : role === 'ADMIN'
      ? managedRoles.filter((value) => value !== 'ADMIN')
      : [];
export const canManageMember = (actor: OrganizationRole, target: OrganizationRole) =>
  target !== 'OWNER' && rolesFor(actor).some((value) => value === target);
export type HandleError = (error: unknown) => string;
export function useWrite(onError: HandleError) {
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => () => active.current?.abort(), []);
  async function run<T>(write: (signal: AbortSignal) => Promise<T>, done: (data: T) => void) {
    if (active.current && !active.current.signal.aborted) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const value = await write(controller.signal);
      if (!controller.signal.aborted) done(value);
    } catch (failure) {
      if (!controller.signal.aborted) setError(onError(failure));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return { busy, error, run, clear: () => setError('') };
}

type Page<T> = { items: T[]; nextCursor: string | null };
type PageState<T> = { page: Page<T> | null; error: string; pending: boolean };
export function usePages<T>(
  load: (cursor: string | null, signal: AbortSignal) => Promise<Page<T>>,
  onError: HandleError,
) {
  const [state, setState] = useState<PageState<T>>({ page: null, error: '', pending: true });
  const [query, setQuery] = useState({ cursor: null as string | null });
  const handleFailure = useRef(onError);
  useLayoutEffect(() => {
    handleFailure.current = onError;
  }, [onError]);

  useLayoutEffect(() => {
    const controller = new AbortController();
    void load(query.cursor, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setState((previous) => ({
          pending: false,
          error: '',
          page:
            query.cursor && previous.page
              ? { items: [...previous.page.items, ...page.items], nextCursor: page.nextCursor }
              : page,
        }));
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        const error = handleFailure.current(failure);
        setState({ page: null, error, pending: false });
      });
    return () => controller.abort();
  }, [load, query]);

  function fetchPage(cursor: string | null) {
    setState((previous) => ({ page: cursor ? previous.page : null, error: '', pending: true }));
    setQuery({ cursor });
  }
  return {
    ...state,
    reload: () => fetchPage(null),
    more: () => {
      if (state.page?.nextCursor && !state.pending) fetchPage(state.page.nextCursor);
    },
  };
}

export const denied = (error: unknown) =>
  error instanceof AuthError && (error.status === 403 || error.code === 'ORGANIZATION_NOT_FOUND');

export function organizationNameError(value: string) {
  return value.length < 1 || value.length > 120 || /\p{Cc}/u.test(value)
    ? 'Enter an organization name from 1 to 120 characters without control characters.'
    : '';
}
export function workspaceReadError(error: unknown, fallback: HandleError) {
  if (error instanceof AuthError && error.code === 'INVITATIONS_DISABLED')
    return 'Invitations are unavailable in this environment.';
  if (error instanceof AuthError && error.status === 403)
    return 'You don’t have permission to view this information.';
  return fallback(error);
}
