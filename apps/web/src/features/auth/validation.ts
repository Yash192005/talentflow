import { z } from 'zod';

export const passwordGuidance = 'Use 15–128 characters. Spaces are allowed.';
export function nameError(value: string) {
  const name = value.trim();
  return !name || name.length > 120 || /\p{Cc}/u.test(name)
    ? 'Enter a name between 1 and 120 characters without control characters.'
    : undefined;
}
export function emailError(value: string) {
  const email = value.trim().toLowerCase();
  return email.length > 254 || !z.email().safeParse(email).success
    ? 'Enter a valid email address.'
    : undefined;
}
export function passwordError(value: string, fresh: boolean) {
  if (/\p{Cs}/u.test(value)) return 'Enter a password with valid characters.';
  if (!fresh) return value.length < 1 || value.length > 256 ? 'Enter your password.' : undefined;
  return [...value].length < 15 || [...value].length > 128 ? passwordGuidance : undefined;
}
