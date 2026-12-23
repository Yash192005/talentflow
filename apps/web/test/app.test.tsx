import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppLayout } from '../src/layouts/app-layout';
import { OverviewPage } from '../src/pages/overview-page';
import { NotFoundPage } from '../src/pages/not-found-page';

function App() {
  return (
    <AppLayout>{window.location.pathname === '/' ? <OverviewPage /> : <NotFoundPage />}</AppLayout>
  );
}
import { createApiClient } from '../src/lib/api-client';

const requestId = '6d8d6d2a-395b-4edb-9ae2-e3de53c085cc';
const health = { success: true, data: { status: 'alive', uptimeSeconds: 10 }, meta: { requestId } };
const ready = {
  success: true,
  data: { status: 'ready', dependencies: { mongodb: 'connected' } },
  meta: { requestId },
};
const notReady = {
  success: true,
  data: { status: 'not_ready', dependencies: { mongodb: 'unavailable' } },
  meta: { requestId },
};
function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function mockConnection(databaseReady = true) {
  return vi.fn<typeof fetch>(async (input) =>
    String(input).endsWith('/ready')
      ? response(databaseReady ? ready : notReady, databaseReady ? 200 : 503)
      : response(health),
  );
}

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  vi.stubGlobal('fetch', mockConnection());
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('application foundation', () => {
  it('renders the application shell, accessible navigation, and implemented scope', async () => {
    render(<App />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Workspace overview.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Workspace navigation' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main',
    );
    expect(
      screen.getByText('Recruitment features are not available in Phase 1.'),
    ).toBeInTheDocument();
    await screen.findByText('Connected');
  });

  it('renders live connection success and real response details', async () => {
    render(<App />);
    await screen.findByText('Connected');
    expect(screen.getByText('Ready')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    await userEvent.click(screen.getByText('View response details'));
    expect(screen.getAllByText(new RegExp(requestId))).toHaveLength(2);
  });

  it('shows loading while requests are pending and prevents duplicate refreshes', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );
    render(<App />);
    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Checking service connections.');
    expect(screen.getByRole('region', { name: 'A clear view of your system' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  });

  it('reports network failures without claiming the database is disconnected', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('The API could not be reached.');
    expect(screen.getByText('Unavailable')).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh status' })).toBeEnabled();
  });

  it('handles 503 readiness as an observed unavailable dependency', async () => {
    vi.stubGlobal('fetch', mockConnection(false));
    render(<App />);
    await screen.findByText('Not ready');
    expect(screen.getByText('Connected')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText(/Start your configured database/)).toBeInTheDocument();
  });

  it('can refresh after a failed connection and recover', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    render(<App />);
    await screen.findByRole('alert');
    vi.stubGlobal('fetch', mockConnection());
    await userEvent.click(screen.getByRole('button', { name: 'Refresh status' }));
    await screen.findByText('Connected');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('rejects responses which violate the shared contract', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => response({ success: true, data: { status: 'invented' } })),
    );
    render(<App />);
    expect(await screen.findByRole('alert')).toHaveTextContent('did not match its contract');
  });

  it('toggles the mobile navigation with an accessible control', async () => {
    render(<App />);
    const button = screen.getByRole('button', { name: 'Open navigation' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(screen.getByRole('button', { name: 'Close navigation' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await screen.findByText('Connected');
  });

  it('renders a useful not-found page without fetching status', () => {
    window.history.replaceState({}, '', '/missing');
    render(<App />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'This page isn’t here.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to overview' })).toHaveAttribute('href', '/');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('API communication boundaries', () => {
  it('rejects unexpected HTTP errors instead of treating them as readiness', async () => {
    const client = createApiClient(
      '/api/v1',
      vi.fn(async () => response({}, 500)),
    );
    await expect(client.readiness(new AbortController().signal)).rejects.toMatchObject({
      status: 500,
    });
  });

  it('rejects non-JSON responses', async () => {
    const client = createApiClient(
      '/api/v1',
      vi.fn(async () => new Response('not-json')),
    );
    await expect(client.health(new AbortController().signal)).rejects.toThrow(
      'unreadable response',
    );
  });

  it('cancels pending service requests when the page unmounts', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (_input, options) => {
        if (options?.signal) signals.push(options.signal);
        return new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
      }),
    );
    const { unmount } = render(<App />);
    unmount();
    await waitFor(() => {
      expect(signals).toHaveLength(2);
      expect(signals.every((signal) => signal.aborted)).toBe(true);
    });
  });
});
