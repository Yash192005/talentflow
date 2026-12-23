import { Types } from 'mongoose';
import {
  analyticsDayMs,
  analyticsFunnel,
  analyticsView,
  plusDays,
  recruitmentStages,
  startOfDate,
  wallMinute,
  type AnalyticsQuery,
  type Interview,
  type RecruitmentStage,
} from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';
import type { CandidateModels } from '../candidates/models.js';
import type { InterviewModels } from '../interviews/models.js';
import type { JobModels } from '../jobs/models.js';
import { requirePermission } from '../organizations/policy.js';
import type { TenantContext, TenantScope } from '../organizations/scope.js';
import {
  analyticsRecordLimit,
  applicationAggregation,
  hireAggregation,
  interviewAggregation,
  upcomingAggregation,
} from './aggregations.js';

type Count = { count: number };
type Counts = { _id: string | Types.ObjectId; count: number }[];
type Cohort = {
  total: Count[];
  source: Counts;
  stages: Counts;
  byJob: Counts;
  dates: Counts;
  progression: Record<string, number>[];
};
type HireTotals = { count: number; elapsedMs: number; timed: number };
type Hires = {
  raw: Count[];
  stats: (HireTotals & { _id: { job: Types.ObjectId; day: string } })[];
};
type Interviews = { total: Count[]; byJob: Counts };
type Upcoming = {
  _id: Types.ObjectId;
  jobId: Types.ObjectId;
  startAt: Date;
  endAt: Date;
  type: Interview['type'];
};
const firstCount = (rows: Count[] | undefined) => rows?.[0]?.count ?? 0;
const countMap = (rows: Counts | undefined) =>
  new Map(rows?.map(({ _id, count }) => [String(_id), count]));
const average = (milliseconds: number, valid: number) =>
  valid ? milliseconds / valid / analyticsDayMs : null;
const blankStages = (value: (stage: RecruitmentStage) => number) =>
  Object.fromEntries(recruitmentStages.map((stage) => [stage, value(stage)]));
const overLimit = (value: number) => {
  if (value > analyticsRecordLimit)
    throw new AppError(
      422,
      'ANALYTICS_RANGE_TOO_BUSY',
      'This range contains too much activity. Choose a shorter date range.',
    );
};

