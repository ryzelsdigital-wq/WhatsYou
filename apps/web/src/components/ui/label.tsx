import * as React from 'react';
import { cn } from '@/lib/utils';

export function Label({ className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn('text-[0.8125rem] font-medium text-muted-foreground peer-disabled:opacity-60', className)}
      {...props}
    />
  );
}
