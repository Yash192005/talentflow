import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Eye, EyeOff, LoaderCircle } from 'lucide-react';

export function Brand({ href = '/' }: { href?: string }) {
  return (
    <a className="brand" href={href}>
      <span className="brand-mark" aria-hidden="true">
        T<span />
      </span>
      <span>
        TalentFlow <span className="brand-ai">AI</span>
      </span>
    </a>
  );
}

export function Field({
  label,
  error,
  hint,
  secret,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string | undefined;
  hint?: string;
  secret?: boolean;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div className="form-field">
      <label htmlFor={id}>{label}</label>
      <div className={secret ? 'field-input secret-input' : 'field-input'}>
        <input
          {...props}
          id={id}
          type={secret ? (shown ? 'text' : 'password') : props.type}
          aria-invalid={error ? true : undefined}
          aria-describedby={
            [hint ? id + '-hint' : null, error ? id + '-error' : null].filter(Boolean).join(' ') ||
            undefined
          }
        />
        {secret && (
          <button
            type="button"
            aria-label={(shown ? 'Hide ' : 'Show ') + label.toLowerCase()}
            onClick={() => setShown(!shown)}
            disabled={props.disabled}
          >
            {shown ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        )}
      </div>
      {hint && (
        <span className="field-hint" id={id + '-hint'}>
          {hint}
        </span>
      )}
      {error && (
        <span className="field-error" id={id + '-error'}>
          {error}
        </span>
      )}
    </div>
  );
}

export function ReadOnlyField({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  const id = useId();
  return (
    <div className="form-field">
      <label htmlFor={id}>{label}</label>
      <textarea
        id={id}
        className="readonly-field"
        rows={1}
        readOnly
        value={value}
        aria-describedby={id + '-hint'}
      />
      <span className="field-hint" id={id + '-hint'}>
        {hint}
      </span>
    </div>
  );
}

export function Feedback({
  children,
  positive = false,
}: {
  children: ReactNode;
  positive?: boolean;
}) {
  return children ? (
    <div
      className={'auth-feedback' + (positive ? ' feedback-positive' : '')}
      role={positive ? 'status' : 'alert'}
    >
      {children}
    </div>
  ) : null;
}
export function Pending({ children }: { children: ReactNode }) {
  return (
    <span className="pending-label" role="status">
      <LoaderCircle size={17} aria-hidden="true" />
      {children}
    </span>
  );
}
