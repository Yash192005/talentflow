import { z } from 'zod';
import { organizationIdSchema, publicIdSchema } from './organizations.js';

export const jobStatuses = ['DRAFT', 'PUBLISHED', 'PAUSED', 'CLOSED'] as const;
export const employmentTypes = [
  'FULL_TIME',
  'PART_TIME',
  'CONTRACT',
  'INTERNSHIP',
  'TEMPORARY',
] as const;
export const workplaceArrangements = ['ONSITE', 'HYBRID', 'REMOTE'] as const;
export const salaryPeriods = ['HOUR', 'MONTH', 'YEAR'] as const;
export const jobTransitions = ['PUBLISH', 'PAUSE', 'RESUME', 'CLOSE'] as const;
const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

export function normalizeJobLabel(value: string) {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

const line = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .regex(/^[^<>\p{Cc}]+$/u);
const plainText = (limit: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(limit)
    .transform((value) => value.replace(/\r\n?/g, '\n'))
    .refine((value) => !/[<>\p{Cc}]/u.test(value.replace(/[\n\t]/g, '')));
const skills = z
  .array(line(64))
  .max(24)
  .transform((values) => {
    const unique = new Map<string, string>();
    for (const raw of values) {
      const label = raw.normalize('NFC').replace(/\s+/gu, ' ');
      const key = normalizeJobLabel(label);
      if (!unique.has(key)) unique.set(key, label);
    }
    return [...unique.values()];
  });
const years = z.number().min(0).max(80);
const experience = z
  .strictObject({ minYears: years.optional(), maxYears: years.optional() })
  .refine(({ minYears, maxYears }) =>
    minYears !== undefined && maxYears !== undefined
      ? minYears <= maxYears
      : minYears !== undefined || maxYears !== undefined,
  );
const amount = z.number().int().min(0).max(100_000_000);
const currency = new Set(Intl.supportedValuesOf('currency'));
const salary = z
  .strictObject({
    min: amount,
    max: amount,
    currency: z
      .string()
      .trim()
      .regex(/^[a-z]{3}$/i)
      .toUpperCase()
      .refine((value) => currency.has(value)),
    period: z.enum(salaryPeriods),
  })
  .refine(({ min, max }) => min <= max);

export const jobContentSchema = z.object({
  title: line(120),
  department: line(100).nullable(),
  summary: plainText(500).nullable(),
  description: plainText(6000).nullable(),
  responsibilities: z.array(plainText(320)).max(15),
  qualifications: z.array(plainText(320)).max(15),
  requiredSkills: skills,
  preferredSkills: skills,
  employmentType: z.enum(employmentTypes).nullable(),
  workplaceArrangement: z.enum(workplaceArrangements).nullable(),
  location: line(160).nullable(),
  experience: experience.nullable(),
  salary: salary.nullable(),
  openings: z.number().int().min(1).max(1000).nullable(),
});

export const createJobInputSchema = jobContentSchema.partial().required({ title: true }).strict();
export const updateJobInputSchema = jobContentSchema
  .partial()
  .extend({ version })
  .strict()
  .refine((value) => Object.keys(value).length > 1);
export const transitionJobInputSchema = z.strictObject({ version, action: z.enum(jobTransitions) });

const listContent = jobContentSchema.pick({
  title: true,
  department: true,
  summary: true,
  employmentType: true,
  workplaceArrangement: true,
  location: true,
});
export const jobSummarySchema = listContent.extend({
  id: organizationIdSchema,
  publicId: publicIdSchema,
  status: z.enum(jobStatuses),
  version,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  publishedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
});
export const jobDetailSchema = jobSummarySchema.extend(jobContentSchema.shape).extend({
  organizationId: organizationIdSchema,
  createdBy: organizationIdSchema,
  updatedBy: organizationIdSchema,
});
const publicIdentity = {
  publicId: publicIdSchema,
  employmentType: z.enum(employmentTypes),
  workplaceArrangement: z.enum(workplaceArrangements),
  publishedAt: z.iso.datetime(),
};
export const careerJobSummarySchema = listContent.extend(publicIdentity);
export const careerJobDetailSchema = jobContentSchema.extend(publicIdentity).extend({
  description: z.string(),
});
const cursor = z
  .string()
  .max(1600)
  .regex(/^[A-Za-z0-9_-]+$/);
const pageShape = {
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.number().max(50))
    .optional()
    .transform((value) => value ?? 20),
  cursor: cursor.optional(),
};
export const jobListQuerySchema = z.strictObject({
  ...pageShape,
  q: line(120).transform(normalizeJobLabel).optional(),
  department: line(100).transform(normalizeJobLabel).optional(),
  status: z.enum(jobStatuses).optional(),
  employmentType: z.enum(employmentTypes).optional(),
  workplaceArrangement: z.enum(workplaceArrangements).optional(),
  sort: z.enum(['createdAt', 'title']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export const careerListQuerySchema = z.strictObject(pageShape);
export const jobListSchema = z.object({
  items: z.array(jobSummarySchema),
  nextCursor: cursor.nullable(),
});
const careerOrganization = z.object({ publicId: publicIdSchema, name: z.string() });
export const careerJobListSchema = z.object({
  organization: careerOrganization,
  items: z.array(careerJobSummarySchema),
  nextCursor: cursor.nullable(),
});
export const careerJobResponseSchema = z.object({
  organization: careerOrganization,
  job: careerJobDetailSchema,
});

export type JobContent = z.infer<typeof jobContentSchema>;
export type CreateJobInput = z.infer<typeof createJobInputSchema>;
export type UpdateJobInput = z.infer<typeof updateJobInputSchema>;
export type TransitionJobInput = z.infer<typeof transitionJobInputSchema>;
export type JobStatus = (typeof jobStatuses)[number];
export type JobListQuery = z.infer<typeof jobListQuerySchema>;
export type CareerListQuery = z.infer<typeof careerListQuerySchema>;
export type JobSummary = z.infer<typeof jobSummarySchema>;
export type JobDetail = z.infer<typeof jobDetailSchema>;
export type JobList = z.infer<typeof jobListSchema>;
export type CareerJobSummary = z.infer<typeof careerJobSummarySchema>;
export type CareerJobDetail = z.infer<typeof careerJobDetailSchema>;
export type CareerJobList = z.infer<typeof careerJobListSchema>;
export type CareerJobResponse = z.infer<typeof careerJobResponseSchema>;
