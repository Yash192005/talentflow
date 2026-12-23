import { Schema, type Connection } from 'mongoose';
import { recruitmentStages } from '@talentflow/shared';
const objectId = Schema.Types.ObjectId;
const opts = { bufferCommands: false, autoCreate: false, autoIndex: false } as const;
const candidate = new Schema(
  {
    organizationId: { type: objectId, required: true },
    fullName: { type: String, required: true },
    nameKey: { type: String, required: true },
    email: { type: String, required: true },
    emailKey: { type: String, required: true },
    phone: String,
    location: String,
    headline: String,
    linkedinUrl: String,
    portfolioUrl: String,
    version: { type: Number, required: true, default: 1 },
  },
  { ...opts, timestamps: true },
);
candidate.index({ organizationId: 1, emailKey: 1 }, { unique: true });
candidate.index({ organizationId: 1, nameKey: 1 });
candidate.index({ organizationId: 1, createdAt: -1, _id: -1 });
const snapshot = new Schema(
  {
    fullName: { type: String, required: true },
    email: { type: String, required: true },
    phone: String,
  },
  { _id: false },
);
const application = new Schema(
  {
    organizationId: { type: objectId, required: true },
    candidateId: { type: objectId, required: true },
    jobId: { type: objectId, required: true },
    resumeId: objectId,
    snapshot: { type: snapshot, required: true },
    source: { type: String, enum: ['PUBLIC', 'MANUAL'], required: true },
    status: { type: String, enum: recruitmentStages, default: 'SUBMITTED', required: true },
    coverLetter: String,
    noticeVersion: String,
    version: { type: Number, required: true, default: 1 },
  },
  { ...opts, timestamps: { createdAt: 'submittedAt', updatedAt: 'updatedAt' } as const },
);
application.index({ organizationId: 1, candidateId: 1, jobId: 1 }, { unique: true });
application.index({ organizationId: 1, submittedAt: -1, _id: -1 });
application.index({ organizationId: 1, jobId: 1, submittedAt: -1, _id: -1 });
application.index({ organizationId: 1, candidateId: 1, submittedAt: -1, _id: -1 });
application.index({ organizationId: 1, jobId: 1, status: 1, submittedAt: -1, _id: -1 });
const resume = new Schema(
  {
    organizationId: { type: objectId, required: true },
    applicationId: { type: objectId, required: true },
    key: { type: String, required: true, unique: true },
    size: { type: Number, required: true },
    mediaType: { type: String, enum: ['application/pdf'], required: true },
    storageClass: { type: String, enum: ['S3'] },
    expiresAt: Date,
    purgeRetryAt: Date,
  },
  { ...opts, timestamps: true },
);
resume.index({ organizationId: 1, applicationId: 1 }, { unique: true });
resume.index({ storageClass: 1, expiresAt: 1, _id: 1 });
const stageEvent = new Schema(
  {
    organizationId: { type: objectId, required: true },
    applicationId: { type: objectId, required: true },
    actorId: { type: objectId, required: true },
    from: { type: String, enum: recruitmentStages, required: true },
    to: { type: String, enum: recruitmentStages, required: true },
    reason: String,
    applicationVersion: { type: Number, required: true },
    createdAt: { type: Date, required: true },
  },
  opts,
);
stageEvent.index({ organizationId: 1, applicationId: 1, createdAt: -1, _id: -1 });
stageEvent.index({ organizationId: 1, applicationId: 1, applicationVersion: 1 }, { unique: true });
stageEvent.index({ organizationId: 1, to: 1, createdAt: 1, applicationId: 1 });
stageEvent.index({ organizationId: 1, applicationId: 1, to: 1, createdAt: 1 });

const note = new Schema(
  {
    organizationId: { type: objectId, required: true },
    applicationId: { type: objectId, required: true },
    authorId: { type: objectId, required: true },
    body: { type: String, required: true },
    version: { type: Number, required: true, default: 1 },
  },
  { ...opts, timestamps: true },
);
note.index({ organizationId: 1, applicationId: 1, createdAt: -1, _id: -1 });

export function candidateModels(connection: Connection) {
  const Candidate = connection.model('Candidate', candidate);
  const Application = connection.model('Application', application);
  const Resume = connection.model('Resume', resume);
  const StageEvent = connection.model('ApplicationStageEvent', stageEvent);
  const Note = connection.model('RecruiterNote', note);
  return {
    Candidate,
    Application,
    Resume,
    StageEvent,
    Note,
    async ensureIndexes() {
      await Promise.all([
        Candidate.createCollection(),
        Application.createCollection(),
        Resume.createCollection(),
        StageEvent.createCollection(),
        Note.createCollection(),
      ]);
      await Promise.all([
        Candidate.createIndexes(),
        Application.createIndexes(),
        Resume.createIndexes(),
        StageEvent.createIndexes(),
        Note.createIndexes(),
      ]);
    },
  };
}
export type CandidateModels = ReturnType<typeof candidateModels>;
