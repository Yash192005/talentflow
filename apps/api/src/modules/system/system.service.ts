import type { HealthResponse, ReadinessResponse } from '@talentflow/shared';
import type { DatabaseProbe } from '../../database/mongo.js';

export function createSystemService(
  database: DatabaseProbe,
  isShuttingDown: () => boolean,
  privateResumes?: () => Promise<boolean>,
) {
  return {
    health(): HealthResponse['data'] {
      return { status: 'alive', uptimeSeconds: Math.floor(process.uptime()) };
    },
    async readiness(): Promise<ReadinessResponse['data']> {
      let connected = false;
      let storage = false;
      if (!isShuttingDown()) {
        try {
          connected = await database.isReady();
        } catch {
          // A dependency probe failure is an unavailable dependency, not a liveness failure.
          connected = false;
        }
      }
      if (connected && privateResumes) {
        try {
          storage = await privateResumes();
        } catch {
          storage = false;
        }
      }
      return {
        status: connected && (!privateResumes || storage) ? 'ready' : 'not_ready',
        dependencies: {
          mongodb: connected ? 'connected' : 'unavailable',
          ...(privateResumes
            ? { privateResumes: storage ? ('connected' as const) : ('unavailable' as const) }
            : {}),
        },
      };
    },
  };
}
