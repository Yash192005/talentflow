import { z } from 'zod';
import {
  managedRoles,
  organizationAuditEventSchema,
  organizationIdSchema,
  organizationInvitationDeliverySchema,
  organizationInvitationSchema,
  organizationMemberSchema,
  organizationSchema,
  paginated,
  type ManagedRole,
} from '@talentflow/shared';
import { appConfig } from '../../app/config';
import { createSessionRequest } from '../auth/client';

const root = '/organizations';
const request = createSessionRequest(appConfig.apiBaseUrl);
const id = (value: string) => organizationIdSchema.parse(value);
const query = (cursor: string | null) => (cursor ? '?cursor=' + id(cursor) : '');
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export function organizationApi(expectedSession: string) {
  const read = <T>(path: string, schema: z.ZodType<T>, signal: AbortSignal) =>
    request(path, schema, { expectedSession, signal });
  const write = <T>(
    path: string,
    schema: z.ZodType<T>,
    method: 'POST' | 'PATCH' | 'DELETE',
    signal: AbortSignal,
    body?: object,
  ) => request(path, schema, { expectedSession, method, signal, ...(body ? { body } : {}) });

  return {
    organizations: (cursor: string | null, signal: AbortSignal) =>
      read(root + query(cursor), paginated(organizationSchema), signal),
    create: (name: string, signal: AbortSignal) =>
      write(root, organizationSchema, 'POST', signal, { name }),
    tenant(organizationId: string) {
      const path = root + '/' + id(organizationId);
      const scopedOrganization = organizationSchema.refine((org) => org.id === organizationId);
      const members = path + '/members';
      const invites = path + '/invitations';
      return {
        detail: (signal: AbortSignal) => read(path, scopedOrganization, signal),
        update: (name: string, signal: AbortSignal) =>
          write(path, scopedOrganization, 'PATCH', signal, { name }),
        members: (cursor: string | null, signal: AbortSignal) =>
          read(members + query(cursor), paginated(organizationMemberSchema), signal),
        changeRole: (memberId: string, role: ManagedRole, signal: AbortSignal) =>
          write(
            members + '/' + id(memberId),
            z.object({ id: z.literal(memberId), role: z.literal(role) }),
            'PATCH',
            signal,
            { role },
          ),
        remove: (memberId: string, signal: AbortSignal) =>
          write(
            members + '/' + id(memberId),
            z.object({ removed: z.literal(true) }),
            'DELETE',
            signal,
          ),
        leave: (signal: AbortSignal) =>
          write(path + '/leave', z.object({ left: z.literal(true) }), 'POST', signal, {}),
        invitations: (cursor: string | null, signal: AbortSignal) =>
          read(invites + query(cursor), paginated(organizationInvitationSchema), signal),
        invite: (email: string, role: ManagedRole, signal: AbortSignal) =>
          write(invites, organizationInvitationDeliverySchema, 'POST', signal, { email, role }),
        revoke: (invitationId: string, signal: AbortSignal) =>
          write(
            invites + '/' + id(invitationId),
            z.object({ revoked: z.literal(true) }),
            'DELETE',
            signal,
          ),
        accept: (token: string, signal: AbortSignal) =>
          write(
            invites + '/accept',
            z.object({ organizationId: z.literal(organizationId), role: z.enum(managedRoles) }),
            'POST',
            signal,
            { token: tokenSchema.parse(token) },
          ),
        audit: (cursor: string | null, signal: AbortSignal) =>
          read(
            path + '/audit-events' + query(cursor),
            paginated(
              organizationAuditEventSchema.refine(
                (event) => event.organizationId === organizationId,
              ),
            ),
            signal,
          ),
      };
    },
  };
}
export type TenantApi = ReturnType<ReturnType<typeof organizationApi>['tenant']>;
