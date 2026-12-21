import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Program } from '../data/types';
import { cls } from '../lib/util';
import { currentPalette, currentStyle, currentTheme, PALETTES, setPalette, setStyle, setTheme, STYLES, type Palette, type Style, type Theme } from '../lib/theme';

// ---------- icons (inline, stroke uses currentColor) ----------
const paths: Record<string, ReactNode> = {
  bell: <><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" /></>,
  menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
  x: <><path d="M18 6 6 18M6 6l12 12" /></>,
  plus: <><path d="M12 5v14M5 12h14" /></>,
  download: <><path d="M12 3v12m0 0 5-5m-5 5-5-5" /><path d="M5 21h14" /></>,
  upload: <><path d="M12 21V9m0 0 5 5m-5-5-5 5" /><path d="M5 3h14" /></>,
  check: <><path d="M20 6 9 17l-5-5" /></>,
  edit: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z" /></>,
  trash: <><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" /></>,
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>,
  move: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
  chevron: <><path d="m9 18 6-6-6-6" /></>,
  comment: <><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z" /></>,
  shield: <><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /><path d="m9 12 2 2 4-4" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  logout: <><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="m16 17 5-5-5-5M21 12H9" /></>,
  alert: <><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /></>,
  calendar: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
  key: <><circle cx="7.5" cy="15.5" r="4.5" /><path d="m10.7 12.3 9.3-9.3M17 6l3 3M15 8l2 2" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.8 1.8-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.8 1.8-1.8H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3Z" /><circle cx="7.5" cy="11" r="1" /><circle cx="10" cy="7" r="1" /><circle cx="14.5" cy="7" r="1" /></>,
};
export function Icon({ name, className = 'h-4 w-4' }: { name: keyof typeof paths | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

// ---------- program chip ----------
const progCls: Record<string, string> = {
  PME: 'bg-pme/10 text-pme ring-1 ring-inset ring-pme/30',
  PMF: 'bg-pmf/10 text-pmf ring-1 ring-inset ring-pmf/30',
  UNITED: 'bg-pmf/10 text-pmf ring-1 ring-inset ring-pmf/30',
};
/** PME / PMF tag. No tag: a dash, or a red "Missing" when the designation needs one (`need`). */
export function ProgramChip({ p, need }: { p: Program | ''; need?: boolean }) {
  if (!p) return need ? <span className="chip bg-danger-soft text-danger">Missing</span> : <span className="text-muted" title="No PME / PMF tag">—</span>;
  return <span className={cls('chip', progCls[p])}>{p}</span>;
}

// ---------- modal ----------
export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    const first = ref.current?.querySelector<HTMLElement>('input,select,textarea,button:not([data-close])');
    first?.focus();
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        className={cls('flex max-h-[92vh] w-full flex-col rounded-t-xl border border-line bg-surface shadow-xl sm:rounded-xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="font-display text-lg font-semibold">{title}</h2>
          <button data-close className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            <Icon name="x" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, htmlFor, hint, error, children }: { label: string; htmlFor: string; hint?: ReactNode; error?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <label className="label" htmlFor={htmlFor}>{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs text-danger">{error}</p> : hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function Notice({ kind = 'warn', children }: { kind?: 'warn' | 'danger' | 'info'; children: ReactNode }) {
  const c = kind === 'danger' ? 'bg-danger-soft text-danger' : kind === 'warn' ? 'bg-warn-soft text-warn' : 'bg-brand-soft text-brand';
  return (
    <div className={cls('flex gap-2 rounded-md px-3 py-2 text-sm', c)}>
      <Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function PageHead({ title, sub, actions, eyebrow }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && <div className="mb-1 text-xs font-medium uppercase tracking-wider text-muted">{eyebrow}</div>}
        <h1 className="font-display text-2xl font-semibold leading-tight">{title}</h1>
        {sub && <div className="mt-1 text-sm text-muted">{sub}</div>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Stat({ label, value, tone, onClick, sub }: { label: string; value: ReactNode; tone?: 'pme' | 'pmf' | 'common' | 'danger' | 'ok'; onClick?: () => void; sub?: ReactNode }) {
  const toneCls = tone === 'pme' ? 'text-pme' : tone === 'pmf' ? 'text-pmf' : tone === 'common' ? 'text-common' : tone === 'danger' ? 'text-danger' : tone === 'ok' ? 'text-ok' : 'text-ink';
  const inner = (
    <>
      <div className="truncate text-[11px] font-medium uppercase tracking-wide text-muted sm:text-xs">{label}</div>
      <div className={cls('num mt-1 font-display text-2xl font-semibold', toneCls)}>{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </>
  );
  return onClick ? (
    <button onClick={onClick} className="panel flex min-w-0 flex-col items-start justify-start px-2.5 py-2 text-left hover:border-brand sm:px-3 sm:py-2.5">{inner}</button>
  ) : (
    <div className="panel min-w-0 px-2.5 py-2 sm:px-3 sm:py-2.5">{inner}</div>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[] }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto border-b border-line" role="tablist">
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          aria-selected={value === it.value}
          onClick={() => onChange(it.value)}
          className={cls('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium', value === it.value ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink')}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Clickable number for drill-downs. */
export function NumLink({ n, onClick, tone }: { n: number; onClick?: () => void; tone?: string }) {
  if (!onClick || n === 0) return <span className={cls('num', n === 0 ? 'text-muted' : tone)}>{n.toLocaleString('en-US')}</span>;
  return (
    <button onClick={onClick} className={cls('num link font-medium', tone)}>
      {n.toLocaleString('en-US')}
    </button>
  );
}

/** Light / dark switch for the top bar and the sign-in page. */
export function ThemeToggle({ className }: { className?: string }) {
  const [t, setT] = useState<Theme>(currentTheme);
  useEffect(() => {
    // follow the device while the person has not picked a theme
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const on = () => setT(currentTheme());
    mq?.addEventListener?.('change', on);
    return () => mq?.removeEventListener?.('change', on);
  }, []);
  const next: Theme = t === 'dark' ? 'light' : 'dark';
  const label = next === 'dark' ? 'Dark theme' : 'Light theme';
  return (
    <button
      className={cls('btn btn-ghost btn-sm', className)}
      onClick={() => { setTheme(next); setT(next); }}
      title={`Switch to ${label.toLowerCase()}`}
      aria-label={`Switch to ${label.toLowerCase()}`}
    >
      <Icon name={t === 'dark' ? 'sun' : 'moon'} />
    </button>
  );
}

/** Look picker: style (Standard, Clear, Enterprise) and, for Standard, the colour palette. Works with the light / dark button. */
export function PalettePicker({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [p, setP] = useState<Palette>(currentPalette);
  const [st, setSt] = useState<Style>(currentStyle);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const row = (on: boolean, onClick: () => void, swatch: ReactNode, name: string, hint: string, key: string) => (
    <button key={key} role="radio" aria-checked={on} onClick={onClick}
      className={cls('flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left', on ? 'bg-brand-soft' : 'hover:bg-sunken')}>
      {swatch}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{name}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
      {on && <Icon name="check" className="h-4 w-4 text-brand" />}
    </button>
  );
  const STYLE_SWATCH: Record<Style, [string, string, string]> = {
    standard: ['#16654E', '#F5F7F3', '8px'], clear: ['#0B0C0C', '#1D70B8', '0'], enterprise: ['#161616', '#0F62FE', '0'],
  };
  return (
    <div ref={box} className={cls('relative', className)}>
      <button className="btn btn-ghost btn-sm" onClick={() => setOpen((o) => !o)} title="Look" aria-label="Look and colours" aria-expanded={open}>
        <Icon name="palette" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-[18rem] rounded-lg border border-line bg-surface p-1.5 text-ink shadow-xl">
          <div role="radiogroup" aria-label="Style">
            <div className="px-2 pb-1 pt-0.5 text-xs font-semibold text-muted">Style</div>
            {STYLES.map((x) => row(st === x.id, () => { setStyle(x.id); setSt(x.id); },
              <span aria-hidden="true" className="h-7 w-7 shrink-0 border border-line" style={{ borderRadius: STYLE_SWATCH[x.id][2], background: `linear-gradient(180deg, ${STYLE_SWATCH[x.id][0]} 0 45%, ${STYLE_SWATCH[x.id][1]} 45% 100%)` }} />,
              x.name, x.hint, x.id))}
          </div>
          <div role="radiogroup" aria-label="Colours" className="mt-1 border-t border-line pt-1">
            <div className="px-2 pb-1 pt-0.5 text-xs font-semibold text-muted">Colours {st !== 'standard' && <span className="font-normal">(switches to Standard)</span>}</div>
            {PALETTES.map((x) => row(st === 'standard' && p === x.id, () => { setPalette(x.id); setP(x.id); setSt('standard'); },
              <span aria-hidden="true" className="h-7 w-7 shrink-0 rounded-full border border-line" style={{ background: `linear-gradient(135deg, ${x.swatch[0]} 0 50%, ${x.swatch[1]} 50% 100%)` }} />,
              x.name, x.hint, x.id))}
          </div>
          <p className="px-2 pb-1 pt-1.5 text-[11px] text-muted">Saved on this device. The sun / moon button switches light and dark.</p>
        </div>
      )}
    </div>
  );
}
