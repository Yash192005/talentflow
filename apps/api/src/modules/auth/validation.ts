import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';

const fullName = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\p{Cc}]+$/u);
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const password = z
  .string()
  .refine((value) => !/\p{Cs}/u.test(value) && [...value].length >= 15 && [...value].length <= 128);
const existingPassword = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/\p{Cs}/u.test(value));
export const registration = z.strictObject({ fullName, email, password });
export const emailRequest = z.strictObject({ email, purpose: z.enum(['enroll', 'recover']) });
const emailToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const emailComplete = z.discriminatedUnion('purpose', [
  z.strictObject({ token: emailToken, purpose: z.literal('enroll'), fullName, password }),
  z.strictObject({ token: emailToken, purpose: z.literal('recover'), password }),
]);
export const login = z.strictObject({ email, password: existingPassword });
export const profile = z.strictObject({ fullName });
export const changePassword = z.strictObject({
  currentPassword: existingPassword,
  newPassword: password,
});
export const sessionId = z.string().regex(/^[a-f0-9]{24}$/);

export function validate<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success)
    throw new AppError(400, 'INVALID_INPUT', 'Check the supplied fields and try again.');
  return result.data;
}
