import * as React from 'react';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Inline status message. */
export function Notice({
  tone = 'info',
  children,
  className,
}: {
  tone?: 'info' | 'success' | 'error' | 'warning';
  children: React.ReactNode;
  className?: string;
}) {
  const styles = {
    info: 'bg-primary/10 text-primary',
    success: 'bg-success/12 text-[hsl(135_60%_30%)] dark:text-success',
    error: 'bg-destructive/10 text-destructive',
    warning: 'bg-warning/14 text-[hsl(30_100%_35%)] dark:text-warning',
  }[tone];
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'info' ? Info : AlertCircle;
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-xl px-3.5 py-2.5 text-[0.875rem] leading-snug', styles, className)}>
      <Icon className="mt-[1px] h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
