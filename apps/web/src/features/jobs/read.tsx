import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Pending } from '../../components/auth-controls';
import { ErrorPanel } from '../workspace/controls';
import type { HandleError } from '../workspace/state';

export function Read<T>({
  load,
  onError,
  children,
  loading = 'Loading jobs…',
}: {
  load: (signal: AbortSignal) => Promise<T>;
  onError: HandleError;
  loading?: string;
  children: (value: T) => ReactNode;
}) {
  const [revision, retry] = useState(0);
  const [state, set] = useState<{ data: T } | { error: string } | null>(null);
  const failure = useRef(onError);
  useLayoutEffect(() => {
    failure.current = onError;
  }, [onError]);
  useLayoutEffect(() => {
    const c = new AbortController();
    void load(c.signal)
      .then((data) => {
        if (!c.signal.aborted) set({ data });
      })
      .catch((error: unknown) => {
        if (!c.signal.aborted) set({ error: failure.current(error) });
      });
    return () => c.abort();
  }, [load, revision]);
  if (!state) return <Pending>{loading}</Pending>;
  if ('error' in state)
    return (
      <ErrorPanel
        message={state.error}
        retry={() => {
          set(null);
          retry(revision + 1);
        }}
      />
    );
  return children(state.data);
}
export function Pages({
  next,
  stack,
  change,
}: {
  next: string | null;
  stack: string[];
  change: (s: string[]) => void;
}) {
  return next || stack.length ? (
    <div className="job-pages">
      <button
        className="action secondary"
        disabled={!stack.length}
        onClick={() => change(stack.slice(0, -1))}
      >
        Previous
      </button>
      <span>Page {stack.length + 1}</span>
      <button
        className="action secondary"
        disabled={!next}
        onClick={() => next && change([...stack, next])}
      >
        Next
      </button>
    </div>
  ) : null;
}
