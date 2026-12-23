import { lstat, mkdir, open, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { mongo, type Connection } from 'mongoose';
import { AppError } from '../../lib/app-error.js';
import { localResumeStorage, type ResumeStorage } from './storage.js';

const markerName = '.resume-storage-owner';
const pdfName = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.pdf$/;
const isMissing = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
const unverified = () =>
  new AppError(503, 'RESUME_STORAGE_UNVERIFIED', 'Resume storage ownership could not be verified.');

export async function resumeCollectionOwner(connection: Connection, collection: string) {
  if (connection.readyState !== 1 || !connection.db) throw unverified();
  const [metadata] = await connection.db
    .listCollections({ name: collection }, { readPreference: 'primary', maxTimeMS: 2000 })
    .toArray();
  const uuid: unknown = metadata && 'info' in metadata ? metadata.info?.uuid : undefined;
  if (
    !(uuid instanceof mongo.Binary) ||
    uuid.sub_type !== mongo.Binary.SUBTYPE_UUID ||
    uuid.length() !== 16
  )
    throw unverified();
  return (
    JSON.stringify({
      version: 1,
      database: connection.name,
      collection,
      uuid: uuid.toString('hex'),
    }) + '\n'
  );
}

type Owner = () => Promise<string>;
type Reference = (key: string) => Promise<{ size: number } | null>;
type Mode = 'inspect' | 'delete' | 'adopt';
export function parseResumeCleanupFlags(flags: readonly string[]): Mode {
  if (flags.length === 0 || (flags.length === 1 && flags[0] === '--dry-run')) return 'inspect';
  if (flags.length === 1 && flags[0] === '--adopt-existing') return 'adopt';
  if (
    flags.length === 2 &&
    flags.includes('--apply') &&
    flags.includes('--confirm-delete-orphan-resumes')
  )
    return 'delete';
  throw new Error('Use --dry-run, --adopt-existing, or --apply --confirm-delete-orphan-resumes.');
}

async function verify(root: string, owner: Owner, create?: 'empty' | 'adopt', lookup?: Reference) {
  try {
    const expected = await owner();
    const marker = join(root, markerName);
    if (create) await mkdir(root, { mode: 0o700, recursive: true });
    if (!(await lstat(root)).isDirectory()) throw unverified();
    try {
      const info = await lstat(marker);
      if (!info.isFile() || info.size !== Buffer.byteLength(expected)) throw unverified();
      const contents = await open(marker, 'r');
      try {
        if ((await contents.readFile('utf8')) !== expected) throw unverified();
      } finally {
        await contents.close();
      }
      return;
    } catch (error) {
      if (!isMissing(error) || !create) throw error;
    }

    const entries = await readdir(root);
    if (create === 'empty' && entries.length) throw unverified();
    if (create === 'adopt') {
      if (!lookup) throw unverified();
      for (const entry of entries) {
        if (!pdfName.test(entry)) throw unverified();
        const info = await lstat(join(root, entry));
        if (!info.isFile() || (await lookup(entry.slice(0, -4)))?.size !== info.size)
          throw unverified();
      }
    }

    // Exclusive creation prevents a competing database from claiming a directory already paired.
    const handle = await open(marker, 'wx', 0o600);
    try {
      await handle.writeFile(expected, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    throw unverified();
  }
}

export function pairedResumeStorage(root: string, owner: Owner): ResumeStorage {
  const storage = localResumeStorage(root);
  return {
    async put(bytes) {
      await verify(root, owner, 'empty');
      return storage.put(bytes);
    },
    async read(key, size) {
      await verify(root, owner);
      return storage.read(key, size);
    },
    async remove(key) {
      await verify(root, owner);
      await storage.remove(key);
    },
  };
}

export async function reconcileResumeStorage(
  root: string,
  owner: Owner,
  lookup: Reference,
  flags: readonly string[],
) {
  const mode = parseResumeCleanupFlags(flags);
  if (mode === 'adopt') {
    await verify(root, owner, 'adopt', lookup);
    return { mode, count: 0 };
  }
  await verify(root, owner);
  const storage = localResumeStorage(root);
  const count = await storage.reconcile(async (key) => {
    const referenced = await lookup(key);
    if (!referenced && mode === 'delete') await verify(root, owner);
    return !!referenced;
  }, mode === 'delete');
  return { mode, count };
}
