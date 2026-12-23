import { useEffect, useState } from 'react';
import type { HealthResponse, ReadinessResponse } from '@talentflow/shared';
import { apiClient } from '../../lib/api-client';

type Result<T> = { ok: true; data: T } | { ok: false; message: string };
type SystemStatus =
  | { kind: 'loading' }
  | {
      kind: 'complete';
      health: Result<HealthResponse>;
      readiness: Result<ReadinessResponse>;
      checkedAt: Date;
    };

function settle<T>(result: PromiseSettledResult<T>): Result<T> {
  return result.status === 'fulfilled'
    ? { ok: true, data: result.value }
    : {
        ok: false,
        message: result.reason instanceof Error ? result.reason.message : 'Service check failed.',
      };
}

export function useSystemStatus() {
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<SystemStatus>({ kind: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled([
      apiClient.health(controller.signal),
      apiClient.readiness(controller.signal),
    ]).then(([health, readiness]) => {
      if (!controller.signal.aborted) {
        setStatus({
          kind: 'complete',
          health: settle(health),
          readiness: settle(readiness),
          checkedAt: new Date(),
        });
      }
    });
    return () => {
      controller.abort();
    };
  }, [attempt]);

  return {
    status,
    refresh() {
      setStatus({ kind: 'loading' });
      setAttempt((previous) => previous + 1);
    },
  };
}
