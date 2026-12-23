import { z } from 'zod';
import { organizationIdSchema as id } from './organizations.js';

export const interviewTypes = ['VIDEO', 'PHONE', 'ONSITE'] as const;
export const interviewStatuses = ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;
export const interviewEvents = [
  'SCHEDULED',
  'RESCHEDULED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
] as const;
export const feedbackCriteria = ['ROLE_SKILLS', 'WORK_SAMPLE', 'JOB_RELATED_REASONING'] as const;
export const feedbackObservations = [
  'NOT_ASSESSED',
  'EVIDENCE_OBSERVED',
  'EVIDENCE_INCOMPLETE',
] as const;
const status = z.enum(interviewStatuses);
const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const round = z.number().int().min(1).max(20);
const time = z.iso.datetime();
const plain = (length: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(length)
    .refine((value) => !/[<>\p{Cc}]/u.test(value.replace(/[\r\n\t]/g, '')));
export const interviewZone = z
  .string()
  .max(100)
  .refine((value) => {
    if (!/^(?:UTC|[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+)+)$/.test(value)) return false;
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Choose a valid IANA time zone.');
const link = z
  .string()
  .trim()
  .max(500)
  .url({ protocol: /^https$/ })
  .regex(/^https:\/\/[^/@\\\s<>]+(?:[/?#][^\\\s<>]*)?$/i);
const people = z
  .array(id)
  .min(1)
  .max(8)
  .refine((ids) => new Set(ids).size === ids.length);
const schedule = z.strictObject({
  type: z.enum(interviewTypes),
  startAt: time,
  endAt: time,
  timeZone: interviewZone,
  interviewerIds: people,
  location: plain(160).nullable(),
  meetingLink: link.nullable(),
});
function validSchedule(value: z.infer<typeof schedule>) {
  const duration = Date.parse(value.endAt) - Date.parse(value.startAt);
  return (
    duration >= 300_000 &&
    duration <= 28_800_000 &&
    (value.type === 'VIDEO'
      ? value.location === null && !!value.meetingLink
      : value.meetingLink === null && (value.type === 'PHONE' || !!value.location))
  );
}
export const interviewCreate = schedule.extend({ applicationId: id, round }).refine(validSchedule, {
  message: 'Use a 5-minute to 8-hour interval and the location or link appropriate for the type.',
});
export const interviewReschedule = schedule.extend({ version }).refine(validSchedule, {
  message: 'Use a 5-minute to 8-hour interval and the location or link appropriate for the type.',
});
export const interviewTransition = z.discriminatedUnion('status', [
  z.strictObject({ version, status: z.literal('CANCELLED'), reason: plain(400) }),
  z.strictObject({ version, status: z.enum(['COMPLETED', 'NO_SHOW']) }),
]);
const page = {
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.number().max(50))
    .optional()
    .transform((value) => value ?? 20),
  cursor: z
    .string()
    .max(1600)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
};
export const interviewPageQuery = z.strictObject(page);
export const interviewCalendarQuery = interviewPageQuery
  .extend({
    from: time,
    to: time,
    status: status.optional(),
  })
  .refine(
    ({ from, to }) =>
      Date.parse(to) > Date.parse(from) && Date.parse(to) - Date.parse(from) <= 32 * 86_400_000,
    { message: 'Choose a calendar window of up to 32 days.' },
  );

const participant = z.strictObject({ id, name: z.string().min(1).max(120) });
export const interviewView = schedule.extend({
  id,
  organizationId: id,
  applicationId: id,
  jobId: id,
  candidateName: z.string().min(1).max(120),
  jobTitle: z.string().min(1).max(120),
  round,
  status,
  version,
  interviewers: z.array(participant).max(8),
  createdAt: time,
  updatedAt: time,
});
const snapshot = schedule.pick({ startAt: true, endAt: true, timeZone: true });
export const interviewHistoryView = z.strictObject({
  id,
  interviewId: id,
  action: z.enum(interviewEvents),
  actorId: id,
  actorName: z.string().min(1).max(120),
  at: time,
  version,
  previous: snapshot.nullable(),
  next: snapshot.nullable(),
  reason: plain(400).nullable(),
});
const feedbackFields = {
  criteria: z.record(z.enum(feedbackCriteria), z.enum(feedbackObservations)),
  observations: plain(3000),
};
export const interviewFeedbackInput = z.strictObject(feedbackFields);
export const interviewFeedbackEdit = interviewFeedbackInput.extend({ version });
export const interviewFeedbackView = interviewFeedbackInput.extend({
  id,
  interviewId: id,
  authorId: id,
  authorName: z.string().min(1).max(120),
  version,
  createdAt: time,
  updatedAt: time,
});
const nextCursor = page.cursor.unwrap().nullable();
export const interviewList = z.strictObject({ items: z.array(interviewView), nextCursor });
export const interviewHistoryList = z.strictObject({
  items: z.array(interviewHistoryView),
  nextCursor,
});
export const interviewFeedbackList = z.strictObject({
  items: z.array(interviewFeedbackView),
  nextCursor,
});
export const eligibleInterviewerList = z.strictObject({ items: z.array(participant), nextCursor });

export type Interview = z.infer<typeof interviewView>;
export type InterviewCreate = z.infer<typeof interviewCreate>;
export type InterviewReschedule = z.infer<typeof interviewReschedule>;
export type InterviewTransition = z.infer<typeof interviewTransition>;
export type InterviewCalendar = z.infer<typeof interviewCalendarQuery>;
export type InterviewPage = z.infer<typeof interviewPageQuery>;
export type InterviewFeedback = z.infer<typeof interviewFeedbackView>;
export type FeedbackInput = z.infer<typeof interviewFeedbackInput>;
export type Interviewer = z.infer<typeof participant>;