export function analyticsService(
  { Application, StageEvent }: CandidateModels,
  { Job }: JobModels,
  { Interview }: InterviewModels,
  scope: TenantScope,
) {
  return async (ctx: TenantContext, query: AnalyticsQuery) => {
    requirePermission(ctx.role, 'candidate:manage');
    const organizationId = new Types.ObjectId(ctx.organizationId);
    const jobId = query.jobId ? new Types.ObjectId(query.jobId) : undefined;
    const filter = { organizationId, ...(jobId ? { jobId } : {}) };
    const asOf = new Date();
    const startAt = new Date(startOfDate(query.from, query.timeZone));
    const endAt = new Date(startOfDate(plusDays(query.to, 1), query.timeZone));
    if (endAt.valueOf() <= startAt.valueOf())
      throw new AppError(
        400,
        'ANALYTICS_INVALID_DATES',
        'That date range does not exist in the selected time zone.',
      );
    const through = new Date(Math.min(endAt.valueOf(), asOf.valueOf()));
    const historic = { $gte: startAt, $lt: through };
    const schedule = { $gte: startAt, $lt: endAt };

    return scope.transaction(ctx.actor, async (tx) => {
      if (jobId && !(await Job.exists({ organizationId, _id: jobId }).setOptions(tx.options())))
        throw new AppError(404, 'ANALYTICS_JOB_NOT_FOUND', 'Job not found in this workspace.');
      const [cohort] = await Application.aggregate<Cohort>(
        applicationAggregation(
          filter,
          historic,
          through,
          query.timeZone,
          StageEvent.collection.name,
        ),
      ).option(tx.options());
      const applications = firstCount(cohort?.total);
      overLimit(applications);
      const [hired] = await StageEvent.aggregate<Hires>(
        hireAggregation(
          organizationId,
          jobId,
          historic,
          query.timeZone,
          Application.collection.name,
          StageEvent.collection.name,
        ),
      ).option(tx.options());
      overLimit(firstCount(hired?.raw));
      const [interview] = await Interview.aggregate<Interviews>(
        interviewAggregation(filter, schedule),
      ).option(tx.options());
      const interviews = firstCount(interview?.total);
      overLimit(interviews);
      const activeJobs = await Job.countDocuments({
        organizationId,
        status: 'PUBLISHED',
        ...(jobId ? { _id: jobId } : {}),
      }).setOptions(tx.options());
      const today = wallMinute(asOf.valueOf(), query.timeZone).slice(0, 10);
      const next = await Interview.aggregate<Upcoming>(
        upcomingAggregation(filter, {
          $gte: asOf,
          $lt: new Date(startOfDate(plusDays(today, 7), query.timeZone)),
        }),
      ).option(tx.options());

      const progressed = cohort?.progression[0] ?? {};
      const counts = countMap(cohort?.stages);
      const sources = countMap(cohort?.source);
      const appsByJob = countMap(cohort?.byJob);
      const interviewsByJob = countMap(interview?.byJob);
      const hiresByJob = new Map<string, HireTotals>();
      const dailyHires = new Map<string, number>();
      for (const row of hired?.stats ?? []) {
        const jobId = String(row._id.job);
        const total = hiresByJob.get(jobId) ?? { count: 0, elapsedMs: 0, timed: 0 };
        total.count += row.count;
        total.elapsedMs += row.elapsedMs;
        total.timed += row.timed;
        hiresByJob.set(jobId, total);
        dailyHires.set(row._id.day, (dailyHires.get(row._id.day) ?? 0) + row.count);
      }
      const allJobIds = [
        ...new Set([
          ...appsByJob.keys(),
          ...interviewsByJob.keys(),
          ...hiresByJob.keys(),
          ...(query.jobId ? [query.jobId] : []),
        ]),
      ];
      const sorted = allJobIds
        .sort(
          (left, right) =>
            (appsByJob.get(right) ?? 0) - (appsByJob.get(left) ?? 0) || left.localeCompare(right),
        )
        .slice(0, 20);
      const displayIds = [...new Set([...sorted, ...next.map((row) => String(row.jobId))])];
      const labels = await Job.find({ organizationId, _id: { $in: displayIds } })
        .select('content.title')
        .setOptions(tx.options())
        .lean();
      const name = new Map(labels.map((row) => [String(row._id), row.content.title]));

      const hireRows = [...hiresByJob.values()];
      const elapsedMs = hireRows.reduce((sum, row) => sum + row.elapsedMs, 0);
      const timedHires = hireRows.reduce((sum, row) => sum + row.timed, 0);
      const dailyApplications = countMap(cohort?.dates);
      const trend = Array.from(
        {
          length: (Date.parse(query.to) - Date.parse(query.from)) / analyticsDayMs + 1,
        },
        (_, index) => {
          const date = plusDays(query.from, index);
          return {
            date,
            applications: dailyApplications.get(date) ?? 0,
            hires: dailyHires.get(date) ?? 0,
          };
        },
      );
      return analyticsView.parse({
        organizationId: ctx.organizationId,
        jobId: query.jobId ?? null,
        from: query.from,
        to: query.to,
        timeZone: query.timeZone,
        asOf: asOf.toISOString(),
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        kpis: {
          activeJobs,
          applications,
          interviews,
          hires: hireRows.reduce((sum, row) => sum + row.count, 0),
          averageDaysToHire: average(elapsedMs, timedHires),
          timedHires,
        },
        currentStages: blankStages((stage) => counts.get(stage) ?? 0),
        reachedStages: blankStages((stage) => progressed[stage] ?? 0),
        conversion: analyticsFunnel.slice(1).map((to, index) => {
          const from = analyticsFunnel[index]!;
          const eligible = progressed[from] ?? 0;
          const advanced = progressed[from + '_' + to] ?? 0;
          return { from, to, eligible, advanced, rate: eligible ? advanced / eligible : null };
        }),
        source: { PUBLIC: sources.get('PUBLIC') ?? 0, MANUAL: sources.get('MANUAL') ?? 0 },
        hiredWithoutHistoryInWindow: progressed.hiredWithoutHistoryInWindow ?? 0,
        trend,
        upcoming: next.map((row) => ({
          id: String(row._id),
          jobId: String(row.jobId),
          title: name.get(String(row.jobId)) ?? 'Unavailable job',
          type: row.type,
          startAt: row.startAt.toISOString(),
          endAt: row.endAt.toISOString(),
        })),
        jobCount: allJobIds.length,
        jobs: sorted.map((id) => {
          const hire = hiresByJob.get(id);
          return {
            id,
            title: name.get(id) ?? 'Unavailable job',
            applications: appsByJob.get(id) ?? 0,
            interviews: interviewsByJob.get(id) ?? 0,
            hires: hire?.count ?? 0,
            averageDaysToHire: average(hire?.elapsedMs ?? 0, hire?.timed ?? 0),
            timedHires: hire?.timed ?? 0,
          };
        }),
      });
    });
  };
}
