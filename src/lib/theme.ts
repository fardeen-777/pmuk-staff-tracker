// Light / dark theme. Until the person picks one, the app follows the device setting.
// The choice is kept in this browser only (localStorage) and set on <html data-theme="…">, which index.css reads.
export type Theme = 'light' | 'dark';
const KEY = 'pmuk.theme';

function saved(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}
const system = (): Theme => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

/** The theme on screen now. */
export const currentTheme = (): Theme => (document.documentElement.dataset.theme as Theme | undefined) ?? saved() ?? system();

/** Call once before the first render, so the page never flashes in the wrong theme. */
export function applySavedTheme() {
  const t = saved();
  if (t) document.documentElement.dataset.theme = t;
}

export function setTheme(t: Theme) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* private window: works for this visit only */ }
}
