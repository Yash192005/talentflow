import { homedir } from 'node:os';
import { join } from 'node:path';
import mongoose from 'mongoose';
import { candidateModels } from './models.js';
import {
  parseResumeCleanupFlags,
  reconcileResumeStorage,
  resumeCollectionOwner,
} from './storage-ownership.js';

async function main() {
  const flags = process.argv.slice(2);
  parseResumeCleanupFlags(flags);
  if (process.env.NODE_ENV === 'production')
    throw new Error('Local resume reconciliation is unavailable in production.');
  // Require an explicit URI so the operator must select the matching metadata database.
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required');
  const connection = mongoose.createConnection(uri, {
    autoCreate: false,
    autoIndex: false,
    serverSelectionTimeoutMS: 5000,
    readPreference: 'primary',
  });
  try {
    await connection.asPromise();
    const { Resume } = candidateModels(connection);
    const { mode, count } = await reconcileResumeStorage(
      join(homedir(), '.talentflow-private', 'resumes'),
      () => resumeCollectionOwner(connection, Resume.collection.name),
      (key) => Resume.findOne({ key }).select('size').read('primary').maxTimeMS(2000).lean(),
      flags,
    );
    if (mode === 'adopt') console.log('Existing resume directory paired. No files removed.');
    else console.log(mode === 'delete' ? 'Orphans removed' : 'Orphans eligible for removal', count);
  } finally {
    await connection.close();
  }
}

void main().catch(() => {
  console.error(
    'Resume reconciliation could not finish. Check the database and storage pairing. Use --dry-run, --adopt-existing, or --apply --confirm-delete-orphan-resumes.',
  );
  process.exitCode = 1;
});
