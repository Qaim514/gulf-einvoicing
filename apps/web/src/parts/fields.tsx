import { type ReactNode, useId } from 'react';
import type { ApiError } from '../api';

interface FieldProps {
  label: string;
  name: string;
  error?: ApiError | null;
  /** The name of this field in the server's answer, when it differs. */
  errorName?: string;
  hint?: string;
  wide?: boolean;
}
type InputProps = FieldProps & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'name'>;

function Frame({
  id,
  label,
  message,
  hint,
  wide,
  children,
}: {
  id: string;
  label: string;
  message?: string;
  hint?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={wide ? 'field wide' : 'field'}>
      <label htmlFor={id}>{label}</label>
      {children}
      {message ? (
        <p className="field-error" id={`${id}-note`}>
          {message}
        </p>
      ) : (
        hint && (
          <p className="hint" id={`${id}-note`}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export function TextField({ label, name, error, errorName, hint, wide, ...input }: InputProps) {
  const id = useId();
  const message = error?.at(errorName ?? name);
  return (
    <Frame {...{ id, label, message, hint, wide }}>
      <input
        id={id}
        name={name}
        aria-invalid={!!message}
        aria-describedby={message || hint ? `${id}-note` : undefined}
        {...input}
      />
    </Frame>
  );
}

type SelectProps = FieldProps & {
  options: readonly { code: string; label: string }[];
  /** Adds an empty choice with this text. */
  empty?: string;
} & Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'name'>;

export function SelectField({
  label,
  name,
  error,
  errorName,
  hint,
  wide,
  options,
  empty,
  ...select
}: SelectProps) {
  const id = useId();
  const message = error?.at(errorName ?? name);
  return (
    <Frame {...{ id, label, message, hint, wide }}>
      <select id={id} name={name} aria-invalid={!!message} {...select}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((option) => (
          <option key={option.code} value={option.code}>
            {option.label}
          </option>
        ))}
      </select>
    </Frame>
  );
}

/** Reads a whole form. Empty boxes become empty text, which the server treats as "no value". */
export const readForm = (form: HTMLFormElement): Record<string, string> =>
  Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, String(value)]));

/** Shows an error that belongs to no single field. */
export function FormError({ error }: { error: ApiError | null }) {
  if (!error) return null;
  return (
    <p className="notice bad" role="alert">
      {error.message}
    </p>
  );
}
