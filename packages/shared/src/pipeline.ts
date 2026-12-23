import { z } from 'zod';
import { organizationIdSchema as id } from './organizations.js';

export const recruitmentStages = [
  'SUBMITTED',
  'SCREENING',
  'SHORTLISTED',
  'INTERVIEW',
  'OFFER',
  'HIRED',
  'REJECTED',
  'WITHDRAWN',
] as const;
export const recruitmentStageSchema = z.enum(recruitmentStages);
export type RecruitmentStage = z.infer<typeof recruitmentStageSchema>;
export const terminalRecruitmentStages: readonly RecruitmentStage[] = [
  'HIRED',
  'REJECTED',
  'WITHDRAWN',
];

const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const plain = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !/[<>\p{Cc}]/u.test(value.replace(/[\r\n\t]/g, '')));
const reason = plain(500);
const note = plain(2000);
const iso = z.iso.datetime();
const cursor = z
  .string()
  .max(1600)
  .regex(/^[A-Za-z0-9_-]+$/);
const page = {
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.number().max(50))
    .optional()
    .transform((value) => value ?? 20),
  cursor: cursor.optional(),
};
export const pipelinePageQuery = z.strictObject(page);
export const pipelineListQuery = pipelinePageQuery.extend({
  status: recruitmentStageSchema.optional(),
});
export const stageTransitionInput = z.strictObject({
  status: recruitmentStageSchema,
  version,
  reason: reason.optional(),
});
export const noteCreateInput = z.strictObject({ body: note });
export const noteUpdateInput = noteCreateInput.extend({ version });
export const stageEventView = z.strictObject({
  id,
  applicationId: id,
  actorId: id,
  from: recruitmentStageSchema,
  to: recruitmentStageSchema,
  reason: reason.nullable(),
  applicationVersion: version,
  createdAt: iso,
});
export const recruiterNoteView = z.strictObject({
  id,
  applicationId: id,
  authorId: id,
  body: note,
  version,
  createdAt: iso,
  updatedAt: iso,
});
export const stageHistoryView = z.strictObject({
  items: z.array(stageEventView),
  nextCursor: cursor.nullable(),
});
export const recruiterNotesView = z.strictObject({
  items: z.array(recruiterNoteView),
  nextCursor: cursor.nullable(),
});
export const stageCountsView = z.record(recruitmentStageSchema, z.number().int().nonnegative());
export const pipelineApplicationView = z.strictObject({
  id,
  candidateId: id,
  jobId: id,
  source: z.enum(['PUBLIC', 'MANUAL']),
  status: recruitmentStageSchema,
  submittedAt: iso,
  updatedAt: iso,
  version,
});
export const jobPipelineView = z.strictObject({
  items: z.array(pipelineApplicationView),
  nextCursor: cursor.nullable(),
  counts: stageCountsView,
});
export const stageTransitionView = z.strictObject({
  application: pipelineApplicationView,
  event: stageEventView,
});
export type StageTransitionInput = z.infer<typeof stageTransitionInput>;
export type PipelineListQuery = z.infer<typeof pipelineListQuery>;
export type PipelinePageQuery = z.infer<typeof pipelinePageQuery>;
export type NoteCreateInput = z.infer<typeof noteCreateInput>;
export type NoteUpdateInput = z.infer<typeof noteUpdateInput>;
