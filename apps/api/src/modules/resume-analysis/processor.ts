import { createHash } from 'node:crypto';
import type { CandidateModels } from '../candidates/models.js';
import type { ResumeStorage } from '../candidates/storage.js';
import { analysisEngineVersion, maxPdfBytes } from './config.js';
import { AnalysisFailure } from './errors.js';
import { extractPdf } from './extract.js';
import { evidenceLines, validateEvidence, type AnalysisProvider } from './provider.js';
import type { AnalysisQueue, ClaimedAnalysis } from './queue.js';

export function analysisProcessor({
  candidates,
  storage,
  provider,
  queue,
  external,
  extract = extractPdf,
}: {
  candidates: CandidateModels;
  storage: ResumeStorage;
  provider: AnalysisProvider;
  queue: AnalysisQueue;
  external?: { hashes: readonly string[]; dailyLimit: number };
  extract?: typeof extractPdf;
}) {
  return async (job: ClaimedAnalysis, shutdown: AbortSignal) => {
    const signal = AbortSignal.any([shutdown, AbortSignal.timeout(30_000)]);
    const key = {
      organizationId: job.organizationId,
      _id: job.applicationId,
      resumeId: job.resumeId,
    };
    let outcome: Parameters<AnalysisQueue['finish']>[1];
    try {
      const current = await candidates.Application.findOne(key)
        .select('snapshot.fullName')
        .maxTimeMS(2000)
        .lean();
      if (!current || job.engineVersion !== analysisEngineVersion) {
        await queue.finish(job, { superseded: true });
        return;
      }
      const resume = await candidates.Resume.findOne({
        _id: job.resumeId,
        organizationId: job.organizationId,
        applicationId: job.applicationId,
      })
        .select('key size')
        .maxTimeMS(2000)
        .lean();
      if (!resume) throw new AnalysisFailure('STORAGE_UNAVAILABLE');
      if (!Number.isInteger(resume.size) || resume.size < 1 || resume.size > maxPdfBytes)
        throw new AnalysisFailure('PDF_LIMIT');
      const bytes = await storage.read(resume.key, resume.size).catch(() => {
        throw new AnalysisFailure('STORAGE_UNAVAILABLE');
      });
      signal.throwIfAborted();
      if (external && !external.hashes.includes(createHash('sha256').update(bytes).digest('hex')))
        throw new AnalysisFailure('SYNTHETIC_REQUIRED');
      const source = evidenceLines(await extract(bytes, signal), current.snapshot.fullName);
      signal.throwIfAborted();
      if (!source.length) throw new AnalysisFailure('PDF_NO_TEXT');
      if (external && !(await queue.reserveGeminiRequest(external.dailyLimit)))
        throw new AnalysisFailure('PROVIDER_LIMIT');
      signal.throwIfAborted();
      const selected = await provider.select(source, signal);
      signal.throwIfAborted();
      const result = validateEvidence(selected, source);
      const stillCurrent = await candidates.Application.exists(key).maxTimeMS(2000);
      outcome = stillCurrent ? { result } : { superseded: true };
    } catch (error) {
      if (shutdown.aborted) return; // Leave lease to expire after interruption.
      outcome = { error: error instanceof AnalysisFailure ? error.code : 'PROVIDER_UNAVAILABLE' };
    }
    if (!shutdown.aborted) await queue.finish(job, outcome);
  };
}
