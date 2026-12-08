import * as React from 'react';
import { cn } from '@/lib/utils';

/** Apple Settings-style inset grouped list. */
export function ListGroup({
  title,
  footer,
  children,
  className,
}: {
  title?: React.ReactNode;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('space-y-2', className)}>
      {title && <h2 className="px-4 text-[0.8125rem] font-medium text-muted-foreground">{title}</h2>}
      <div className="glass overflow-hidden rounded-2xl">
        <div className="divide-y divide-[hsl(var(--hairline))]">{children}</div>
      </div>
      {footer && <p className="px-4 text-[0.8125rem] leading-relaxed text-muted-foreground">{footer}</p>}
    </section>
  );
}

export function ListRow({
  label,
  description,
  icon,
  children,
  stacked,
  className,
  htmlFor,
}: {
  label: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  children?: React.ReactNode;
  /** Put the control under the label (for wide inputs). */
  stacked?: boolean;
  className?: string;
  htmlFor?: string;
}) {
  return (
    <div
      className={cn(
        'px-4 py-3.5',
        stacked ? 'space-y-2.5' : 'flex min-h-[3.25rem] items-center justify-between gap-4',
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        {icon && <div className="shrink-0">{icon}</div>}
        <div className="min-w-0">
          <label htmlFor={htmlFor} className="block text-[0.9375rem] leading-snug text-foreground">
            {label}
          </label>
          {description && (
            <p className="mt-0.5 text-[0.8125rem] leading-snug text-muted-foreground">{description}</p>
          )}
        </div>
      </div>
      {children && <div className={cn(stacked ? '' : 'shrink-0')}>{children}</div>}
    </div>
  );
}

/** Rounded-square tinted icon tile used in list rows (like iOS Settings). */
export function IconTile({ icon: Icon, tone = 'blue' }: { icon: React.ComponentType<{ className?: string }>; tone?: 'blue' | 'green' | 'orange' | 'indigo' | 'pink' | 'gray' | 'teal' | 'purple' | 'yellow' }) {
  const tones: Record<string, string> = {
    blue: 'from-[#5AC8FA] to-[#007AFF]',
    green: 'from-[#4CD964] to-[#28A745]',
    orange: 'from-[#FFB340] to-[#FF8A00]',
    indigo: 'from-[#8E8CF5] to-[#5E5CE6]',
    pink: 'from-[#FF7AA2] to-[#FF2D55]',
    gray: 'from-[#AEAEB2] to-[#8E8E93]',
    teal: 'from-[#6AE0E8] to-[#30B0C7]',
    purple: 'from-[#D69CF5] to-[#AF52DE]',
    yellow: 'from-[#FFD84D] to-[#F5A300]',
  };
  return (
    <div className={cn('flex h-[30px] w-[30px] items-center justify-center rounded-[8px] bg-gradient-to-b text-white shadow-[inset_0_1px_0_hsl(0_0%_100%/0.35)]', tones[tone])}>
      <Icon className="h-[17px] w-[17px]" />
    </div>
  );
}
