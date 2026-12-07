// v2.4 Permissions (HO HRM only): switch features on or off per user type, for every Region or one Region.
import { useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp } from '../state';
import { Notice, PageHead } from '../components/ui';
import { roleOn } from '../data/scope';
import { FEATURES, SWITCH_ROLES, type Feature, type SwitchRole } from '../data/types';
import { cls } from '../lib/util';

const ROLE_NAME: Record<SwitchRole, string> = { BM: 'Branch Manager', AM: 'Area Manager', RM: 'Regional Manager', HRA: 'HR&Admin', HO: 'HO User' };
const ROLE_SHORT: Record<SwitchRole, string> = { BM: 'BM', AM: 'AM', RM: 'RM', HRA: 'HR&Admin', HO: 'HO User' };

function Toggle({ on, onChange, label, override }: { on: boolean; onChange: (v: boolean) => void; label: string; override?: boolean }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} title={label} onClick={() => onChange(!on)}
      className={cls('relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors', on ? 'border-brand bg-brand' : 'border-line bg-sunken', override && 'ring-2 ring-warn')}>
      <span className={cls('inline-block h-4 w-4 rounded-full bg-white shadow transition-transform', on ? 'translate-x-6' : 'translate-x-1')} />
      <span className="sr-only">{on ? 'On' : 'Off'}</span>
    </button>
  );
}

export function PermissionsPage() {
  const { model } = useApp();
  const act = useAction();
  const [region, setRegion] = useState(''); // '' = every Region (the default)
  const rows = model.perms;
  const db = model.storage === 'database';
  const regionName = (id: string) => model.regionById.get(id)?.name ?? id;
  const rowFor = (f: Feature, r: SwitchRole, reg: string) => rows.find((p) => p.feature === f && p.role === r && p.regionId === reg);
  const overrides = rows.filter((p) => p.regionId !== '').sort((a, z) => regionName(a.regionId).localeCompare(regionName(z.regionId)) || a.role.localeCompare(z.role));

  const flip = (f: Feature, r: SwitchRole, v: boolean) => {
    const feat = FEATURES.find((x) => x.id === f)!.name;
    return act(() => store.setPerm(f, r, region, v), `${feat} is now ${v ? 'on' : 'off'} for ${ROLE_NAME[r]}s${region ? ` in ${regionName(region)}` : ' (all Regions)'}.`);
  };
  const reset = (f: Feature, r: SwitchRole, reg: string) => act(() => store.setPerm(f, r, reg, null), `${regionName(reg)} follows the all-Regions setting again.`);

  return (
    <>
      <PageHead
        title="Permissions"
        sub="Switch features on or off for each type of user. You (HO HRM) always have everything."
        actions={
          <div className="flex items-center gap-2">
            <label className="text-sm text-muted" htmlFor="pm-region">Settings for</label>
            <select id="pm-region" className="input w-auto" value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="">All Regions (default)</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </div>
        }
      />
      {!db && <div className="mb-3"><Notice kind="info">Permissions work with the shared database only. This demo has everything switched on.</Notice></div>}
      <div className="mb-3 grid gap-2 text-sm text-muted sm:grid-cols-3">
        <p><strong className="text-ink">Off means fully off:</strong> the button disappears, and that person's validation step drops out of the chain. Tabs and records stay visible.</p>
        <p><strong className="text-ink">The work falls to HR&Admin</strong> when a Branch, Area or Regional Manager is off. Requests already waiting finish normally.</p>
        <p>{region ? <>A <span className="rounded px-1 ring-2 ring-warn">ringed</span> switch is set for {regionName(region)} only; the rest follow All Regions.</> : 'A Region can have its own setting: pick it above.'}</p>
      </div>

      <div className="panel tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Feature</th>
              {SWITCH_ROLES.map((r) => <th key={r} className="text-center" title={ROLE_NAME[r]}>{ROLE_SHORT[r]}</th>)}
            </tr>
          </thead>
          <tbody>
            {FEATURES.map((f) => (
              <tr key={f.id}>
                <td className="min-w-[12rem]"><div className="font-medium">{f.name}</div><div className="text-xs text-muted">{f.hint}</div></td>
                {SWITCH_ROLES.map((r) => {
                  const own = region ? rowFor(f.id, r, region) : undefined;
                  const on = roleOn(r, f.id, region || null, rows);
                  return (
                    <td key={r} className="text-center">
                      <div className="inline-flex flex-col items-center gap-0.5">
                        <Toggle on={on} override={!!own} label={`${f.name} for ${ROLE_NAME[r]}`} onChange={(v) => flip(f.id, r, v)} />
                        {own && <button className="text-[11px] text-muted hover:underline" onClick={() => reset(f.id, r, region)}>use default</button>}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {overrides.length > 0 && (
        <section className="mt-5">
          <h2 className="mb-1.5 text-sm font-semibold">Region settings ({overrides.length})</h2>
          <ul className="panel divide-y divide-line">
            {overrides.map((p) => (
              <li key={`${p.feature}-${p.role}-${p.regionId}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span><strong>{regionName(p.regionId)}</strong> · {ROLE_NAME[p.role]} · {FEATURES.find((x) => x.id === p.feature)?.name}: <span className={p.enabled ? 'text-ok' : 'text-danger'}>{p.enabled ? 'on' : 'off'}</span></span>
                <span className="flex gap-2">
                  <button className="link text-xs" onClick={() => setRegion(p.regionId)}>Open</button>
                  <button className="link text-xs" onClick={() => reset(p.feature, p.role, p.regionId)}>Use default</button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
