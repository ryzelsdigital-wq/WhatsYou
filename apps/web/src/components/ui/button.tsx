import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full font-medium transition-[background-color,box-shadow,transform,opacity] duration-150 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring/25 disabled:pointer-events-none disabled:opacity-45 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        // Filled primary action
        default:
          'bg-primary text-primary-foreground shadow-[inset_0_1px_0_hsl(0_0%_100%/0.25),0_1px_2px_hsl(var(--primary)/0.3),0_6px_16px_-6px_hsl(var(--primary)/0.55)] hover:brightness-[1.06]',
        // Tinted glass secondary action
        outline:
          'glass text-foreground hover:bg-[hsl(var(--glass-bg)/0.85)]',
        secondary: 'bg-fill/15 text-foreground hover:bg-fill/25',
        ghost: 'text-foreground hover:bg-fill/12',
        link: 'h-auto rounded-md px-0 text-primary hover:underline',
        destructive: 'bg-destructive/12 text-destructive hover:bg-destructive/20',
        'destructive-solid': 'bg-destructive text-destructive-foreground hover:brightness-105',
      },
      size: {
        default: 'h-10 px-5 text-[0.9375rem]',
        sm: 'h-8 px-3.5 text-[0.8125rem]',
        lg: 'h-12 px-7 text-base',
        icon: 'h-9 w-9 p-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
  ),
);
Button.displayName = 'Button';

export { buttonVariants };
