export type Theme = 'light' | 'dark';

export const themePreferenceKey = 'sargcrm:theme';

export function applyThemePreference(): Theme {
  const theme = localStorage.getItem(themePreferenceKey) === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  return theme;
}
