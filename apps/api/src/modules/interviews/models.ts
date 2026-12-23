import { Schema, type Connection } from 'mongoose';
import { interviewTypes, interviewStatuses, interviewEvents } from '@talentflow/shared';

const objectId = Schema.Types.ObjectId;
const options = { bufferCommands: false, autoCreate: false, autoIndex: false } as const;
const relation = { type: objectId, required: true };
const period = {
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true },
  timeZone: { type: String, required: true },
};
const interview = new Schema(
  {
    organizationId: relation,
    applicationId: relation,
    jobId: relation,
    round: { type: Number, required: true },
    version: { type: Number, required: true, default: 1 },
    status: { type: String, enum: interviewStatuses, required: true },
    type: { type: String, enum: interviewTypes, required: true },
    ...period,
    interviewerIds: { type: [objectId], required: true },
    location: { type: String, default: null },
    meetingLink: { type: String, default: null },
  },
  { ...options, timestamps: true },
);
interview.index({ organizationId: 1, applicationId: 1, round: 1 }, { unique: true });
interview.index({ organizationId: 1, applicationId: 1, startAt: -1, _id: -1 });
interview.index({ organizationId: 1, startAt: 1, _id: 1 });
interview.index({ organizationId: 1, status: 1, startAt: 1, _id: 1 });
interview.index({ organizationId: 1, status: 1, interviewerIds: 1, startAt: 1, endAt: 1 });
interview.index({ organizationId: 1, jobId: 1, status: 1, startAt: 1, _id: 1 });

const snapshot = new Schema(period, { _id: false });
const history = new Schema(
  {
    organizationId: relation,
    interviewId: relation,
    actorId: relation,
    actorName: { type: String, required: true },
    version: { type: Number, required: true },
    action: { type: String, enum: interviewEvents, required: true },
    at: { type: Date, required: true },
    previous: { type: snapshot, default: null },
    next: { type: snapshot, default: null },
    reason: { type: String, default: null },
  },
  options,
);
history.index({ organizationId: 1, interviewId: 1, version: 1 }, { unique: true });
history.index({ organizationId: 1, interviewId: 1, at: -1, _id: -1 });
const feedback = new Schema(
  {
    organizationId: relation,
    interviewId: relation,
    authorId: relation,
    authorName: { type: String, required: true },
    criteria: { type: Schema.Types.Mixed, required: true },
    observations: { type: String, required: true },
    version: { type: Number, required: true, default: 1 },
  },
  { ...options, timestamps: true },
);
feedback.index({ organizationId: 1, interviewId: 1, authorId: 1 }, { unique: true });
feedback.index({ organizationId: 1, interviewId: 1, createdAt: -1, _id: -1 });

export function interviewModels(connection: Connection) {
  const Interview = connection.model('Interview', interview);
  const InterviewEvent = connection.model('InterviewEvent', history);
  const InterviewFeedback = connection.model('InterviewFeedback', feedback);
  return {
    Interview,
    InterviewEvent,
    InterviewFeedback,
    async ensureIndexes() {
      await Promise.all([
        Interview.createCollection(),
        InterviewEvent.createCollection(),
        InterviewFeedback.createCollection(),
      ]);
      await Promise.all([
        Interview.createIndexes(),
        InterviewEvent.createIndexes(),
        InterviewFeedback.createIndexes(),
      ]);
    },
  };
}
export type InterviewModels = ReturnType<typeof interviewModels>;
