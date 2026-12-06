import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[0.75rem] font-medium leading-none',
  {
    variants: {
      variant: {
        default: 'bg-primary/12 text-primary',
        secondary: 'bg-fill/14 text-muted-foreground',
        destructive: 'bg-destructive/12 text-destructive',
        warning: 'bg-warning/15 text-[hsl(30_100%_38%)] dark:text-warning',
        success: 'bg-success/15 text-[hsl(135_60%_32%)] dark:text-success',
        outline: 'border border-[hsl(var(--hairline))] text-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}
