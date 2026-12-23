import { managedRoles, organizationIdSchema } from '@talentflow/shared';
import { z } from 'zod';

export const identifier = organizationIdSchema;
export const organizationInput = z.strictObject({
  name: z
    .string()
    .trim()
    .min(1)
    .max(120)
    .regex(/^[^\p{Cc}]+$/u),
});
export const roleInput = z.strictObject({ role: z.enum(managedRoles) });
export const invitationInput = roleInput.extend({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
export const acceptInput = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });
export const emptyInput = z.strictObject({});
export const pagination = z.strictObject({
  cursor: identifier.optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.number().max(50))
    .optional()
    .transform((value) => value ?? 20),
});
export type Page = z.infer<typeof pagination>;
