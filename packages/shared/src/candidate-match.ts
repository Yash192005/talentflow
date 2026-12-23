import { z } from 'zod';
import { organizationIdSchema as id } from './organizations.js';

export const matchGroups = [
  'requiredSkills',
  'preferredSkills',
  'experience',
  'qualifications',
] as const;
export const matchStatuses = ['EVIDENCED', 'NOT_EVIDENCED', 'UNCERTAIN'] as const;
export const matchReasons = [
  'SOURCE_MATCH',
  'NO_SOURCE',
  'AMBIGUOUS_SOURCE',
  'MANUAL_REQUIREMENT',
  'DOCUMENTED_MONTHS',
  'PARTIAL_DATES',
  'INSUFFICIENT_MONTHS',
] as const;
const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const count = z.number().int().min(0).max(24);
const group = z.enum(matchGroups);
export const matchCoverage = z.record(
  group,
  z.strictObject({
    evidenced: count,
    notEvidenced: count,
    uncertain: count,
  }),
);
const evidence = z.strictObject({
  page: z.number().int().min(1).max(20),
  text: z.string().min(1).max(120),
});
const requirement = z.strictObject({
  key: z.string().regex(/^[a-zA-Z]+-\d+$/),
  group,
  label: z.string().min(1).max(120),
  status: z.enum(matchStatuses),
  reason: z.enum(matchReasons),
  evidence: z.array(evidence).max(10),
  months: z.number().int().min(0).optional(),
  minimumMonths: z.number().int().min(1).max(960).optional(),
});
export const matchOutput = z.strictObject({
  coverage: matchCoverage,
  requirements: z.array(requirement).max(64),
});
export const matchInput = z.strictObject({
  jobVersion: version,
  resumeId: id,
  analysisId: id,
  evidenceDigest: z.string().regex(/^[a-f0-9]{64}$/),
  algorithmVersion: version,
  jobId: id,
});
export const matchReviewInput = matchInput.extend({ matchId: id, revision: version });
const saved = matchOutput.extend({
  id,
  revision: version,
  createdAt: z.iso.datetime(),
  reviewed: z.strictObject({ by: id, at: z.iso.datetime() }).nullable(),
});
export const candidateMatchView = z.strictObject({
  applicationId: id,
  status: z.enum(['NEEDS_ANALYSIS', 'READY', 'CURRENT', 'STALE']),
  input: matchInput.nullable(),
  result: saved.nullable(),
});
export type MatchGroup = z.infer<typeof group>;
export type MatchRequirement = z.infer<typeof requirement>;
export type MatchEvidence = z.infer<typeof evidence>;
export type MatchOutput = z.infer<typeof matchOutput>;
export type MatchCoverage = z.infer<typeof matchCoverage>;
export type MatchInput = z.infer<typeof matchInput>;
export type CandidateMatchView = z.infer<typeof candidateMatchView>;
