import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { applyThemePreference, themePreferenceKey, type Theme } from '../theme';

export function ThemeToggle({ className = 'icon-button theme-toggle' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(applyThemePreference);

  function toggleTheme() {
    const nextTheme: Theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = nextTheme;
    localStorage.setItem(themePreferenceKey, nextTheme);
    setTheme(nextTheme);
  }

  return (
    <button type="button" className={className} onClick={toggleTheme}
      aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
      title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
      aria-pressed={theme === 'dark'}>
      {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  );
}
