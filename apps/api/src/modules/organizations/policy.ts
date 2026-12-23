import type { OrganizationRole, ManagedRole } from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';

export type Permission =
  | 'organization:read'
  | 'organization:update'
  | 'team:read'
  | 'team:manage'
  | 'invite:manage'
  | 'audit:read'
  | 'leave'
  | 'job:read'
  | 'job:write'
  | 'candidate:manage'
  | 'resume:discard';
const basic = ['organization:read', 'team:read', 'leave', 'job:read'] as const;
const permissions: Record<OrganizationRole, readonly Permission[]> = {
  OWNER: [
    'organization:read',
    'organization:update',
    'team:read',
    'team:manage',
    'invite:manage',
    'audit:read',
    'job:read',
    'job:write',
    'candidate:manage',
    'resume:discard',
  ],
  ADMIN: [
    ...basic,
    'organization:update',
    'team:manage',
    'invite:manage',
    'audit:read',
    'job:write',
    'candidate:manage',
    'resume:discard',
  ],
  RECRUITER: [...basic, 'job:write', 'candidate:manage'],
  HIRING_MANAGER: basic,
  VIEWER: basic,
};

export function requirePermission(role: OrganizationRole, permission: Permission) {
  if (!permissions[role].includes(permission))
    throw new AppError(
      403,
      'ORGANIZATION_FORBIDDEN',
      'This organization role cannot perform that action.',
    );
}

export function requireManagedRole(
  actor: OrganizationRole,
  target: OrganizationRole,
  next?: ManagedRole,
) {
  requirePermission(actor, 'team:manage');
  if (target === 'OWNER' || (actor === 'ADMIN' && (target === 'ADMIN' || next === 'ADMIN'))) {
    throw new AppError(
      403,
      'ROLE_FORBIDDEN',
      'This organization role cannot manage or assign that role.',
    );
  }
}
