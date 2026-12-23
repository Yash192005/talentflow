import { createContext } from 'react';
import { organizationIdSchema } from '@talentflow/shared';
import { tokenSchema } from './client';

export const invitePath = '/invitations/accept';
export const sections = [
  'overview',
  'jobs',
  'candidates',
  'applications',
  'interviews',
  'team',
  'invitations',
  'settings',
  'audit',
] as const;
export type Section = (typeof sections)[number];
export type Navigate = (path: string, replace?: boolean) => void;
export const Navigation = createContext<Navigate | null>(null);
export const workspacePath = (id: string, section: Section = 'overview') =>
  '/organizations/' + id + '/' + section;

export function tenantRoute(path: string) {
  const recruitment =
    /^\/organizations\/([a-f0-9]{24})\/(candidates|applications)(?:\/(new|[a-f0-9]{24}(?:\/edit)?))?$/.exec(
      path,
    );
  if (recruitment && (recruitment[2] === 'candidates' || !/new|\/edit/.test(recruitment[3] ?? '')))
    return {
      id: recruitment[1]!,
      section: recruitment[2] as 'candidates' | 'applications',
      jobRoute: recruitment[3] ?? '',
    };
  const jobs =
    /^\/organizations\/([a-f0-9]{24})\/jobs(?:\/(new|[a-f0-9]{24}(?:\/(?:edit|pipeline))?))?$/.exec(
      path,
    );
  if (jobs) return { id: jobs[1]!, section: 'jobs' as const, jobRoute: jobs[2] ?? '' };
  const interviews =
    /^\/organizations\/([a-f0-9]{24})\/interviews(?:\/(new(?:\/[a-f0-9]{24})?|[a-f0-9]{24}))?$/.exec(
      path,
    );
  if (interviews)
    return { id: interviews[1]!, section: 'interviews' as const, jobRoute: interviews[2] ?? '' };
  const match =
    /^\/organizations\/([a-f0-9]{24})(?:\/(overview|team|invitations|settings|audit))?$/.exec(path);
  return match
    ? { jobRoute: '', id: match[1]!, section: (match[2] ?? 'overview') as Section }
    : null;
}

export function safeDestination(path: string) {
  return [
    '/',
    '/onboarding',
    '/organizations',
    invitePath,
    '/settings/account',
    '/system',
  ].includes(path) || tenantRoute(path)
    ? path
    : '/';
}

export type InvitationSecret = { organizationId: string; token: string };
export function parseInvitation(value: string): InvitationSecret | null {
  try {
    const url = new URL(value.trim(), window.location.origin);
    if (
      url.origin !== window.location.origin ||
      url.username ||
      url.password ||
      url.pathname !== invitePath ||
      url.search
    )
      return null;
    const data = new URLSearchParams(url.hash.slice(1));
    if ([...data].length !== 2) return null;
    const organizationId = organizationIdSchema.safeParse(data.get('organizationId'));
    const token = tokenSchema.safeParse(data.get('token'));
    return organizationId.success && token.success
      ? { organizationId: organizationId.data, token: token.data }
      : null;
  } catch {
    return null;
  }
}
