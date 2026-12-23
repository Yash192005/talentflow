import type { ResumeAnalysisError } from '@talentflow/shared';

export class AnalysisFailure extends Error {
  constructor(readonly code: ResumeAnalysisError) {
    super(code);
  }
}
export const canRetryAnalysis = (code: string | null | undefined) =>
  [
    'PDF_TIMEOUT',
    'STORAGE_UNAVAILABLE',
    'PROVIDER_UNAVAILABLE',
    'PROVIDER_INVALID',
    'PROVIDER_LIMIT',
    'LEASE_EXHAUSTED',
  ].includes(code ?? '');
