'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

interface SwitchProps {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  'aria-label'?: string;
  className?: string;
}

/** iOS-style toggle. */
export function Switch({ checked, onCheckedChange, disabled, className, ...rest }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onCheckedChange(!checked)}
      className={cn(
        'relative inline-flex h-[31px] w-[51px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/25 disabled:cursor-not-allowed disabled:opacity-45',
        checked ? 'bg-success' : 'bg-fill/25',
        className,
      )}
      {...rest}
    >
      <span
        className={cn(
          'pointer-events-none block h-[27px] w-[27px] rounded-full bg-white shadow-[0_3px_8px_hsl(0_0%_0%/0.15),0_1px_1px_hsl(0_0%_0%/0.16)] transition-transform duration-200 [transition-timing-function:cubic-bezier(0.3,1.3,0.6,1)]',
          checked ? 'translate-x-[22px]' : 'translate-x-[2px]',
        )}
      />
    </button>
  );
}
