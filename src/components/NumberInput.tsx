import { useState } from 'react';
import type { InputHTMLAttributes } from 'react';

type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { type?: 'number' };

/**
 * A number field that keeps what is typed while it has focus. A plain controlled input bound to a
 * store that refuses out-of-range values snaps back on every keystroke on the way to a valid one
 * (typing 2700 passes through 2, 27, 270): this one shows the draft, passes every change on as
 * before, and shows the stored value again once it loses focus.
 */
export default function NumberInput({ value, onChange, onBlur, ...rest }: NumberInputProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      {...rest}
      type="number"
      value={draft ?? value ?? ''}
      onChange={(event) => {
        setDraft(event.target.value);
        onChange?.(event);
      }}
      onBlur={(event) => {
        setDraft(null);
        onBlur?.(event);
      }}
    />
  );
}
