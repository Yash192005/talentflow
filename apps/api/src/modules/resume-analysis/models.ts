import { Schema, type Connection } from 'mongoose';
import { resumeAnalysisErrors, resumeAnalysisStatuses } from '@talentflow/shared';
import { candidateMatchModel } from '../candidate-match/model.js';

const oid = Schema.Types.ObjectId;
const opts = { bufferCommands: false, autoCreate: false, autoIndex: false } as const;
const job = new Schema(
  {
    organizationId: { type: oid, required: true },
    applicationId: { type: oid, required: true },
    resumeId: { type: oid, required: true },
    engineVersion: { type: Number, required: true },
    revision: { type: Number, required: true, default: 1 },
    status: { type: String, enum: resumeAnalysisStatuses, required: true },
    attempts: { type: Number, required: true, default: 0 },
    manualRetries: { type: Number, required: true, default: 0 },
    availableAt: { type: Date, required: true },
    leaseUntil: Date,
    leaseToken: String,
    result: Schema.Types.Mixed,
    error: { type: String, enum: resumeAnalysisErrors },
    reviewedBy: oid,
    reviewedAt: Date,
  },
  { ...opts, timestamps: true },
);
job.index({ organizationId: 1, applicationId: 1, resumeId: 1, engineVersion: 1 }, { unique: true });
job.index({ status: 1, availableAt: 1, _id: 1 });
job.index({ status: 1, leaseUntil: 1, _id: 1 });
const quota = new Schema(
  {
    _id: { type: String, required: true },
    requests: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
  },
  opts,
);
quota.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export function analysisModels(connection: Connection) {
  const AnalysisJob = connection.model('ResumeAnalysisJob', job);
  const AnalysisQuota = connection.model('ResumeAnalysisQuota', quota);
  const CandidateMatch = candidateMatchModel(connection);
  return {
    AnalysisJob,
    AnalysisQuota,
    CandidateMatch,
    async ensureIndexes() {
      await Promise.all([
        AnalysisJob.createCollection(),
        AnalysisQuota.createCollection(),
        CandidateMatch.createCollection(),
      ]);
      await Promise.all([
        AnalysisJob.createIndexes(),
        AnalysisQuota.createIndexes(),
        CandidateMatch.createIndexes(),
      ]);
    },
  };
}
export type AnalysisModels = ReturnType<typeof analysisModels>;
