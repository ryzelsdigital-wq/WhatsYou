'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

interface SegmentedProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<{ value: T; label: React.ReactNode; icon?: React.ComponentType<{ className?: string }> }>;
  size?: 'sm' | 'md';
  className?: string;
  'aria-label'?: string;
}

/** Apple-style segmented control. */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  size = 'md',
  className,
  ...rest
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      className={cn('inline-flex items-center gap-0.5 rounded-[0.7rem] bg-fill/12 p-[3px]', className)}
      {...rest}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              'inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[0.55rem] font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              size === 'sm' ? 'h-7 px-2.5 text-[0.8125rem]' : 'h-8 px-3.5 text-[0.875rem]',
              active
                ? 'bg-card text-foreground shadow-[0_1px_3px_hsl(0_0%_0%/0.12),0_1px_1px_hsl(0_0%_0%/0.04)] dark:bg-[hsl(240_3%_30%)]'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {Icon && <Icon className="h-3.5 w-3.5" />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
