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

// Colour palettes (v2.3.1), on <html data-palette="…">; Padakhep purple is the default since v2.4.20 (no attribute).
export type Palette = 'padakhep' | 'paddy' | 'neel' | 'slate' | 'contrast';
const PKEY = 'pmuk.palette';
export const PALETTES: { id: Palette; name: string; hint: string; swatch: [string, string] }[] = [
  { id: 'padakhep', name: 'Padakhep purple', hint: 'The PMUK default, from the Padakhep logo', swatch: ['#64469A', '#F7F5FA'] },
  { id: 'paddy', name: 'Paddy green', hint: 'The old site colour', swatch: ['#16654E', '#F5F7F3'] },
  { id: 'neel', name: 'Neel indigo', hint: 'Deep indigo, after Bengal’s old dye', swatch: ['#373087', '#F4F5FA'] },
  { id: 'slate', name: 'Slate', hint: 'Quiet grey-blue for long days of tables', swatch: ['#26466C', '#F3F4F6'] },
  { id: 'contrast', name: 'High contrast', hint: 'Easiest to read on bright or older screens', swatch: ['#000000', '#FFFFFF'] },
];
function savedPalette(): Palette {
  try {
    const v = localStorage.getItem(PKEY) as Palette | null;
    return v && PALETTES.some((p) => p.id === v) ? v : 'padakhep';
  } catch {
    return 'padakhep';
  }
}
export const currentPalette = (): Palette => (document.documentElement.dataset.palette as Palette | undefined) ?? savedPalette();
export function applySavedPalette() {
  const p = savedPalette();
  if (p !== 'padakhep') document.documentElement.dataset.palette = p;
}
export function setPalette(p: Palette) {
  try { localStorage.setItem(PKEY, p); } catch { /* private window: works for this visit only */ }
  // choosing a colour means the Standard style
  try { localStorage.setItem('pmuk.style', 'standard'); } catch { /* private window */ }
  delete document.documentElement.dataset.style;
  if (p === 'padakhep') delete document.documentElement.dataset.palette;
  else document.documentElement.dataset.palette = p;
}

// Styles (v2.3.2), on <html data-style="…">: Standard (no attribute), Clear (GOV.UK), Enterprise (IBM Carbon).
// A style other than Standard brings its own colours, so the palette is set aside while it is on.
export type Style = 'standard' | 'clear' | 'enterprise';
const SKEY = 'pmuk.style';
export const STYLES: { id: Style; name: string; hint: string }[] = [
  { id: 'standard', name: 'Standard', hint: 'Rounded and soft; pick a colour below' },
  { id: 'clear', name: 'Clear', hint: 'Plain and big, like GOV.UK — easiest for new users' },
  { id: 'enterprise', name: 'Enterprise', hint: 'Square and dense, like IBM software — best for long tables' },
];
function savedStyle(): Style {
  try {
    const v = localStorage.getItem(SKEY) as Style | null;
    return v && STYLES.some((x) => x.id === v) ? v : 'standard';
  } catch {
    return 'standard';
  }
}
export const currentStyle = (): Style => (document.documentElement.dataset.style as Style | undefined) ?? 'standard';
function paint(st: Style, pal: Palette) {
  const d = document.documentElement.dataset;
  if (st === 'standard') delete d.style; else d.style = st;
  if (st !== 'standard' || pal === 'padakhep') delete d.palette; else d.palette = pal;
}
export function applySavedStyle() { paint(savedStyle(), savedPalette()); }
export function setStyle(st: Style) {
  paint(st, savedPalette());
  try { localStorage.setItem(SKEY, st); } catch { /* private window */ }
}
