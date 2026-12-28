import { useState } from 'react';
import { TextField } from './fields';

/** A secret that the server shows one time. */
export function ShowOnce({ label, value, onClose }: { label: string; value: string; onClose: () => void }) {
  const [isCopied, setIsCopied] = useState(false);
  return (
    <>
      <TextField
        name="secret"
        label={label}
        readOnly
        value={value}
        onFocus={(event) => event.target.select()}
      />
      <div className="actions end">
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setIsCopied(true);
          }}
        >
          {isCopied ? 'Copied' : 'Copy'}
        </button>
        <button className="primary" onClick={onClose}>
          I saved it
        </button>
      </div>
    </>
  );
}
