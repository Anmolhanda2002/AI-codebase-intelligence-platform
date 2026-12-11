'use client';
import * as React from 'react';
import { cn } from '@/lib/utils';

interface OtpInputProps {
  length?: number;
  value: string;
  onChange: (value: string) => void;
  /** Called once every box is filled. */
  onComplete?: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
}

/** One-time-code input: one box per digit, auto-advance, backspace, arrow keys and paste of the whole code. */
export function OtpInput({ length = 6, value, onChange, onComplete, disabled, invalid, autoFocus }: OtpInputProps) {
  const refs = React.useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  React.useEffect(() => {
    if (autoFocus) refs.current[0]?.focus();
  }, [autoFocus]);

  const focus = (i: number) => refs.current[Math.max(0, Math.min(length - 1, i))]?.focus();

  const commit = (next: string, focusIndex?: number) => {
    const clean = next.replace(/\D/g, '').slice(0, length);
    onChange(clean);
    if (focusIndex !== undefined) focus(focusIndex);
    if (clean.length === length) onComplete?.(clean);
  };

  const handleInput = (i: number, raw: string) => {
    const typed = raw.replace(/\D/g, '');
    if (!typed) return;
    if (typed.length > 1) {
      // Autofill or paste into one box: spread it from this position.
      const merged = (value.slice(0, i) + typed).slice(0, length);
      commit(merged, merged.length);
      return;
    }
    const arr = digits.slice();
    arr[i] = typed;
    commit(arr.join('').slice(0, length), i + 1);
  };

  const handleKey = (i: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      const arr = digits.slice();
      if (arr[i]) {
        arr[i] = '';
        commit(arr.join(''), i);
      } else if (i > 0) {
        arr[i - 1] = '';
        commit(arr.join(''), i - 1);
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focus(i - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focus(i + 1);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, length);
    if (!pasted) return;
    e.preventDefault();
    commit(pasted, Math.min(pasted.length, length - 1));
  };

  return (
    <div role="group" aria-label="Verification code" className="flex justify-between gap-2">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          value={d}
          onChange={(e) => handleInput(i, e.target.value)}
          onKeyDown={(e) => handleKey(i, e)}
          onPaste={handlePaste}
          onFocus={(e) => e.target.select()}
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          pattern="[0-9]*"
          maxLength={length}
          disabled={disabled}
          aria-label={`Digit ${i + 1} of ${length}`}
          aria-invalid={invalid || undefined}
          className={cn(
            'h-12 w-full min-w-0 rounded-lg border bg-bg/60 text-center font-mono text-xl font-semibold tabular-nums transition-all',
            'focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/15 disabled:opacity-50',
            d && 'border-primary/50 bg-primary/5',
            invalid && 'border-danger/60 bg-danger/5 focus:border-danger focus:ring-danger/15',
          )}
        />
      ))}
    </div>
  );
}
