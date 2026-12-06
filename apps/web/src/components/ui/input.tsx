import * as React from 'react';
import { cn } from '@/lib/utils';

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      ref={ref}
      type={type}
      className={cn(
        'field flex h-10 w-full rounded-[0.7rem] px-3.5 text-[0.9375rem] text-foreground placeholder:text-muted-foreground/75 disabled:cursor-not-allowed disabled:opacity-50',
        'file:mr-3 file:rounded-full file:border-0 file:bg-primary/12 file:px-3 file:py-1 file:text-[0.8125rem] file:font-medium file:text-primary',
        type === 'file' && 'h-auto py-2',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    ref={ref}
    className={cn(
      'field w-full resize-none rounded-[0.7rem] px-3.5 py-2.5 text-[0.9375rem] leading-relaxed text-foreground placeholder:text-muted-foreground/75 disabled:opacity-50',
      className,
    )}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <div className={cn('relative', className)}>
      <select
        ref={ref}
        className="field h-10 w-full appearance-none rounded-[0.7rem] pl-3.5 pr-9 text-[0.9375rem] text-foreground disabled:opacity-50"
        {...props}
      >
        {children}
      </select>
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        className="pointer-events-none absolute right-3.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground"
      >
        <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  ),
);
Select.displayName = 'Select';
