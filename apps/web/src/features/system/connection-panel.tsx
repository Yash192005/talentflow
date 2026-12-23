import { Activity, ArrowUpRight, Database, RefreshCw, Server, TriangleAlert } from 'lucide-react';
import { StatusIndicator } from '../../components/status-indicator';
import { useSystemStatus } from './use-system-status';

export function ConnectionPanel() {
  const { status, refresh } = useSystemStatus();
  const loading = status.kind === 'loading';
  const health = status.kind === 'complete' ? status.health : undefined;
  const readiness = status.kind === 'complete' ? status.readiness : undefined;
  const apiConnected = health?.ok === true;
  const databaseConnected = readiness?.ok === true && readiness.data.data.status === 'ready';
  const failed = status.kind === 'complete' && (!health?.ok || !readiness?.ok);

  return (
    <section
      id="connection"
      className="connection-section scroll-mt-6"
      aria-labelledby="connection-title"
      aria-busy={loading}
    >
      <div className="section-heading flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="eyebrow">CONNECTED SERVICES</p>
          <h2 id="connection-title">A clear view of your system</h2>
        </div>
        <button
          type="button"
          className="button button-secondary"
          onClick={refresh}
          disabled={loading}
        >
          <RefreshCw size={15} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
          {loading ? 'Checking…' : 'Refresh status'}
        </button>
      </div>

      <div role="status" aria-live="polite" className="sr-only">
        {loading
          ? 'Checking service connections.'
          : 'Service checks complete. API ' +
            (apiConnected ? 'connected.' : 'unavailable.') +
            ' Database ' +
            (databaseConnected ? 'connected.' : 'unavailable.')}
      </div>

      {failed && (
        <div role="alert" className="error-notice">
          <TriangleAlert size={19} aria-hidden="true" />
          <div>
            <strong>Some service checks could not be completed.</strong>
            <p>
              {health && !health.ok
                ? health.message
                : readiness && !readiness.ok
                  ? readiness.message
                  : ''}{' '}
              Refresh to try again.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-5 md:grid-cols-2">
        <article className="service-card">
          <div className="flex items-center justify-between gap-3">
            <div className="service-icon">
              <Server size={21} strokeWidth={1.6} aria-hidden="true" />
            </div>
            <StatusIndicator tone={loading ? 'neutral' : apiConnected ? 'positive' : 'negative'}>
              {loading ? 'Checking' : apiConnected ? 'Connected' : 'Unavailable'}
            </StatusIndicator>
          </div>
          <h3>Application API</h3>
          <p>The communication layer for your workspace.</p>
          <div className="service-card-footer">
            <code>GET /api/v1/health</code>
            <Activity size={16} aria-hidden="true" />
          </div>
        </article>
        <article className="service-card">
          <div className="flex items-center justify-between gap-3">
            <div className="service-icon">
              <Database size={21} strokeWidth={1.6} aria-hidden="true" />
            </div>
            <StatusIndicator
              tone={loading ? 'neutral' : databaseConnected ? 'positive' : 'warning'}
            >
              {loading
                ? 'Checking'
                : databaseConnected
                  ? 'Ready'
                  : readiness?.ok
                    ? 'Not ready'
                    : 'Unknown'}
            </StatusIndicator>
          </div>
          <h3>MongoDB</h3>
          <p>Readiness of the workspace’s database connection.</p>
          <div className="service-card-footer">
            <code>GET /api/v1/ready</code>
            <Activity size={16} aria-hidden="true" />
          </div>
        </article>
      </div>

      <div className="connection-summary">
        <span>
          {loading
            ? 'Waiting for live responses…'
            : status.checkedAt.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              }) + ' · Last checked on this device'}
        </span>
        <span>Checks run on page load and refresh</span>
      </div>

      {!loading && readiness?.ok && !databaseConnected && (
        <div className="database-notice">
          <Database size={18} aria-hidden="true" />
          <p>
            The API is responding, but MongoDB is not ready. Start your configured database, then
            refresh to check again.
          </p>
        </div>
      )}

      {status.kind === 'complete' && (
        <details className="response-details">
          <summary>
            View response details <ArrowUpRight size={15} aria-hidden="true" />
          </summary>
          <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <h3>Application liveness</h3>
              <pre>
                {JSON.stringify(
                  status.health.ok ? status.health.data : { error: status.health.message },
                  null,
                  2,
                )}
              </pre>
            </div>
            <div>
              <h3>Dependency readiness</h3>
              <pre>
                {JSON.stringify(
                  status.readiness.ok ? status.readiness.data : { error: status.readiness.message },
                  null,
                  2,
                )}
              </pre>
            </div>
          </div>
        </details>
      )}
    </section>
  );
}
