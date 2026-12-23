import { Schema, type Connection, type Types } from 'mongoose';
import {
  employmentTypes,
  jobStatuses,
  salaryPeriods,
  workplaceArrangements,
  type JobContent,
  type JobStatus,
} from '@talentflow/shared';

export interface JobRecord {
  organizationId: Types.ObjectId;
  publicId: string;
  content: JobContent;
  titleKey: string;
  departmentKey: string | null;
  status: JobStatus;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
  publishedAt: Date | null;
  closedAt: Date | null;
  version: number;
}

const experience = new Schema({ minYears: Number, maxYears: Number }, { _id: false });
const salary = new Schema(
  {
    min: { type: Number, required: true },
    max: { type: Number, required: true },
    currency: { type: String, required: true },
    period: { type: String, enum: salaryPeriods, required: true },
  },
  { _id: false },
);
const content = new Schema<JobContent>(
  {
    title: { type: String, required: true },
    department: { type: String, default: null },
    summary: { type: String, default: null },
    description: { type: String, default: null },
    responsibilities: [String],
    qualifications: [String],
    requiredSkills: [String],
    preferredSkills: [String],
    employmentType: { type: String, enum: employmentTypes, default: null },
    workplaceArrangement: { type: String, enum: workplaceArrangements, default: null },
    location: { type: String, default: null },
    experience: { type: experience, default: null },
    salary: { type: salary, default: null },
    openings: { type: Number, default: null },
  },
  { _id: false },
);

const jobSchema = new Schema<JobRecord>(
  {
    organizationId: {
      type: Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      immutable: true,
    },
    publicId: { type: String, required: true, immutable: true },
    content: { type: content, required: true },
    titleKey: { type: String, required: true },
    departmentKey: { type: String, default: null },
    status: { type: String, enum: jobStatuses, required: true, default: 'DRAFT' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    publishedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    version: { type: Number, required: true, default: 1 },
  },
  {
    timestamps: true,
    versionKey: false,
    bufferCommands: false,
    autoCreate: false,
    autoIndex: false,
  },
);

jobSchema.index({ organizationId: 1, createdAt: -1, _id: -1 });
jobSchema.index({ organizationId: 1, status: 1, createdAt: -1, _id: -1 });
jobSchema.index({ organizationId: 1, titleKey: 1, _id: 1 });
jobSchema.index({ organizationId: 1, publicId: 1 }, { unique: true });
jobSchema.index({ organizationId: 1, status: 1, publishedAt: -1, publicId: -1 });
const receipt = new Schema(
  {
    organizationId: { type: Schema.Types.ObjectId, required: true },
    actorId: { type: Schema.Types.ObjectId, required: true },
    key: { type: String, required: true },
    digest: { type: String, required: true },
    jobId: { type: Schema.Types.ObjectId, required: true },
    expiresAt: { type: Date, required: true },
  },
  { autoCreate: false, autoIndex: false, bufferCommands: false },
);
receipt.index({ organizationId: 1, actorId: 1, key: 1 }, { unique: true });
receipt.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export function jobModels(connection: Connection) {
  const Job = connection.model('Job', jobSchema);
  const JobCreateReceipt = connection.model('JobCreateReceipt', receipt);
  return {
    Job,
    JobCreateReceipt,
    async ensureIndexes() {
      await Job.createCollection();
      await Job.createIndexes();
      await JobCreateReceipt.createCollection();
      await JobCreateReceipt.createIndexes();
    },
  };
}
export type JobModels = ReturnType<typeof jobModels>;
