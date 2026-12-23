import { z } from 'zod';
import { organizationIdSchema as id } from './organizations.js';

const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const resumeAnalysisSections = [
  'headline',
  'skills',
  'experience',
  'education',
  'certifications',
  'projects',
  'summary',
] as const;
export const resumeAnalysisStatuses = [
  'QUEUED',
  'PROCESSING',
  'SUCCEEDED',
  'FAILED',
  'SUPERSEDED',
] as const;
export const resumeAnalysisErrors = [
  'PDF_INVALID',
  'PDF_ENCRYPTED',
  'PDF_NO_TEXT',
  'PDF_LIMIT',
  'PDF_TIMEOUT',
  'STORAGE_UNAVAILABLE',
  'PROVIDER_UNAVAILABLE',
  'PROVIDER_INVALID',
  'PROVIDER_LIMIT',
  'SYNTHETIC_REQUIRED',
  'LEASE_EXHAUSTED',
] as const;
export type ResumeAnalysisError = (typeof resumeAnalysisErrors)[number];
export const resumeAnalysisAction = z.strictObject({ resumeId: id });
export const resumeAnalysisVersionAction = resumeAnalysisAction.extend({ revision: version });
const evidence = z.strictObject({
  page: z.number().int().min(1).max(20),
  text: z.string().min(1).max(300),
});
const excerpts = z.array(evidence).min(1).max(10).nullable();
export const resumeAnalysisResult = z.strictObject({
  headline: evidence.nullable(),
  skills: excerpts,
  experience: excerpts,
  education: excerpts,
  certifications: excerpts,
  projects: excerpts,
  summary: excerpts,
});
export type ResumeAnalysisResult = z.infer<typeof resumeAnalysisResult>;
export const resumeAnalysisView = z.strictObject({
  applicationId: id,
  resumeId: id,
  job: z
    .strictObject({
      status: z.enum(resumeAnalysisStatuses),
      revision: version,
      engineVersion: version,
      updatedAt: z.iso.datetime(),
      result: resumeAnalysisResult.nullable(),
      error: z.enum(resumeAnalysisErrors).nullable(),
      canRetry: z.boolean(),
      reviewed: z.strictObject({ by: id, at: z.iso.datetime() }).nullable(),
    })
    .nullable(),
});
export type ResumeAnalysisView = z.infer<typeof resumeAnalysisView>;
