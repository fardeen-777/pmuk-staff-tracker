import markUrl from '../assets/padakhep-mark.png';
import logoUrl from '../assets/padakhep-logo.png';
import { useEffect, useState } from 'react';
import * as store from '../data/store';
import { S } from '../strings';
import { cls } from '../lib/util';
import { Notice, PalettePicker, ThemeToggle } from '../components/ui';

type Demo = { role: string; username: string; password: string; who: string };

export function Login({ onLoggedIn, message }: { onLoggedIn: () => Promise<void>; message?: string }) {
  const [username, setU] = useState('');
  const [password, setP] = useState('');
  const [remember, setR] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [demo, setDemo] = useState<Demo[]>([]);
  useEffect(() => {
    store.demoLogins().then(setDemo).catch(() => setDemo([]));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      await store.login(username, password, remember);
      await onLoggedIn();
    } catch (x) {
      setErr((x as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-bg">
      <div className="absolute right-[max(12px,env(safe-area-inset-right,0px))] top-[calc(env(safe-area-inset-top,0px)+12px)] flex items-center gap-1">
        <PalettePicker />
        <ThemeToggle />
      </div>
      <div className="gutter mx-auto grid min-h-screen max-w-5xl items-center gap-8 py-8 md:grid-cols-[1.1fr_1fr]">
        <section className="min-w-0">
          <div className="mb-6">
            <Logo className="w-56 max-w-full" />
            <div className="mt-3 font-display text-xl font-semibold leading-none">{S.appName}</div>
            <div className="mt-1 text-xs text-muted">{S.orgName}</div>
          </div>
          <h1 className="font-display text-3xl font-semibold leading-tight md:text-4xl">One roster for every Region, Area Office and Branch.</h1>
          <p className="mt-3 max-w-md text-muted">{S.loginIntro} Branch Managers keep their own roster; Area and Regional Managers see their offices; HO HRM sees every change as it happens.</p>

          <div className="mt-6 hidden max-w-md rounded-lg border border-line bg-surface p-4 md:block" aria-label="How a Staff ID reads">
            <div className="text-xs font-medium uppercase tracking-wide text-muted">Reading a Staff ID</div>
            <div className="mt-2 flex items-baseline gap-0.5 font-mono text-2xl tracking-wider">
              <span className="text-muted">020159</span>
              <span className="rounded bg-brand-soft px-1 text-brand">03</span>
              <span className="rounded bg-brand-soft px-1 text-brand">24</span>
            </div>
            <div className="mt-1 text-sm text-muted">Last four digits are the joining month and year → <span className="text-ink">Joined: Mar 2024</span>. IDs are kept as text, so the leading zero stays.</div>
          </div>
        </section>

        <section className="min-w-0">
          <form onSubmit={submit} className="panel p-5 shadow-sm">
            <h2 className="font-display text-xl font-semibold">{S.loginTitle}</h2>
            {message && <div className="mt-3"><Notice kind="info">{message}</Notice></div>}
            <div className="mt-4 space-y-3">
              <div>
                <label className="label" htmlFor="login-user">Staff ID</label>
                <input id="login-user" className="input font-mono" inputMode="text" autoComplete="username" autoCapitalize="none" placeholder="e.g. 0201590324" value={username} onChange={(e) => setU(e.target.value)} required />
              </div>
              <div>
                <label className="label" htmlFor="login-pass">{S.password}</label>
                <input id="login-pass" type="password" className="input" autoComplete="current-password" value={password} onChange={(e) => setP(e.target.value)} required />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input id="login-remember" type="checkbox" checked={remember} onChange={(e) => setR(e.target.checked)} className="h-4 w-4 accent-[rgb(var(--brand))]" />
                {S.rememberMe}
              </label>
              <p className="text-xs text-muted">For Branch Managers, Area Managers, Regional Managers, HR&Admin and HO. Your password comes from HO HRM; if you forget it, ask HO HRM to reset it.</p>
              {err && <p className="text-sm text-danger" role="alert">{err}</p>}
              <button className="btn btn-primary w-full py-2" disabled={busy}>{busy ? S.signingIn : S.signIn}</button>
            </div>
          </form>

          {demo.length > 0 && (
            <details className="panel mt-3 p-0" open>
              <summary className="cursor-pointer select-none px-4 py-2.5 text-sm font-medium">{S.demoAccounts}</summary>
              <div className="border-t border-line px-4 py-3">
                <p className="mb-2 text-xs text-muted">{S.demoNote} These are invented staff in the Barishal demo data. Tap a row to fill the form.</p>
                <div className="tbl-wrap">
                  <table className="tbl text-xs">
                    <thead><tr><th>Role</th><th>Staff ID</th><th>Password</th><th>Who</th></tr></thead>
                    <tbody>
                      {demo.map((d) => (
                        <tr key={d.username} className="cursor-pointer" onClick={() => { setU(d.username); setP(d.password); setErr(''); }}>
                          <td className="whitespace-nowrap font-semibold">{d.role}</td>
                          <td className="font-mono">{d.username}</td>
                          <td className="whitespace-nowrap font-mono">{d.password}</td>
                          <td className="min-w-[10rem]">{d.who}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </details>
          )}
          {!store.isRemote && <p className="mt-3 text-xs text-muted">{S.prototypeWarning}</p>}
        </section>
      </div>
    </div>
  );
}

/** v2.4.20: the Padakhep mark (the striped "P" from the logo). */
export function Mark({ small }: { small?: boolean }) {
  const s = small ? 30 : 44;
  return <img src={markUrl} width={s} height={s} alt="" aria-hidden="true" className="pk-logo shrink-0 p-0.5" />;
}
/** v2.4.20: the full Padakhep logo (mark + Bangla wordmark), on a white tile so it reads in dark mode too. */
export function Logo({ className }: { className?: string }) {
  return <img src={logoUrl} alt="Padakhep Manabik Unnayan Kendra" className={cls('pk-logo h-auto px-2 py-1', className)} />;
}
