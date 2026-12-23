import type { PipelineStage, Types } from 'mongoose';
import { analyticsFunnel, recruitmentStages } from '@talentflow/shared';

export const analyticsRecordLimit = 3000;
type Filter = { organizationId: Types.ObjectId; jobId?: Types.ObjectId };
type Range = { $gte: Date; $lt: Date };
const cap = { $limit: analyticsRecordLimit + 1 };
const one = { $sum: 1 };
const countIf = (condition: object) => ({ $sum: { $cond: [condition, 1, 0] } });
const localDay = (date: string, timezone: string) => ({
  $dateToString: { format: '%Y-%m-%d', date, timezone },
});
const dateGroup = (date: string, timezone: string): PipelineStage.Group[] => [
  { $group: { _id: localDay(date, timezone), count: one } },
];
const countGroup = (key: string): PipelineStage.Group[] => [{ $group: { _id: key, count: one } }];
const reached = (stage: string) => ({ $ne: [{ $ifNull: ['$first.' + stage, null] }, null] });

export function applicationAggregation(
  scope: Filter,
  range: Range,
  through: Date,
  timezone: string,
  stageCollection: string,
): PipelineStage[] {
  return [
    { $match: { ...scope, submittedAt: range } },
    cap,
    { $project: { jobId: 1, submittedAt: 1, status: 1, source: 1 } },
    {
      $facet: {
        total: [{ $count: 'count' }],
        source: countGroup('$source'),
        stages: countGroup('$status'),
        byJob: countGroup('$jobId'),
        dates: dateGroup('$submittedAt', timezone),
        progression: [
          {
            $lookup: {
              from: stageCollection,
              localField: '_id',
              foreignField: 'applicationId',
              let: { submitted: '$submittedAt' },
              pipeline: [
                {
                  $match: {
                    organizationId: scope.organizationId,
                    createdAt: { $lt: through },
                    $expr: { $gte: ['$createdAt', '$$submitted'] },
                  },
                },
                { $group: { _id: '$to', time: { $min: '$createdAt' } } },
                { $project: { _id: 0, k: '$_id', v: '$time' } },
              ],
              as: 'hits',
            },
          },
          {
            $set: {
              first: {
                $mergeObjects: [{ $arrayToObject: '$hits' }, { SUBMITTED: '$submittedAt' }],
              },
            },
          },
          {
            $group: {
              _id: null,
              ...Object.fromEntries(
                recruitmentStages.map((stage) => [stage, countIf(reached(stage))]),
              ),
              ...Object.fromEntries(
                analyticsFunnel.slice(1).map((stage, index) => {
                  const previous = analyticsFunnel[index]!;
                  return [
                    previous + '_' + stage,
                    countIf({
                      $and: [
                        reached(previous),
                        reached(stage),
                        { $gte: ['$first.' + stage, '$first.' + previous] },
                      ],
                    }),
                  ];
                }),
              ),
              hiredWithoutHistoryInWindow: countIf({
                $and: [
                  { $eq: ['$status', 'HIRED'] },
                  { $eq: [{ $ifNull: ['$first.HIRED', null] }, null] },
                ],
              }),
            },
          },
        ],
      },
    },
  ];
}

export function hireAggregation(
  organizationId: Types.ObjectId,
  jobId: Types.ObjectId | undefined,
  range: Range,
  timezone: string,
  applicationCollection: string,
  stageCollection: string,
): PipelineStage[] {
  return [
    { $match: { organizationId, to: 'HIRED', createdAt: range } },
    cap,
    { $project: { applicationId: 1, createdAt: 1 } },
    {
      $facet: {
        raw: [{ $count: 'count' }],
        stats: [
          { $group: { _id: '$applicationId', hiredAt: { $min: '$createdAt' } } },
          {
            $lookup: {
              from: stageCollection,
              localField: '_id',
              foreignField: 'applicationId',
              pipeline: [
                { $match: { organizationId, to: 'HIRED' } },
                { $sort: { createdAt: 1 } },
                { $limit: 1 },
                { $project: { createdAt: 1 } },
              ],
              as: 'first',
            },
          },
          { $match: { $expr: { $eq: ['$hiredAt', { $arrayElemAt: ['$first.createdAt', 0] }] } } },
          {
            $lookup: {
              from: applicationCollection,
              localField: '_id',
              foreignField: '_id',
              pipeline: [
                { $match: { organizationId, ...(jobId ? { jobId } : {}) } },
                { $project: { jobId: 1, submittedAt: 1 } },
              ],
              as: 'application',
            },
          },
          { $unwind: '$application' },
          {
            $set: {
              elapsedMs: {
                $cond: [
                  {
                    $and: [
                      { $eq: [{ $type: '$application.submittedAt' }, 'date'] },
                      { $lte: ['$application.submittedAt', '$hiredAt'] },
                    ],
                  },
                  { $subtract: ['$hiredAt', '$application.submittedAt'] },
                  null,
                ],
              },
            },
          },
          {
            $group: {
              _id: { job: '$application.jobId', day: localDay('$hiredAt', timezone) },
              count: one,
              elapsedMs: { $sum: '$elapsedMs' },
              timed: countIf({ $ne: ['$elapsedMs', null] }),
            },
          },
        ],
      },
    },
  ];
}

export function interviewAggregation(scope: Filter, range: Range): PipelineStage[] {
  return [
    {
      $match: { ...scope, startAt: range, status: { $in: ['SCHEDULED', 'COMPLETED', 'NO_SHOW'] } },
    },
    cap,
    { $project: { jobId: 1 } },
    { $facet: { total: [{ $count: 'count' }], byJob: countGroup('$jobId') } },
  ];
}

export function upcomingAggregation(scope: Filter, range: Range): PipelineStage[] {
  return [
    { $match: { ...scope, status: 'SCHEDULED', startAt: range } },
    { $sort: { startAt: 1, _id: 1 } },
    { $limit: 6 },
    { $project: { jobId: 1, startAt: 1, endAt: 1, type: 1 } },
  ];
}
