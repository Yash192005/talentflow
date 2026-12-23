import { z } from 'zod';
import { matchCoverage } from './candidate-match.js';
import { organizationIdSchema as id } from './organizations.js';
import { recruitmentStageSchema } from './pipeline.js';
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^<>\p{Cc}]+$/u);
const email = z.string().trim().max(254).pipe(z.email());
const url = z
  .string()
  .trim()
  .max(300)
  .url({ protocol: /^https$/ })
  .regex(/^https:\/\/[^/@\\\s]+(?:[/?#][^\\\s]*)?$/i);
const phone = z
  .string()
  .trim()
  .min(5)
  .max(40)
  .regex(/^[+\d(). x-]+$/i);
const text = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((value) => !/[<>\p{Cc}]/u.test(value.replace(/[\n\r\t]/g, '')));
const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const contact = z.strictObject({ fullName: line(120), email, phone: phone.nullable().optional() });
export const candidateInput = contact.extend({
  location: line(160).nullable().optional(),
  headline: line(160).nullable().optional(),
  linkedinUrl: url.nullable().optional(),
  portfolioUrl: url.nullable().optional(),
});
export const candidateUpdate = candidateInput
  .partial()
  .extend({ version })
  .refine((value) => Object.keys(value).length > 1);
export const dataUseNoticeVersion = '2026-12-candidate-v1';
export const maxResumeBytes = 10 * 1024 * 1024;
const upload = z.strictObject({
  filename: z.string().min(5).max(120),
  mediaType: z.literal('application/pdf'),
  base64: z
    .string()
    .min(1)
    .max(Math.ceil(maxResumeBytes / 3) * 4),
});
export const publicApplicationInput = contact.extend({
  coverLetter: text.optional(),
  resume: upload.optional(),
  acknowledgement: z.strictObject({
    accepted: z.literal(true),
    version: z.literal(dataUseNoticeVersion),
  }),
});
export const manualApplicationInput = z.strictObject({
  candidateId: id,
  jobId: id,
  coverLetter: text.optional(),
});
export const resumeInput = z.strictObject({ version, resume: upload });
const limit = z
  .string()
  .regex(/^[1-9][0-9]?$/)
  .transform(Number)
  .pipe(z.number().max(50))
  .optional()
  .transform((value) => value ?? 20);
const page = {
  limit,
  cursor: z
    .string()
    .max(1600)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
};
export const candidateQuery = z.strictObject({ ...page, q: line(100).optional() });
const source = z.enum(['PUBLIC', 'MANUAL']);
const status = recruitmentStageSchema;
const date = z.iso.datetime();
export const applicationQuery = z
  .strictObject({
    ...page,
    jobId: id.optional(),
    source: source.optional(),
    status: status.optional(),
    from: date.optional(),
    to: date.optional(),
  })
  .refine((value) => !value.from || !value.to || Date.parse(value.from) < Date.parse(value.to));
export const candidateView = candidateInput.extend({
  id,
  organizationId: id,
  version,
  createdAt: date,
  updatedAt: date,
});
export const applicationView = z.strictObject({
  id,
  organizationId: id,
  candidateId: id,
  jobId: id,
  snapshot: contact,
  source,
  status,
  version,
  submittedAt: date,
  updatedAt: date,
  coverLetter: text.nullable(),
  noticeVersion: z.string().nullable(),
  resume: z
    .strictObject({
      id,
      mediaType: z.literal('application/pdf'),
      size: z.number().int().positive(),
    })
    .nullable(),
});
const nextCursor = z
  .string()
  .max(1600)
  .regex(/^[A-Za-z0-9_-]+$/)
  .nullable();
export const candidateListView = z.object({ items: z.array(candidateView), nextCursor });
export const applicationSummaryView = applicationView
  .omit({ snapshot: true, coverLetter: true, noticeVersion: true, resume: true })
  .extend({ hasResume: z.boolean(), matchCoverage: matchCoverage.optional() });
export const applicationListView = z.object({ items: z.array(applicationSummaryView), nextCursor });
export const applicationNoticeView = z.object({
  version: z.literal(dataUseNoticeVersion),
  text: z.string(),
});
export const publicApplicationAccepted = z.object({ accepted: z.literal(true) });
export type CandidateInput = z.infer<typeof candidateInput>;
export type CandidateUpdate = z.infer<typeof candidateUpdate>;
export type CandidateQuery = z.infer<typeof candidateQuery>;
export type ApplicationQuery = z.infer<typeof applicationQuery>;
export type ManualApplication = z.infer<typeof manualApplicationInput>;
export type PublicApplication = z.infer<typeof publicApplicationInput>;
export type ResumeInput = z.infer<typeof resumeInput>;
