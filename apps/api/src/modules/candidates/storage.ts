import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { ResumeInput } from '@talentflow/shared';
import { AppError } from '../../lib/app-error.js';

export interface ResumeStorage {
  put(bytes: Buffer): Promise<string>;
  read(key: string, size: number): Promise<Buffer>;
  remove(key: string): Promise<void>;
}
const keyPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const unavailable = () =>
  new AppError(503, 'RESUME_STORAGE_UNAVAILABLE', 'Resume storage is temporarily unavailable.');
const missing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

export function localResumeStorage(root: string) {
  const file = (key: string) => {
    if (!keyPattern.test(key)) throw unavailable();
    return join(root, key + '.pdf');
  };
  async function remove(key: string) {
    try {
      await unlink(file(key));
    } catch (error) {
      if (!missing(error)) throw unavailable();
    }
  }
  return {
    async put(bytes: Buffer) {
      const key = randomUUID();
      let created = false;
      try {
        await mkdir(root, { recursive: true, mode: 0o700 });
        const handle = await open(file(key), 'wx', 0o600);
        created = true;
        try {
          await handle.writeFile(bytes);
          await handle.sync();
        } finally {
          await handle.close();
        }
        return key;
      } catch {
        if (created) await remove(key).catch(() => undefined);
        throw unavailable();
      }
    },
    async read(key: string, size: number) {
      try {
        const handle = await open(file(key), 'r');
        try {
          const info = await handle.stat();
          if (!info.isFile() || info.size !== size) throw unavailable();
          const bytes = await handle.readFile();
          if (bytes.length !== size) throw unavailable();
          return bytes;
        } finally {
          await handle.close();
        }
      } catch {
        throw unavailable();
      }
    },
    remove,
    // Run offline with all writers stopped, against the primary metadata store.
    async reconcile(isReferenced: (key: string) => Promise<boolean>, apply = false) {
      let entries: string[];
      try {
        entries = await readdir(root);
      } catch (error) {
        if (missing(error)) return 0;
        throw unavailable();
      }
      let orphans = 0;
      const threshold = Date.now() - 24 * 60 * 60 * 1000;
      for (const entry of entries) {
        const key = entry.slice(0, -4);
        if (!entry.endsWith('.pdf') || !keyPattern.test(key)) continue;
        if ((await stat(file(key))).mtimeMs >= threshold || (await isReferenced(key))) continue;
        orphans++;
        if (apply) await remove(key);
      }
      return orphans;
    },
  };
}

export function resumeBytes(input: ResumeInput['resume'], limit: number) {
  const invalid = () => new AppError(400, 'INVALID_RESUME', 'Upload a valid PDF resume.');
  if (
    !/^[\p{L}\p{N} _.-]+\.pdf$/iu.test(input.filename) ||
    input.filename.startsWith('.') ||
    input.filename.includes('..')
  )
    throw invalid();
  if (input.base64.length > Math.ceil(limit / 3) * 4)
    throw new AppError(413, 'RESUME_TOO_LARGE', 'The PDF exceeds the upload limit.');
  const bytes = Buffer.from(input.base64, 'base64');
  if (bytes.length > limit)
    throw new AppError(413, 'RESUME_TOO_LARGE', 'The PDF exceeds the upload limit.');
  const head = bytes.subarray(0, 16).toString('latin1');
  const tail = bytes.subarray(-512).toString('latin1');
  const end = /startxref\s+([0-9]+)\s+%%EOF\s*$/.exec(tail);
  if (
    !bytes.length ||
    bytes.toString('base64') !== input.base64 ||
    !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(head) ||
    !end
  )
    throw invalid();
  const offset = Number(end[1]);
  if (
    !Number.isSafeInteger(offset) ||
    offset < 9 ||
    offset >= bytes.length - 20 ||
    !/^(?:xref\s|[0-9]+\s+[0-9]+\s+obj\b)/.test(
      bytes.subarray(offset, offset + 64).toString('latin1'),
    )
  )
    throw invalid();
  return bytes;
}
