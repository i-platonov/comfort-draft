import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import NumberInput from './NumberInput';

/** Bound like the wall height: the store keeps only values from 500 to 10 000. */
function Bounded() {
  const [stored, setStored] = useState(2600);
  return (
    <>
      <NumberInput
        aria-label="height"
        value={stored}
        onChange={(event) => {
          const value = Number(event.target.value);
          if (value >= 500 && value <= 10000) setStored(value);
        }}
      />
      <output>{stored}</output>
    </>
  );
}

describe('NumberInput', () => {
  it('keeps the digits typed on the way to a value the store accepts', () => {
    render(<Bounded />);
    const input = screen.getByLabelText('height') as HTMLInputElement;
    fireEvent.focus(input);
    for (const typed of ['', '2', '27', '270', '2700']) {
      fireEvent.change(input, { target: { value: typed } });
      expect(input.value).toBe(typed);
    }
    expect(screen.getByRole('status').textContent).toBe('2700');
  });

  it('shows the stored value again once it loses focus', () => {
    render(<Bounded />);
    const input = screen.getByLabelText('height') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '27' } });
    expect(input.value).toBe('27');
    fireEvent.blur(input);
    expect(input.value).toBe('2600');
  });
});
