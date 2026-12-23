import { z } from 'zod';

export const managedRoles = ['ADMIN', 'RECRUITER', 'HIRING_MANAGER', 'VIEWER'] as const;
export const organizationRoles = ['OWNER', ...managedRoles] as const;
export const invitationStatuses = ['PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED'] as const;
export const auditActions = [
  'ORGANIZATION_CREATED',
  'ORGANIZATION_UPDATED',
  'INVITATION_CREATED',
  'INVITATION_REVOKED',
  'INVITATION_ACCEPTED',
  'MEMBER_ROLE_CHANGED',
  'MEMBER_REMOVED',
  'MEMBER_LEFT',
  'JOB_CREATED',
  'JOB_UPDATED',
  'JOB_PUBLISHED',
  'JOB_PAUSED',
  'JOB_RESUMED',
  'JOB_CLOSED',
  'CANDIDATE_CREATED',
  'CANDIDATE_UPDATED',
  'APPLICATION_SUBMITTED',
  'MANUAL_APPLICATION_CREATED',
  'RESUME_ASSOCIATED',
  'RESUME_RETENTION_REQUESTED',
  'APPLICATION_STAGE_CHANGED',
  'RECRUITER_NOTE_CREATED',
  'RECRUITER_NOTE_UPDATED',
  'RESUME_ANALYSIS_QUEUED',
  'RESUME_ANALYSIS_RETRIED',
  'RESUME_ANALYSIS_REVIEWED',
  'CANDIDATE_MATCH_CREATED',
  'CANDIDATE_MATCH_REVIEWED',
  'INTERVIEW_SCHEDULED',
  'INTERVIEW_RESCHEDULED',
  'INTERVIEW_COMPLETED',
  'INTERVIEW_CANCELLED',
  'INTERVIEW_NO_SHOW',
  'INTERVIEW_FEEDBACK_CREATED',
  'INTERVIEW_FEEDBACK_UPDATED',
] as const;

export type OrganizationRole = (typeof organizationRoles)[number];
export type ManagedRole = (typeof managedRoles)[number];
export type InvitationStatus = (typeof invitationStatuses)[number];
export type AuditAction = (typeof auditActions)[number];

export const organizationIdSchema = z.string().regex(/^[a-f0-9]{24}$/);
export const publicIdSchema = z.uuidv4().regex(/^[a-f0-9-]+$/);
const id = organizationIdSchema;
const iso = z.iso.datetime();
const role = z.enum(organizationRoles);
export const organizationSchema = z.object({
  id,
  publicId: publicIdSchema.optional(),
  name: z.string(),
  role,
  createdAt: iso,
  updatedAt: iso,
});
export const organizationMemberSchema = z.object({
  id,
  fullName: z.string().nullable(),
  role,
  joinedAt: iso,
});
export const organizationInvitationSchema = z.object({
  id,
  email: z.email(),
  role: z.enum(managedRoles),
  status: z.enum(invitationStatuses),
  invitedBy: id,
  createdAt: iso,
  expiresAt: iso,
});
export const organizationInvitationCreatedSchema = organizationInvitationSchema.extend({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  link: z.string().startsWith('/invitations/accept#'),
});
export const organizationInvitationDeliverySchema = z.union([
  organizationInvitationCreatedSchema,
  organizationInvitationSchema.extend({ delivered: z.literal(true) }),
]);
export const organizationAuditEventSchema = z.object({
  id,
  organizationId: id,
  actorId: id.nullable(),
  action: z.enum(auditActions),
  targetId: id,
  timestamp: iso,
  requestId: z.uuid(),
});

export function paginated<T>(item: z.ZodType<T>) {
  return z.object({ items: z.array(item), nextCursor: id.nullable() });
}

export type Organization = z.infer<typeof organizationSchema>;
export type OrganizationMember = z.infer<typeof organizationMemberSchema>;
export type OrganizationInvitation = z.infer<typeof organizationInvitationSchema>;
export type OrganizationInvitationCreated = z.infer<typeof organizationInvitationCreatedSchema>;
export type OrganizationAuditEvent = z.infer<typeof organizationAuditEventSchema>;
