import { createHash } from 'node:crypto';
import argon2 from 'argon2';
import { Types, type Connection } from 'mongoose';
import { jobContentSchema, normalizeJobLabel, type RecruitmentStage } from '@talentflow/shared';
import { authModels } from '../auth/models.js';
import { hashPassword } from '../auth/service.js';
import { candidateModels } from '../candidates/models.js';
import type { ResumeStorage } from '../candidates/storage.js';
import { interviewModels } from '../interviews/models.js';
import { jobModels } from '../jobs/models.js';
import { organizationModels } from '../organizations/models.js';
import { analysisEngineVersion } from '../resume-analysis/config.js';
import { analysisModels } from '../resume-analysis/models.js';
import { sharedAbuse } from '../operations/abuse.js';
import { portfolioEmail } from './config.js';
import { syntheticResume } from './synthetic-resume.js';

const id = (n: number) => new Types.ObjectId('706f7274666f6c69' + n.toString(16).padStart(8, '0'));
const org = id(1);
const reviewer = id(2);
const roleHistory: RecruitmentStage[][] = [
  ['SUBMITTED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW'],
  ['SUBMITTED', 'SCREENING'],
  ['SUBMITTED', 'SCREENING', 'SHORTLISTED', 'INTERVIEW', 'OFFER', 'HIRED'],
  ['SUBMITTED', 'SCREENING', 'REJECTED'],
  ['SUBMITTED', 'WITHDRAWN'],
  ['SUBMITTED'],
];
const people = [
  'Avery Demo',
  'Jordan Demo',
  'Morgan Demo',
  'Casey Demo',
  'Quinn Demo',
  'Taylor Demo',
];
const listings = [
  ['Platform Engineer', 'Engineering', 'PUBLISHED'],
  ['Product Designer', 'Design', 'PUBLISHED'],
  ['Research Coordinator', 'Research', 'DRAFT'],
] as const;

export function portfolioAbuse(connection: Connection, password: string) {
  return sharedAbuse(
    connection,
    createHash('sha256')
      .update('portfolio-throttle:' + password)
      .digest('hex'),
  );
}

