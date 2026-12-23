import { Schema, type Connection } from 'mongoose';

const id = Schema.Types.ObjectId;
const match = new Schema(
  {
    organizationId: { type: id, required: true },
    applicationId: { type: id, required: true },
    jobId: { type: id, required: true },
    jobVersion: { type: Number, required: true },
    resumeId: { type: id, required: true },
    analysisId: { type: id, required: true },
    evidenceDigest: { type: String, required: true },
    algorithmVersion: { type: Number, required: true },
    output: { type: Schema.Types.Mixed, required: true },
    revision: { type: Number, required: true, default: 1 },
    reviewedBy: id,
    reviewedAt: Date,
  },
  { bufferCommands: false, autoCreate: false, autoIndex: false, timestamps: true },
);
match.index(
  {
    organizationId: 1,
    applicationId: 1,
    jobId: 1,
    jobVersion: 1,
    resumeId: 1,
    analysisId: 1,
    evidenceDigest: 1,
    algorithmVersion: 1,
  },
  { unique: true },
);
match.index({ organizationId: 1, jobId: 1, jobVersion: 1, algorithmVersion: 1, applicationId: 1 });

export const candidateMatchModel = (connection: Connection) =>
  connection.model('CandidateMatch', match);
