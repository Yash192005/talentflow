import type { Connection } from 'mongoose';
import { authModels } from '../auth/models.js';
import { accountOwnership } from '../auth/ownership.js';
import { candidateModels } from '../candidates/models.js';
import { jobModels } from '../jobs/models.js';
import { organizationModels } from '../organizations/models.js';
import { sharedAbuse } from './abuse.js';

export async function checkProductionIndexes(connection: Connection) {
  if (!connection.db) throw new Error('Database unavailable.');
  await connection.db.command({ hello: 1 }, { timeoutMS: 2000 }).then((result) => {
    if (!result.setName || !result.isWritablePrimary)
      throw new Error('A writable replica-set primary is required.');
  });
  for (const model of Object.values(connection.models)) {
    const indexes = await connection.db.collection(model.collection.name).listIndexes().toArray();
    for (const [keys, options] of model.schema.indexes()) {
      if (
        !indexes.some(
          (index) =>
            JSON.stringify(index.key) === JSON.stringify(keys) &&
            (!options.unique || index.unique === true) &&
            (options.expireAfterSeconds === undefined ||
              index.expireAfterSeconds === options.expireAfterSeconds) &&
            (!options.partialFilterExpression ||
              JSON.stringify(index.partialFilterExpression) ===
                JSON.stringify(options.partialFilterExpression)),
        )
      )
        throw new Error('A required production index is missing.');
    }
  }
  const limits = await connection.db.collection('auth_abuse_buckets').listIndexes().toArray();
  if (!limits.some((row) => row.key.expiresAt === 1 && row.expireAfterSeconds === 0))
    throw new Error('The shared abuse-counter expiration index is missing.');
}

export async function initializeProductionIndexes(connection: Connection, abuseKey: string) {
  const auth = authModels(connection);
  await auth.ensureIndexes();
  await organizationModels(connection).ensureIndexes();
  await jobModels(connection).ensureIndexes();
  await candidateModels(connection).ensureIndexes();
  await sharedAbuse(connection, abuseKey).ensureIndexes();
  await accountOwnership(connection, auth, {
    origin: 'https://example.invalid',
    enrollment: false,
    mail: async () => undefined,
    deliveryFailed: () => undefined,
  }).ensureIndexes();
  await checkProductionIndexes(connection);
}