export async function seedPortfolio(
  connection: Connection,
  storage: ResumeStorage,
  password: string,
) {
  if (connection.name !== 'talentflow_portfolio_demo')
    throw new Error('Unexpected portfolio database.');
  const auth = authModels(connection);
  const workspace = organizationModels(connection);
  const recruitment = candidateModels(connection);
  const interviews = interviewModels(connection);
  const analysis = analysisModels(connection);
  const jobs = jobModels(connection);
  await Promise.all([
    auth.ensureIndexes(),
    workspace.ensureIndexes(),
    recruitment.ensureIndexes(),
    interviews.ensureIndexes(),
    analysis.ensureIndexes(),
    jobs.ensureIndexes(),
    portfolioAbuse(connection, password).ensureIndexes(),
  ]);
  const now = new Date();
  const day = 86_400_000;
  const date = (offset: number) => new Date(now.getTime() + day * offset);

  if (await auth.User.exists({ _id: { $ne: reviewer } }).maxTimeMS(2000))
    throw new Error('Unexpected accounts in the portfolio database.');
  const current = await auth.User.findById(reviewer).select('+passwordHash').maxTimeMS(2000).lean();
  if (current && (current.email !== portfolioEmail || current.status !== 'active'))
    throw new Error('Unexpected portfolio reviewer identity.');
  if (!current)
    await auth.User.create({
      _id: reviewer,
      email: portfolioEmail,
      fullName: 'Portfolio Reviewer',
      emailVerifiedAt: now,
      passwordHash: await hashPassword(password),
    });
  else if (!(await argon2.verify(current.passwordHash, password)))
    await auth.User.updateOne(
      { _id: reviewer },
      {
        $set: { passwordHash: await hashPassword(password) },
        $inc: { credentialVersion: 1 },
      },
      { maxTimeMS: 2000 },
    );

  await workspace.Organization.updateOne(
    { _id: org },
    { $setOnInsert: { name: 'Talewood Studio · Synthetic' } },
    { upsert: true },
  );
  await workspace.Membership.updateOne(
    { _id: id(3) },
    {
      $setOnInsert: { organizationId: org, userId: reviewer, joinedAt: now, role: 'OWNER' },
    },
    { upsert: true },
  );
  for (const [i, [title, department, status]] of listings.entries()) {
    const content = jobContentSchema.parse({
      title,
      department,
      summary: 'A fictional role for the TalentFlow portfolio.',
      description: 'Work with the team on practical projects in a fictional organization.',
      responsibilities: ['Collaborate on clearly scoped work.'],
      qualifications: [],
      requiredSkills: i === 0 ? ['TypeScript', 'MongoDB'] : [],
      preferredSkills: i === 0 ? ['Docker'] : [],
      employmentType: 'FULL_TIME',
      workplaceArrangement: 'HYBRID',
      location: 'Demo District',
      experience: null,
      salary: null,
      openings: 1,
    });
    await jobs.Job.updateOne(
      { _id: id(10 + i) },
      {
        $setOnInsert: {
          organizationId: org,
          publicId: '706f7274-666f-4c69-8000-00000000000' + i,
          titleKey: normalizeJobLabel(title),
          departmentKey: normalizeJobLabel(department),
          status,
          content,
          createdBy: reviewer,
          updatedBy: reviewer,
          publishedAt: status === 'PUBLISHED' ? date(-16) : null,
        },
      },
      { upsert: true },
    );
  }
  for (const [i, fullName] of people.entries()) {
    const email = 'sample-' + (i + 1) + '@talentflow.example.invalid';
    const cid = id(20 + i);
    const app = id(30 + i);
    const jobId = id(i < 4 ? 10 : 11);
    const stages = roleHistory[i]!;
    const submittedAt = date(-15 + i);
    const resumeId = id(40);
    await recruitment.Candidate.updateOne(
      { _id: cid },
      {
        $setOnInsert: {
          organizationId: org,
          fullName,
          nameKey: normalizeJobLabel(fullName),
          email,
          emailKey: email,
          headline: i < 4 ? 'Platform engineering' : 'Product design',
        },
      },
      { upsert: true },
    );
    if (i === 0 && !(await recruitment.Resume.exists({ _id: resumeId }))) {
      const pdf = syntheticResume();
      const key = await storage.put(pdf);
      await recruitment.Resume.create({
        _id: resumeId,
        organizationId: org,
        applicationId: app,
        mediaType: 'application/pdf',
        key,
        size: pdf.length,
      });
    }
    await recruitment.Application.updateOne(
      { _id: app },
      {
        $setOnInsert: {
          organizationId: org,
          candidateId: cid,
          jobId,
          status: stages.at(-1),
          snapshot: { fullName, email },
          source: i % 2 ? 'MANUAL' : 'PUBLIC',
          version: stages.length,
          submittedAt,
          updatedAt: date(-15 + i + stages.length - 1),
          ...(i === 0 ? { resumeId } : {}),
        },
      },
      { upsert: true, timestamps: false },
    );
    for (const [stageIndex, to] of stages.slice(1).entries()) {
      await recruitment.StageEvent.updateOne(
        { _id: id(100 + i * 8 + stageIndex) },
        {
          $setOnInsert: {
            organizationId: org,
            applicationId: app,
            actorId: reviewer,
            from: stages[stageIndex],
            to,
            applicationVersion: stageIndex + 2,
            createdAt: date(-14 + i + stageIndex),
            ...(['WITHDRAWN', 'REJECTED'].includes(to)
              ? { reason: 'Synthetic example disposition.' }
              : {}),
          },
        },
        { upsert: true },
      );
    }
  }
  await recruitment.Note.updateOne(
    { _id: id(41) },
    {
      $setOnInsert: {
        organizationId: org,
        applicationId: id(30),
        authorId: reviewer,
        body: 'Discuss the fictional event processor in the portfolio work sample.',
      },
    },
    { upsert: true },
  );
  const startAt = date(1);
  startAt.setUTCHours(11, 0, 0, 0);
  const endAt = new Date(startAt.getTime() + 45 * 60_000);
  await interviews.Interview.updateOne(
    { _id: id(42) },
    {
      $setOnInsert: {
        organizationId: org,
        applicationId: id(30),
        jobId: id(10),
        round: 1,
        status: 'SCHEDULED',
        type: 'ONSITE',
        location: 'Fictional studio',
        startAt,
        endAt,
        timeZone: 'UTC',
        interviewerIds: [reviewer],
      },
    },
    { upsert: true },
  );
  await interviews.InterviewEvent.updateOne(
    { _id: id(43) },
    {
      $setOnInsert: {
        organizationId: org,
        interviewId: id(42),
        actorId: reviewer,
        actorName: 'Portfolio Reviewer',
        version: 1,
        action: 'SCHEDULED',
        at: now,
        next: { startAt, endAt, timeZone: 'UTC' },
      },
    },
    { upsert: true },
  );
  await analysis.AnalysisJob.updateOne(
    { _id: id(44) },
    {
      $setOnInsert: {
        organizationId: org,
        applicationId: id(30),
        resumeId: id(40),
        status: 'QUEUED',
        engineVersion: analysisEngineVersion,
        availableAt: now,
      },
    },
    { upsert: true },
  );
}
