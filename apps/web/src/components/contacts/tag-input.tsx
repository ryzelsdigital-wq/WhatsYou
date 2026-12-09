'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Chips plus a text box; Enter or comma adds a tag. Suggests tags already in use. */
export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder = 'Add a tag',
  autoFocus,
}: {
  value: string[];
  onChange: (tags: string[]) => void;
  suggestions?: string[];
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const add = (raw: string) => {
    const t = raw.trim().slice(0, 40);
    if (t && !value.some((v) => v.toLowerCase() === t.toLowerCase()) && value.length < 30) onChange([...value, t]);
    setText('');
  };
  const matches = suggestions
    .filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()))
    .filter((s) => !text || s.toLowerCase().includes(text.toLowerCase()))
    .slice(0, 8);

  return (
    <div className="space-y-2">
      <div className="field flex min-h-10 flex-wrap items-center gap-1.5 rounded-xl px-2 py-1.5">
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-full bg-primary/12 py-0.5 pl-2.5 pr-1 text-[0.8125rem] font-medium text-primary">
            {t}
            <button
              type="button"
              aria-label={`Remove ${t}`}
              className="rounded-full p-0.5 hover:bg-primary/15"
              onClick={() => onChange(value.filter((v) => v !== t))}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </span>
        ))}
        <input
          aria-label="Add a tag"
          autoFocus={autoFocus}
          className="min-w-[8rem] flex-1 bg-transparent px-1 py-0.5 text-[0.9375rem] outline-none placeholder:text-muted-foreground"
          placeholder={value.length ? '' : placeholder}
          value={text}
          maxLength={40}
          onChange={(e) => {
            if (e.target.value.endsWith(',')) add(e.target.value.slice(0, -1));
            else setText(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add(text);
            } else if (e.key === 'Backspace' && !text && value.length) {
              onChange(value.slice(0, -1));
            }
          }}
          onBlur={() => text && add(text)}
        />
      </div>
      {matches.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {matches.map((s) => (
            <button
              key={s}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => add(s)}
              className={cn('rounded-full border border-[hsl(var(--hairline))] px-2.5 py-0.5 text-[0.75rem] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground')}
            >
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
