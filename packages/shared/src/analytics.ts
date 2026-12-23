import { z } from 'zod';
import { organizationIdSchema as id } from './organizations.js';
import { interviewTypes, interviewZone } from './interviews.js';
import { recruitmentStageSchema } from './pipeline.js';

export const analyticsDayMs = 86_400_000;
export const analyticsMaxDays = 93;
export const analyticsFunnel = [
  'SUBMITTED',
  'SCREENING',
  'SHORTLISTED',
  'INTERVIEW',
  'OFFER',
  'HIRED',
] as const;
const date = z.iso.date();
const count = z.number().int().nonnegative();
const average = z.number().nonnegative().nullable();
export const analyticsQuery = z
  .strictObject({
    from: date,
    to: date,
    timeZone: interviewZone,
    jobId: id.optional(),
  })
  .refine(
    ({ from, to }) => {
      const days = (Date.parse(to) - Date.parse(from)) / analyticsDayMs;
      return days >= 0 && days < analyticsMaxDays;
    },
    { message: 'Choose an inclusive date range of up to 93 days.', path: ['to'] },
  );
const stageCounts = z.record(recruitmentStageSchema, count);
const conversion = z.strictObject({
  from: recruitmentStageSchema,
  to: recruitmentStageSchema,
  eligible: count,
  advanced: count,
  rate: z.number().min(0).max(1).nullable(),
});
export const analyticsView = z.strictObject({
  organizationId: id,
  jobId: id.nullable(),
  asOf: z.iso.datetime(),
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
  timeZone: interviewZone,
  from: date,
  to: date,
  kpis: z.strictObject({
    activeJobs: count,
    applications: count,
    interviews: count,
    hires: count,
    averageDaysToHire: average,
    timedHires: count,
  }),
  trend: z.array(z.strictObject({ date, applications: count, hires: count })).max(analyticsMaxDays),
  currentStages: stageCounts,
  reachedStages: stageCounts,
  conversion: z.array(conversion).length(analyticsFunnel.length - 1),
  source: z.strictObject({ PUBLIC: count, MANUAL: count }),
  hiredWithoutHistoryInWindow: count,
  upcoming: z
    .array(
      z.strictObject({
        id,
        jobId: id,
        title: z.string(),
        type: z.enum(interviewTypes),
        startAt: z.iso.datetime(),
        endAt: z.iso.datetime(),
      }),
    )
    .max(6),
  jobCount: count,
  jobs: z
    .array(
      z.strictObject({
        id,
        title: z.string(),
        applications: count,
        interviews: count,
        hires: count,
        averageDaysToHire: average,
        timedHires: count,
      }),
    )
    .max(20),
});
export type AnalyticsQuery = z.infer<typeof analyticsQuery>;
export type Analytics = z.infer<typeof analyticsView>;
