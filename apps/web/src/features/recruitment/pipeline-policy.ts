import {
  terminalRecruitmentStages,
  type JobStatus,
  type RecruitmentStage,
} from '@talentflow/shared';

export const stageName: Record<RecruitmentStage, string> = {
  SUBMITTED: 'Submitted',
  SCREENING: 'Screening',
  SHORTLISTED: 'Shortlisted',
  INTERVIEW: 'Interview',
  OFFER: 'Offer',
  HIRED: 'Hired',
  REJECTED: 'Rejected',
  WITHDRAWN: 'Withdrawn',
};

export const terminal = (stage: RecruitmentStage) => terminalRecruitmentStages.includes(stage);

// Mirrors the Phase 6 API policy. The server revalidates every requested transition.
const forward: Partial<Record<RecruitmentStage, RecruitmentStage>> = {
  SUBMITTED: 'SCREENING',
  SCREENING: 'SHORTLISTED',
  SHORTLISTED: 'INTERVIEW',
  INTERVIEW: 'OFFER',
  OFFER: 'HIRED',
};
const backward: Partial<Record<RecruitmentStage, RecruitmentStage>> = {
  SHORTLISTED: 'SCREENING',
  INTERVIEW: 'SHORTLISTED',
  OFFER: 'INTERVIEW',
};

export type StageOption = { stage: RecruitmentStage; reasonRequired: boolean };
export function stageOptions(from: RecruitmentStage, job: JobStatus): StageOption[] {
  if (terminal(from) || job === 'CLOSED') return [];
  const options: StageOption[] = [];
  if (job === 'PUBLISHED') {
    const advance = forward[from],
      returnTo = backward[from];
    if (advance) options.push({ stage: advance, reasonRequired: false });
    if (returnTo) options.push({ stage: returnTo, reasonRequired: true });
  }
  return [
    ...options,
    { stage: 'REJECTED', reasonRequired: true },
    { stage: 'WITHDRAWN', reasonRequired: true },
  ];
}
