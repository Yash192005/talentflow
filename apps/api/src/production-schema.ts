import mongoose from 'mongoose';
import { runtimeConfig } from './config/runtime.js';
import { initializeProductionIndexes } from './modules/operations/schema.js';

async function main() {
  const { config, hardening } = runtimeConfig(process.env);
  if (!hardening || process.argv.length !== 3 || process.argv[2] !== '--apply')
    throw new Error('The production schema initializer requires an explicit --apply.');
  const connection = mongoose.createConnection();
  try {
    await connection.openUri(config.MONGODB_URI, {
      autoIndex: false,
      autoCreate: false,
      serverSelectionTimeoutMS: 5000,
      socketTimeoutMS: 10_000,
    });
    await initializeProductionIndexes(connection, hardening.abuse);
    process.stdout.write('Production schema indexes initialized.\n');
  } finally {
    await connection.close();
  }
}
void main().catch(() => {
  process.stderr.write(
    'Production schema initialization failed. Check configuration and migration privileges.\n',
  );
  process.exitCode = 1;
});
