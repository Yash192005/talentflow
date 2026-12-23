import type { ZodError } from 'zod';
import { AuthError, messageFor } from '../auth/client';

export type Issues = Record<string, string>;
export const fieldIssues = (error: ZodError): Issues =>
  Object.fromEntries(
    error.issues.map((issue) => {
      const key = String(issue.path[0]);
      const messages: Issues = {
        fullName: 'Enter a name from 1 to 120 characters.',
        email: 'Enter a valid email address.',
        phone: 'Enter a valid phone number (5–40 characters).',
        headline: 'Use up to 160 characters without markup.',
        location: 'Use up to 160 characters without markup.',
        linkedinUrl: 'Enter an HTTPS URL without credentials.',
        portfolioUrl: 'Enter an HTTPS URL without credentials.',
        coverLetter: 'Use up to 4,000 characters without markup.',
        acknowledgement: 'Acknowledge the data-use notice to submit.',
        candidateId: 'Choose a candidate.',
      };
      return [key, messages[key] ?? 'Review this value.'];
    }),
  );
export const focusError = (form: HTMLFormElement) =>
  requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
export const focusHeading = (id: string) =>
  requestAnimationFrame(() => document.getElementById(id)?.focus());

export async function encodeResume(file: File) {
  const invalid = () =>
    new AuthError('Choose a non-empty PDF with a simple filename.', 400, 'INVALID_RESUME');
  if (
    !/^[\p{L}\p{N} _.-]+\.pdf$/iu.test(file.name) ||
    file.name.startsWith('.') ||
    file.name.includes('..') ||
    file.name.length > 120 ||
    (file.type && file.type !== 'application/pdf') ||
    !file.size
  )
    throw invalid();
  if (file.size > 5 * 1024 * 1024)
    throw new AuthError('Choose a PDF no larger than 5 MiB.', 413, 'RESUME_TOO_LARGE');
  const data = new Uint8Array(await file.arrayBuffer());
  if (!/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(new TextDecoder().decode(data.subarray(0, 16))))
    throw invalid();
  const chunks = [];
  for (let i = 0; i < data.length; i += 8192)
    chunks.push(String.fromCharCode(...data.subarray(i, i + 8192)));
  return {
    filename: file.name,
    mediaType: 'application/pdf' as const,
    base64: btoa(chunks.join('')),
  };
}
export const resumeIssue = (error: unknown) =>
  error instanceof AuthError &&
  ['INVALID_RESUME', 'RESUME_TOO_LARGE', 'PAYLOAD_TOO_LARGE'].includes(error.code ?? '');
export const safeWriteMessage = (error: unknown) => {
  if (error instanceof AuthError && error.code === 'CANDIDATE_EXISTS')
    return 'A candidate with this email already exists in this workspace.';
  if (error instanceof AuthError && error.code === 'APPLICATION_EXISTS')
    return 'This candidate already has an application for this job.';
  return messageFor(error);
};
export const formValue = (data: FormData, key: string) => String(data.get(key) ?? '').trim();
