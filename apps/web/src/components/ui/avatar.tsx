import { cn } from '@/lib/utils';

// Soft, Apple-like gradient pairs; picked deterministically per name
const GRADIENTS = [
  'from-[#5AC8FA] to-[#007AFF]',
  'from-[#A78BFA] to-[#5E5CE6]',
  'from-[#34C759] to-[#30B0C7]',
  'from-[#FF9F0A] to-[#FF6B35]',
  'from-[#FF6482] to-[#E8457A]',
  'from-[#64D2FF] to-[#5E5CE6]',
  'from-[#8E8E93] to-[#636366]',
];

function hash(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return h;
}

function initials(name: string): string {
  const letters = Array.from(name.replace(/[^\p{L}\p{N}\s]/gu, '').trim());
  if (letters.length === 0) return '#';
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/);
  if (words.length >= 2) return (Array.from(words[0]!)[0]! + Array.from(words[1]!)[0]!).toUpperCase();
  return letters.slice(0, 2).join('').toUpperCase();
}

export function Avatar({ name, size = 40, className }: { name: string; size?: number; className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex shrink-0 select-none items-center justify-center rounded-full bg-gradient-to-br font-semibold text-white shadow-[inset_0_1px_0_hsl(0_0%_100%/0.3)]',
        GRADIENTS[hash(name) % GRADIENTS.length],
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initials(name)}
    </div>
  );
}
