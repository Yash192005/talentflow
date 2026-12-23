import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { maxPdfBytes } from './config.js';
import { AnalysisFailure } from './errors.js';

const childResult = z.union([
  z.strictObject({ pages: z.array(z.string().max(24_000)).min(1).max(20) }),
  z.strictObject({ error: z.enum(['PDF_INVALID', 'PDF_ENCRYPTED', 'PDF_NO_TEXT', 'PDF_LIMIT']) }),
]);
const parserScript = fileURLToPath(new URL('./pdf-child.mjs', import.meta.url));
const modules = dirname(dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')));

export function extractPdf(bytes: Buffer, signal?: AbortSignal): Promise<string[]> {
  if (bytes.length > maxPdfBytes) return Promise.reject(new AnalysisFailure('PDF_LIMIT'));
  const deadline = AbortSignal.timeout(7000);
  const cancel = signal ? AbortSignal.any([signal, deadline]) : deadline;
  if (cancel.aborted) return Promise.reject(new AnalysisFailure('PDF_TIMEOUT'));
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        '--max-old-space-size=96',
        '--max-semi-space-size=4',
        '--permission',
        '--allow-fs-read=' + parserScript,
        '--allow-fs-read=' + modules,
        parserScript,
      ],
      { env: {}, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    let stopped: AnalysisFailure | undefined;
    const stop = (error: AnalysisFailure) => {
      stopped ??= error;
      child.kill();
    };
    const timeout = () => stop(new AnalysisFailure('PDF_TIMEOUT'));
    cancel.addEventListener('abort', timeout, { once: true });
    child.stdin.on('error', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 128 * 1024) stop(new AnalysisFailure('PDF_LIMIT'));
      else chunks.push(chunk);
    });
    child.on('error', () => stop(new AnalysisFailure('PDF_LIMIT')));
    child.on('close', (code) => {
      cancel.removeEventListener('abort', timeout);
      if (stopped || code !== 0) return reject(stopped ?? new AnalysisFailure('PDF_LIMIT'));
      try {
        const result = childResult.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        if ('error' in result) return reject(new AnalysisFailure(result.error));
        resolve(result.pages);
      } catch {
        reject(new AnalysisFailure('PDF_INVALID'));
      }
    });
    child.stdin.end(bytes);
  });
}
