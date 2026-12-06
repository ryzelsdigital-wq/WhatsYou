'use client';

import { useEffect, useState } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { Segmented } from '@/components/ui/segmented';

type ThemeChoice = 'system' | 'light' | 'dark';
const STORAGE_KEY = 'ryzels-theme';

function apply(choice: ThemeChoice) {
  const dark =
    choice === 'dark' ||
    (choice === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

export function useTheme(): [ThemeChoice, (t: ThemeChoice) => void] {
  const [theme, setTheme] = useState<ThemeChoice>('system');

  useEffect(() => {
    try {
      setTheme((localStorage.getItem(STORAGE_KEY) as ThemeChoice | null) ?? 'system');
    } catch {
      // Storage unavailable (private mode); stay on system
    }
  }, []);

  useEffect(() => {
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => apply('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);

  const update = (t: ThemeChoice) => {
    setTheme(t);
    try {
      localStorage.setItem(STORAGE_KEY, t);
    } catch {
      // Ignore storage errors
    }
    apply(t);
  };
  return [theme, update];
}

export function ThemeToggle({ className }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  return (
    <Segmented
      aria-label="Appearance"
      size="sm"
      className={className}
      value={theme}
      onChange={setTheme}
      options={[
        { value: 'light', label: <span className="sr-only">Light</span>, icon: Sun },
        { value: 'system', label: <span className="sr-only">Automatic</span>, icon: Monitor },
        { value: 'dark', label: <span className="sr-only">Dark</span>, icon: Moon },
      ]}
    />
  );
}
