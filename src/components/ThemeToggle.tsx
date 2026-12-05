import React from 'react';
import { useAppStore } from '../store/useAppStore';
import { MoonIcon, SunIcon } from './Icons';

export const ThemeToggle: React.FC = () => {
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const isDark = theme === 'dark';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
      onClick={toggleTheme}
      className="motion-transition inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-subtle)] active:scale-[0.98]"
    >
      {isDark ? <SunIcon className="w-4 h-4" /> : <MoonIcon className="w-4 h-4" />}
      <span className="hidden sm:inline">{isDark ? 'Terang' : 'Gelap'}</span>
    </button>
  );
};
