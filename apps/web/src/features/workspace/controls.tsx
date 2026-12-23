import { useEffect, useId, useRef, type ReactNode, type Ref } from 'react';
import type { ManagedRole, OrganizationRole } from '@talentflow/shared';
import { Feedback, Pending } from '../../components/auth-controls';
import { roleText } from './state';

const formatter = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const eventFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});
export function DateValue({ value, time = false }: { value: string; time?: boolean }) {
  return (
    <time dateTime={value}>{(time ? eventFormatter : formatter).format(new Date(value))}</time>
  );
}
export function Role({ role }: { role: OrganizationRole }) {
  return <span className="workspace-role">{roleText[role]}</span>;
}
export function RoleSelect({
  roles,
  name = 'role',
  value,
  onChange,
  disabled,
}: {
  roles: readonly ManagedRole[];
  name?: string;
  value: ManagedRole;
  onChange: (role: ManagedRole) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="form-field">
      <label htmlFor={id}>Membership role</label>
      <select
        id={id}
        name={name}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          const role = roles.find((option) => option === event.currentTarget.value);
          if (role) onChange(role);
        }}
      >
        {roles.map((role) => (
          <option value={role} key={role}>
            {roleText[role]}
          </option>
        ))}
      </select>
    </div>
  );
}

export function Heading({
  title,
  description,
  children,
  headingRef,
}: {
  title: string;
  headingRef?: Ref<HTMLHeadingElement> | undefined;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="workspace-heading">
      <div>
        <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined}>
          {title}
        </h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}

export function ErrorPanel({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="workspace-panel workspace-stack">
      <Feedback>{message}</Feedback>
      {retry && (
        <div>
          <button type="button" className="action secondary" onClick={retry}>
            Try again
          </button>
        </div>
      )}
    </div>
  );
}

export function Confirm({
  title,
  description,
  action,
  danger = false,
  busy,
  error,
  onClose,
  onConfirm,
  children,
}: {
  title: string;
  description: string;
  action: string;
  danger?: boolean;
  busy: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement;
    dialog.showModal();
    cancel.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="session-dialog"
      aria-labelledby={id}
      aria-describedby={id + '-details'}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id={id}>{title}</h2>
      <p id={id + '-details'}>{description}</p>
      {children}
      <Feedback>{error}</Feedback>
      <div className="dialog-actions">
        <button
          ref={cancel}
          className="action secondary"
          type="button"
          onClick={onClose}
          disabled={busy}
        >
          Cancel
        </button>
        <button
          className={'action ' + (danger ? 'danger' : 'primary')}
          type="button"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? <Pending>Saving…</Pending> : action}
        </button>
      </div>
    </dialog>
  );
}

export function More({ pending, more }: { pending: boolean; more: () => void }) {
  return (
    <div className="workspace-pagination">
      <button className="action secondary" type="button" onClick={more} disabled={pending}>
        {pending ? <Pending>Loading…</Pending> : 'Load more'}
      </button>
    </div>
  );
}
