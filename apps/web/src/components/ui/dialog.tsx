'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Centered dialog (or a right-side panel with `side`). Closes on Escape and on the backdrop.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  side = false,
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  side?: boolean;
  className?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Move focus into the dialog for keyboard and screen-reader users
    panel.current?.querySelector<HTMLElement>('input, textarea, select, button:not([data-close])')?.focus();
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[100] flex" role="presentation">
      <button
        type="button"
        aria-label="Close"
        data-close
        tabIndex={-1}
        className="absolute inset-0 cursor-default bg-black/30 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        className={cn(
          'glass-strong relative flex max-h-full flex-col overflow-hidden',
          side
            ? 'ml-auto h-full w-full max-w-md rounded-l-[1.5rem] animate-sheet-in sm:my-3 sm:mr-3 sm:h-[calc(100%-1.5rem)] sm:rounded-[1.5rem]'
            : 'm-auto w-[calc(100%-2rem)] max-w-md rounded-[1.5rem] animate-sheet-in',
          className,
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[hsl(var(--hairline))] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-[1.0625rem] font-semibold tracking-[-0.01em]">{title}</h2>
            {description && <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">{description}</p>}
          </div>
          <button
            type="button"
            data-close
            aria-label="Close"
            onClick={onClose}
            className="-mr-1 rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-fill/15 hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-[hsl(var(--hairline))] px-5 py-3.5">{footer}</div>}
      </div>
    </div>
  );
}
