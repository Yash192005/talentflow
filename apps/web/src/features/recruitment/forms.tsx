import { useId } from 'react';
export function Input({
  name,
  label,
  error,
  type = 'text',
  initial,
  required = false,
}: {
  name: string;
  label: string;
  error?: string | undefined;
  type?: string;
  initial?: string | null | undefined;
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="form-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name}
        type={type}
        defaultValue={initial ?? ''}
        required={required}
        aria-invalid={!!error}
        aria-describedby={error ? id + '-error' : undefined}
      />
      {error && (
        <span className="field-error" id={id + '-error'}>
          {error}
        </span>
      )}
    </div>
  );
}
export function Notes({ error }: { error?: string | undefined }) {
  const id = useId();
  return (
    <div className="form-field">
      <label htmlFor={id}>Cover letter (optional)</label>
      <textarea
        id={id}
        name="coverLetter"
        rows={5}
        maxLength={4000}
        aria-invalid={!!error}
        aria-describedby={error ? id + '-error' : undefined}
      />
      {error && (
        <span className="field-error" id={id + '-error'}>
          {error}
        </span>
      )}
    </div>
  );
}
export function FileField({
  error,
  onChange,
}: {
  error?: string | undefined;
  onChange: (file: File | null) => void;
}) {
  const id = useId();
  return (
    <div className="form-field">
      <label htmlFor={id}>Resume PDF (optional)</label>
      <input
        id={id}
        type="file"
        accept=".pdf,application/pdf"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
        aria-invalid={!!error}
        aria-describedby={id + '-hint'}
      />
      <span id={id + '-hint'} className={error ? 'field-error' : 'field-hint'}>
        {error ?? 'PDF up to 5 MiB. The server may enforce a lower limit.'}
      </span>
    </div>
  );
}
