'use client';

import { useId } from 'react';
import { cn } from '@/lib/utils';

/** Ryzels mark: a glass squircle holding a speech bubble with a spark. */
export function LogoMark({ size = 32, className }: { size?: number; className?: string }) {
  // Unique gradient ids: a hidden copy of the mark (e.g. desktop sidebar on mobile) must not own the defs
  const uid = useId().replace(/:/g, '');
  const fill = `rz-fill-${uid}`;
  const gloss = `rz-gloss-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={cn('shrink-0', className)} aria-hidden="true">
      <defs>
        <linearGradient id={fill} x1="8" y1="4" x2="58" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#6E6CF7" />
          <stop offset="0.55" stopColor="#0A84FF" />
          <stop offset="1" stopColor="#3FD0F2" />
        </linearGradient>
        <linearGradient id={gloss} x1="32" y1="0" x2="32" y2="34" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="17" fill={`url(#${fill})`} />
      <path d="M19 2h26c9.4 0 17 7.6 17 17v3C52 29 40 31 32 31S12 29 2 22v-3C2 9.6 9.6 2 19 2Z" fill={`url(#${gloss})`} />
      <path
        d="M20 22.5c0-3 2.4-5.5 5.5-5.5h13c3 0 5.5 2.5 5.5 5.5v10c0 3-2.5 5.5-5.5 5.5H31l-6.2 5.2c-.8.7-2 .1-2-1V38c-1.6-.9-2.8-2.6-2.8-4.6v-10.9Z"
        fill="#fff"
      />
      <path d="M32 21.6l1.5 4.1 4.1 1.5-4.1 1.5-1.5 4.1-1.5-4.1-4.1-1.5 4.1-1.5z" fill={`url(#${fill})`} />
      <rect x="2.5" y="2.5" width="59" height="59" rx="16.5" fill="none" stroke="#fff" strokeOpacity="0.35" />
    </svg>
  );
}

export function Logo({ className, size = 30 }: { className?: string; size?: number }) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark size={size} />
      <span className="font-display text-[1.1875rem] font-semibold tracking-[-0.02em]">Ryzels</span>
    </span>
  );
}
