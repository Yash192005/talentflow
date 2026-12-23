type Tone = 'positive' | 'warning' | 'negative' | 'neutral';

export function StatusIndicator({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return (
    <span className={'status-indicator status-' + tone}>
      <span className="status-dot" aria-hidden="true" />
      {children}
    </span>
  );
}
