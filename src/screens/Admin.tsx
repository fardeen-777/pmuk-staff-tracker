import { useEffect, useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp, type AdminTab } from '../state';
import { Field, Icon, Modal, Notice, PageHead, Tabs } from '../components/ui';
import { ADMIN_HO_ROLES, HO_ROLE_LABEL, hoRolesLabel, isGeneralHo, ROLE_LABEL, type Designation, type DesignationLevel, type HoRole, type Office, type Role, type User } from '../data/types';
import { OfficeSelect } from '../components/StaffDialogs';
import { guessAbbr, isTrainee, needsProgram, NEEDS_PROGRAM } from '../data/designations';
import { roleForStaff } from '../data/scope';
import { buildImportPlan, readWorkbook, type ImportPlan } from '../data/importer';
import { countsByOffice, sortOffices } from '../lib/stats';
import { cls, fmtDate, fmtDateTime, joinedFromId } from '../lib/util';
import { downloadXlsx, fileStamp, saveFile } from '../lib/excel';
import { activeLeaveMap, remarksWithLeave } from '../lib/leave';

export function AdminPage({ tab }: { tab: AdminTab }) {
  const { nav, model } = useApp();
  if (model.me.role === 'HO')
    return (
      <>
        <PageHead title="Offices" sub="Every office. You can open a new Area or branch; renaming, moving and closing offices are done by HO HRM." />
        <OfficesTab />
      </>
    );
  return (
    <>
      <PageHead title="Admin" sub="Users, offices, designation lists and data." />
      <Tabs
        value={tab}
        onChange={(t) => nav({ page: 'admin', tab: t })}
        items={[
          { value: 'users', label: 'Users' },
          { value: 'offices', label: 'Offices' },
          { value: 'designations', label: 'Designations & settings' },
          { value: 'data', label: 'Data' },
        ]}
      />
      {tab === 'users' && <UsersTab />}
      {tab === 'offices' && <OfficesTab />}
      {tab === 'designations' && <DesignationsTab />}
      {tab === 'data' && <DataTab />}
    </>
  );
}

// =================================================================== users
const PAGE = 50;

function UsersTab() {
  const { model, version } = useApp();
  const act = useAction();
  const [rows, setRows] = useState<store.UserRow[]>([]);
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [resetting, setResetting] = useState<store.UserRow | null>(null);
  const [roleFor, setRoleFor] = useState<store.UserRow | null>(null);
  const [q, setQ] = useState('');
  const [role, setRole] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [showPw, setShowPw] = useState(false);
  useEffect(() => { store.listUsers().then(setRows); }, [version]);
  useEffect(() => setLimit(PAGE), [q, role]);

  const shown = rows.filter((r) => {
    const t = q.trim().toLowerCase();
    if (role ? r.role !== role : r.role === 'Staff' || !r.role) return false;
    if (!t) return true;
    return `${r.user.username} ${r.user.fullName} ${r.staff?.designation ?? ''} ${r.office ? model.label(r.office) : ''}`.toLowerCase().includes(t);
  });
  const byRole = (x: Role) => rows.filter((r) => r.role === x && r.status === 'Active').length;

  const exportLogins = () =>
    act(async () => {
      const list = await store.loginList();
      await downloadXlsx(`PMUK_Staff_Tracker_Logins_${fileStamp()}.xlsx`, [{
        name: 'Logins',
        title: `Staff logins — exported ${fmtDate(new Date().toISOString())}. Keep this file private.`,
        headers: ['Region', 'Area', 'Office', 'Office type', 'Login (Staff ID)', 'Name', 'Designation', 'PME / PMF', 'Login role', 'Current password', 'Password', 'Changed by the user on', 'Note'],
        rows: list.map((r) => [r.region, r.area, r.office, r.officeType, r.username, r.name, r.designation, r.program, ROLE_LABEL[r.role], r.password, r.passwordSource, r.passwordChangedAt ? fmtDateTime(r.passwordChangedAt) : '', r.note]),
        textCols: [4, 9],
      }]);
    });

  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-7">
        {(['Admin', 'HO', 'RM', 'HRA', 'AM', 'BM', 'Staff'] as Role[]).map((r) => (
          <button key={r} className={cls('panel px-2.5 py-2 text-left hover:border-brand', role === r && 'border-brand')} onClick={() => setRole(role === r ? '' : r)}>
            <div className="truncate text-[11px] font-medium uppercase tracking-wide text-muted">{ROLE_LABEL[r]}</div>
            <div className="num font-display text-xl font-semibold">{byRole(r).toLocaleString('en-US')}</div>
          </button>
        ))}
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <input id="user-filter" className="input max-w-xs" placeholder="Staff ID, name, designation or office" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={exportLogins}><Icon name="download" /> Login list (Excel)</button>
          <button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" /> New HO login</button>
        </div>
      </div>
      <p className="mb-2 text-xs text-muted">
        Regional Managers, HR&Admin at Region Offices, Area Managers and Branch Managers sign in with their Staff ID; the role comes from the designation and follows the person on transfer or promotion. Other staff have no login. HO Users see every office and can open offices, but not the Admin pages; tick their admin roles (Hiring, Transfer, Resign, Confirmation) with Edit. Use “New HO login” for them. When someone changes their password you get a notification, and the password column and the login list show the new one.
      </p>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead><tr><th>Login</th><th>Name</th><th>Designation / office</th><th>Role</th><th>Scope</th><th>Password <button className="link ml-1 normal-case" onClick={() => setShowPw((x) => !x)}>{showPw ? 'hide' : 'show'}</button></th><th>Status</th><th /></tr></thead>
          <tbody>
            {shown.slice(0, limit).map((r) => {
              const u = r.user;
              return (
                <tr key={u.id} className={cls(r.status !== 'Active' && 'opacity-60')}>
                  <td className="whitespace-nowrap font-mono text-[13px]">{u.username}</td>
                  <td className="min-w-[9rem]">{u.fullName}{u.id === model.me.userId && <span className="ml-1 text-xs text-muted">(you)</span>}</td>
                  <td className="min-w-[11rem]">{r.staff ? <>{r.staff.designation}<div className="text-xs text-muted">{r.office ? model.label(r.office) : ''}</div></> : <span className="text-muted">HO login</span>}</td>
                  <td className="whitespace-nowrap">
                    <span className="font-semibold">{r.role ? ROLE_LABEL[r.role] : '—'}</span>
                    {!!u.hoRoles?.length && <div className="text-xs text-brand">{hoRolesLabel(u.hoRoles, ', ')}</div>}
                    {r.staff && u.role && <div className="text-xs text-warn">set by Admin</div>}
                  </td>
                  <td className="min-w-[8rem]">{r.scope}</td>
                  <td className="whitespace-nowrap text-xs">
                    {r.role === 'Staff' ? '' : (
                      <>
                        {showPw && <div className="font-mono text-[13px] text-ink">{u.password || <span className="font-sans text-muted">not recorded</span>}</div>}
                        {u.passwordIsDefault ? <span className="text-muted">First password</span> : r.passwordChangedAt ? <span className="text-warn" title={fmtDateTime(r.passwordChangedAt)}>Own, since {fmtDate(r.passwordChangedAt)}</span> : <span className="text-muted">Set by Admin</span>}
                      </>
                    )}
                  </td>
                  <td>{r.role === 'Staff' && r.status === 'Active' ? <span className="chip bg-sunken text-muted">No login</span> : r.status === 'Active' ? <span className="chip bg-ok/10 text-ok">Can sign in</span> : <span className="chip bg-danger-soft text-danger">{r.status}</span>}</td>
                  <td className="whitespace-nowrap text-right">
                    {!r.staff && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(u)}>Edit</button>}
                    {r.staff && u.id !== model.me.userId && <button className="btn btn-ghost btn-sm" onClick={() => setRoleFor(r)}>{r.role === 'Staff' ? 'Give login' : 'Role'}</button>}
                    {r.role !== 'Staff' && <button className="btn btn-ghost btn-sm" onClick={() => setResetting(r)}>Reset password</button>}
                    {u.id !== model.me.userId && (
                      <button className="btn btn-ghost btn-sm" onClick={() => act(() => store.updateLogin(u.id, { isActive: !u.isActive }), u.isActive ? `${u.username} deactivated.` : `${u.username} reactivated.`)}>
                        {u.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex items-center justify-between text-sm text-muted">
        <span>{shown.length.toLocaleString('en-US')} {role === 'Staff' ? 'staff without a login' : 'logins'}</span>
        {shown.length > limit && <button className="btn btn-sm" onClick={() => setLimit((l) => l + PAGE * 4)}>Show more</button>}
      </div>
      {editing && <UserForm user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {resetting && <ResetPassword row={resetting} onClose={() => setResetting(null)} />}
      {roleFor && <RoleOverride row={roleFor} onClose={() => setRoleFor(null)} />}
    </>
  );
}

const HO_ROLE_HINT: Record<HoRole, string> = {
  HIRING: 'Validates new hires; sees Probations; told about confirmations',
  TRANSFER: 'Validates transfers',
  RESIGN: 'Validates resignations; can start a BM / AM / RM resignation',
  CONFIRM: 'Sends confirmation forms and validates confirmations; sees Probations',
  DELETE: 'Can delete records from Transfers, Resignations, Leave and Confirmations, and restore them',
};

function UserForm({ user, onClose }: { user: User | null; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const [v, setV] = useState({
    username: user?.username ?? '', fullName: user?.fullName ?? '', role: (user?.role ?? 'HO') as Role,
    regionId: user?.regionId ?? '', areaId: user?.areaId ?? '', officeId: user?.officeId ?? '', isActive: user?.isActive ?? true, password: '',
    hoRoles: (user?.hoRoles ?? []) as HoRole[],
  });
  const set = (p: Partial<typeof v>) => setV((x) => ({ ...x, ...p }));
  const save = async () => {
    const ok = await act(
      () => store.saveManualUser({ id: user?.id, ...v, regionId: v.regionId || null, areaId: v.areaId || null, officeId: v.officeId || null, password: v.password || undefined }),
      user ? 'Login saved.' : `Login ${v.username} created.`,
    );
    if (ok) onClose();
  };
  return (
    <Modal title={user ? `Edit ${user.username}` : 'New HO login'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-muted">For people who are not on the field roster, such as HO Users. Field managers already have a login (their Staff ID).</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Username" htmlFor="u-username" hint="Lower case, e.g. hra.ho or their HO Staff ID">
            <input id="u-username" className="input font-mono" autoCapitalize="none" value={v.username} onChange={(e) => set({ username: e.target.value })} />
          </Field>
          <Field label="Full name" htmlFor="u-fullname">
            <input id="u-fullname" className="input" value={v.fullName} onChange={(e) => set({ fullName: e.target.value })} />
          </Field>
        </div>
        <Field label="Role" htmlFor="u-role">
          <select id="u-role" className="input" value={v.role} onChange={(e) => set({ role: e.target.value as Role })}>
            <option value="HO">HO User — every office, opening offices, admin roles below</option>
            <option value="HRA">HR&Admin — transfers only</option>
            <option value="Admin">Admin — HO HRM, everything</option>
            <option value="RM">Regional Manager — one Region</option>
            <option value="AM">Area Manager — one Area</option>
            <option value="BM">Branch Manager — one branch</option>
          </select>
        </Field>
        {v.role === 'HO' && (
          <fieldset className="rounded-md border border-line p-3">
            <legend className="px-1 text-sm font-medium">Admin roles</legend>
            <label className="mb-2 flex items-start gap-2 rounded-md bg-brand-soft p-2 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={isGeneralHo(v.hoRoles)}
                onChange={(e) => set({ hoRoles: [...(e.target.checked ? ADMIN_HO_ROLES : []), ...v.hoRoles.filter((x) => x === 'DELETE')] })} />
              <span><span className="font-medium">General HO user</span><span className="block text-xs text-muted">All four below: hiring, resignations, transfers and confirmations.</span></span>
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              {(Object.keys(HO_ROLE_LABEL) as HoRole[]).map((k) => (
                <label key={k} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-0.5 h-4 w-4" checked={v.hoRoles.includes(k)}
                    onChange={(e) => set({ hoRoles: e.target.checked ? [...v.hoRoles, k] : v.hoRoles.filter((x) => x !== k) })} />
                  <span><span className="font-medium">{HO_ROLE_LABEL[k]}</span><span className="block text-xs text-muted">{HO_ROLE_HINT[k]}</span></span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted">“Can delete records” is separate from the General HO user tick. Admin can always delete.</p>
          </fieldset>
        )}
        {(v.role === 'RM' || v.role === 'HRA') && (
          <Field label="Region" htmlFor="u-region" hint={v.role === 'HRA' ? 'Leave empty for all Regions (HO).' : undefined}>
            <select id="u-region" className="input" value={v.regionId} onChange={(e) => set({ regionId: e.target.value })}>
              <option value="">{v.role === 'HRA' ? 'All Regions' : 'Choose…'}</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
        )}
        {v.role === 'AM' && (
          <Field label="Area" htmlFor="u-area">
            <select id="u-area" className="input" value={v.areaId} onChange={(e) => set({ areaId: e.target.value })}>
              <option value="">Choose…</option>
              {model.regions.map((r) => (
                <optgroup key={r.id} label={r.name}>
                  {model.areas.filter((a) => a.regionId === r.id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                </optgroup>
              ))}
            </select>
          </Field>
        )}
        {v.role === 'BM' && (
          <Field label="Branch" htmlFor="u-branch">
            <OfficeSelect id="u-branch" value={v.officeId} onChange={(id) => set({ officeId: id })} offices={model.offices.filter((o) => o.type === 'Branch' && o.isActive)} />
          </Field>
        )}
        {!user && (
          <Field label="Password" htmlFor="u-password" hint="At least 6 characters. Give it to the person privately; it stays in your login list.">
            <input id="u-password" className="input font-mono" value={v.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" />
          </Field>
        )}
        {user && user.id !== model.me.userId && (
          <label className="flex items-center gap-2 text-sm">
            <input id="u-active" type="checkbox" className="h-4 w-4" checked={v.isActive} onChange={(e) => set({ isActive: e.target.checked })} /> Active (can sign in)
          </label>
        )}
      </div>
    </Modal>
  );
}

function ResetPassword({ row, onClose }: { row: store.UserRow; onClose: () => void }) {
  const act = useAction();
  const [pw, setPw] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const u = row.user;
  return (
    <Modal title={`Reset password — ${u.username}`} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      {done ? (
        <p className="text-sm">The password for {u.fullName} is now <span className="font-mono font-semibold">{done}</span>. Give it to them privately.</p>
      ) : (
        <div className="space-y-4">
          {row.staff && (
            <div className="rounded-md border border-line p-3">
              <div className="text-sm font-medium">Back to the default password</div>
              <p className="mt-0.5 text-xs text-muted">Their first password, as in the login list. Use this when someone forgets their password.</p>
              <button className="btn btn-sm mt-2" onClick={async () => { let r: string | void = undefined; if (await act(async () => { r = await store.updateLogin(u.id, { password: null }); })) setDone(r ?? ''); }}>Reset to default</button>
            </div>
          )}
          <div className="rounded-md border border-line p-3">
            <Field label="Or set a new password" htmlFor="rp-pw" hint="At least 6 characters.">
              <input id="rp-pw" className="input font-mono" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
            </Field>
            <button className="btn btn-primary btn-sm mt-2" disabled={pw.length < 6} onClick={async () => (await act(() => store.updateLogin(u.id, { password: pw }))) && setDone(pw)}>Set password</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function RoleOverride({ row, onClose }: { row: store.UserRow; onClose: () => void }) {
  const act = useAction();
  const [r, setR] = useState<string>(row.user.role ?? '');
  const save = async () => (await act(() => store.updateLogin(row.user.id, { roleOverride: (r || null) as Role | null }), 'Role saved.')) && onClose();
  return (
    <Modal title={`${row.role === 'Staff' ? 'Give login' : 'Role'} — ${row.user.fullName}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></>}>
      <div className="space-y-3">
        <p className="text-sm text-muted">{row.staff?.designation} · {row.office ? row.office.name : ''}. From the designation: <strong className="text-ink">{row.derivedRole ? ROLE_LABEL[row.derivedRole] : '—'}</strong>. The scope always comes from the person's current office. They sign in with Staff ID <span className="font-mono text-ink">{row.user.username}</span>; their password is in the login list.</p>
        <Field label="Role" htmlFor="ro-role">
          <select id="ro-role" className="input" value={r} onChange={(e) => setR(e.target.value)}>
            <option value="">From designation ({row.derivedRole ? ROLE_LABEL[row.derivedRole] : '—'})</option>
            <option value="BM">Branch Manager — their branch</option>
            <option value="AM">Area Manager — their Area</option>
            <option value="RM">Regional Manager — their Region</option>
            <option value="HRA">HR&Admin — transfers in their Region</option>
            <option value="HO">HO User — every office</option>
            <option value="Staff">No login</option>
            <option value="Admin">Admin — everything</option>
          </select>
        </Field>
      </div>
    </Modal>
  );
}

// =================================================================== offices
function OfficesTab() {
  const { model } = useApp();
  const admin = model.me.role === 'Admin';
  const act = useAction();
  const [regionId, setRegion] = useState(model.regions[0]?.id ?? '');
  const [q, setQ] = useState('');
  const [dlg, setDlg] = useState<null | { kind: 'branch' | 'area' } | { kind: 'rename' | 'move'; o: Office }>(null);
  const counts = useMemo(() => countsByOffice(model), [model]);
  const list = sortOffices(model, model.offices.filter((o) => (!regionId || o.regionId === regionId) && (!q || model.label(o).toLowerCase().includes(q.toLowerCase()))));

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div className="w-full sm:w-56">
          <label className="label" htmlFor="ao-region">Region</label>
          <select id="ao-region" className="input" value={regionId} onChange={(e) => setRegion(e.target.value)}>
            <option value="">All Regions</option>
            {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
        <div className="w-full sm:w-56">
          <label className="label" htmlFor="ao-q">Office name</label>
          <input id="ao-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="ml-auto flex gap-2">
          <button className="btn" onClick={() => setDlg({ kind: 'area' })}><Icon name="plus" /> Add Area</button>
          <button className="btn btn-primary" onClick={() => setDlg({ kind: 'branch' })}><Icon name="plus" /> Add branch</button>
        </div>
      </div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead><tr><th>Office</th><th>Type</th><th>Area</th><th>Region</th><th className="text-right">Staff</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.map((o) => (
              <tr key={o.id} className={cls(!o.isActive && 'opacity-60')}>
                <td className="min-w-[12rem] font-medium">{model.label(o)}</td>
                <td className="whitespace-nowrap text-muted">{o.type}</td>
                <td className="whitespace-nowrap">{o.areaId ? model.areaById.get(o.areaId)?.name : '—'}</td>
                <td className="whitespace-nowrap text-muted">{model.regionById.get(o.regionId)?.name}</td>
                <td className="num text-right">{counts.get(o.id)?.total ?? 0}</td>
                <td>{o.isActive ? <span className="chip bg-ok/10 text-ok">Active</span> : <span className="chip bg-danger-soft text-danger">Deactivated</span>}</td>
                <td className="whitespace-nowrap text-right">
                  {admin && <button className="btn btn-ghost btn-sm" onClick={() => setDlg({ kind: 'rename', o })}>{o.type === 'Branch' ? 'Edit' : 'Rename'}</button>}
                  {admin && o.type === 'Branch' && <button className="btn btn-ghost btn-sm" onClick={() => setDlg({ kind: 'move', o })}>Move</button>}
                  {admin && (
                    <button className="btn btn-ghost btn-sm" onClick={() => act(() => store.setOfficeActive(o.id, !o.isActive), o.isActive ? `${o.name} deactivated.` : `${o.name} reactivated.`)}>
                      {o.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dlg && <OfficeDialog dlg={dlg} defaultRegion={regionId} onClose={() => setDlg(null)} />}
    </>
  );
}

function OfficeDialog({ dlg, defaultRegion, onClose }: { dlg: { kind: 'branch' | 'area' } | { kind: 'rename' | 'move'; o: Office }; defaultRegion: string; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const o = 'o' in dlg ? dlg.o : null;
  const [name, setName] = useState(o?.name ?? '');
  const [code, setCode] = useState(o?.code ?? '');
  const [email, setEmail] = useState(o?.email ?? '');
  const [phone, setPhone] = useState(o?.phone ?? '');
  const [regionId, setRegion] = useState(o?.regionId ?? defaultRegion ?? '');
  const [areaId, setArea] = useState(o?.areaId ?? '');
  const areas = model.areas.filter((a) => !regionId || a.regionId === regionId);
  const run = async () => {
    const fn = {
      branch: () => store.addBranch(areaId, name),
      area: () => store.addArea(regionId, name),
      rename: async () => { await store.renameOffice(o!.id, name); if (o!.type === 'Branch' && code.trim() !== (o!.code ?? '')) await store.setOfficeCode(o!.id, code); if (o!.type === 'Branch' && (email.trim() !== (o!.email ?? '') || phone.trim() !== (o!.phone ?? ''))) await store.setOfficeContact(o!.id, email, phone); },
      move: () => store.moveBranch(o!.id, areaId),
    }[dlg.kind];
    if (await act(fn, 'Saved.')) onClose();
  };
  const title = { branch: 'Add a branch', area: 'Add an Area', rename: `Edit ${o?.name}`, move: `Move ${o?.name}` }[dlg.kind];
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={run}>Save</button></>}>
      <div className="space-y-3">
        {(dlg.kind === 'branch' || dlg.kind === 'area' || dlg.kind === 'move') && (
          <Field label="Region" htmlFor="od-region">
            <select id="od-region" className="input" value={regionId} onChange={(e) => { setRegion(e.target.value); setArea(''); }}>
              <option value="">Choose…</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
        )}
        {(dlg.kind === 'branch' || dlg.kind === 'move') && (
          <Field label="Area" htmlFor="od-area">
            <select id="od-area" className="input" value={areaId} onChange={(e) => setArea(e.target.value)}>
              <option value="">Choose…</option>
              {areas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </Field>
        )}
        {dlg.kind !== 'move' && (
          <Field label={dlg.kind === 'area' ? 'Area name' : 'Office name'} htmlFor="od-name" hint={dlg.kind === 'branch' ? 'e.g. Babuganj Branch' : dlg.kind === 'area' ? 'e.g. Babuganj Area. Its Area Office is created too.' : undefined}>
            <input id="od-name" className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        {dlg.kind === 'rename' && o?.type === 'Branch' && (
          <Field label="Branch code" htmlFor="od-code" hint="Goes in the monthly roster download.">
            <input id="od-code" className="input font-mono" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
        )}
        {dlg.kind === 'rename' && o?.type === 'Branch' && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Branch email" htmlFor="od-email">
              <input id="od-email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Branch phone" htmlFor="od-phone" hint="11 digits, starting with 0.">
              <input id="od-phone" className="input font-mono" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </Field>
          </div>
        )}
        {dlg.kind === 'move' && <p className="text-sm text-muted">Staff stay with the branch. The branch's BM account follows it to the new Area.</p>}
      </div>
    </Modal>
  );
}

// =================================================================== designations & settings
function DesignationsTab() {
  const { model } = useApp();
  const act = useAction();
  const [renaming, setRenaming] = useState<Designation | null>(null);
  const [newName, setNewName] = useState<Record<DesignationLevel, string>>({ Region: '', Area: '', Branch: '' });
  const [stale, setStale] = useState(String(model.settings.staleDays));
  const used = useMemo(() => {
    const m = new Map<string, number>();
    model.staff.forEach((s) => {
      if (s.status !== 'Active') return;
      const o = model.officeById.get(s.officeId);
      if (!o) return;
      const lvl = o.type === 'Branch' ? 'Branch' : o.type === 'Area Office' ? 'Area' : 'Region';
      m.set(lvl + '|' + s.designation, (m.get(lvl + '|' + s.designation) ?? 0) + 1);
    });
    return m;
  }, [model]);

  const levelList = (lvl: DesignationLevel) => model.designations.filter((d) => d.level === lvl).sort((a, z) => a.order - z.order);
  const commit = (lvl: DesignationLevel, next: Designation[]) =>
    act(() => store.saveDesignations([...model.designations.filter((d) => d.level !== lvl), ...next.map((d, i) => ({ ...d, order: i }))]));
  const moveItem = (lvl: DesignationLevel, i: number, dir: -1 | 1) => {
    const l = levelList(lvl);
    const j = i + dir;
    if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]];
    commit(lvl, l);
  };

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-3">
        {(['Region', 'Area', 'Branch'] as DesignationLevel[]).map((lvl) => {
          const l = levelList(lvl);
          return (
            <section key={lvl} className="panel min-w-0">
              <div className="border-b border-line px-3 py-2">
                <h2 className="font-display font-semibold">{lvl === 'Region' ? 'Region Office' : lvl === 'Area' ? 'Area Office' : 'Branch'}</h2>
                <p className="text-xs text-muted">Seniority order, top to bottom. Retired names stay on existing staff but leave the dropdown. The code is the first part of the default password (code@ddmmyy). Tick <strong>PME/PMF</strong> where the designation must carry a tag.</p>
              </div>
              <ul className="divide-y divide-line">
                {l.map((d, i) => (
                  <li key={d.name} className={cls('flex items-center gap-1 px-2 py-1.5', d.retired && 'opacity-60')}>
                    <div className="flex flex-col">
                      <button className="text-muted hover:text-ink disabled:opacity-30" disabled={i === 0} onClick={() => moveItem(lvl, i, -1)} aria-label={`Move ${d.name} up`}>▲</button>
                      <button className="text-muted hover:text-ink disabled:opacity-30" disabled={i === l.length - 1} onClick={() => moveItem(lvl, i, 1)} aria-label={`Move ${d.name} down`}>▼</button>
                    </div>
                    <div className="min-w-0 flex-1 px-1 text-sm">
                      <div className={cls(d.retired && 'line-through')}>{d.name}</div>
                      <div className="num text-xs text-muted">{used.get(lvl + '|' + d.name) ?? 0} active staff · login: {ROLE_LABEL[roleForStaff(d.name, lvl === 'Region' ? 'Region Office' : lvl === 'Area' ? 'Area Office' : 'Branch')]}{d.retired && ' · retired'}</div>
                    </div>
                    <label className={cls('flex shrink-0 items-center gap-1 text-[11px] font-medium', isTrainee(d.name) && 'opacity-40')} title="Needs a PME / PMF tag">
                      <input type="checkbox" className="h-3.5 w-3.5" disabled={isTrainee(d.name)} checked={needsProgram(d.name, model.designations)}
                        onChange={(e) => { const v = e.target.checked; act(() => store.saveDesignations(model.designations.map((x) => (x.name === d.name ? { ...x, needsProgram: v } : x))), `${d.name}: ${v ? 'needs' : 'no'} PME / PMF tag.`); }} aria-label={`${d.name} needs PME / PMF`} />
                      PME/PMF
                    </label>
                    <input
                      key={d.abbr}
                      id={`abbr-${lvl}-${i}`}
                      aria-label={`Password code for ${d.name}`}
                      className="input w-16 px-1.5 py-1 font-mono text-xs"
                      defaultValue={d.abbr}
                      onBlur={(e) => {
                        const v = e.target.value.trim().toLowerCase();
                        if (v && v !== d.abbr) commit(lvl, l.map((x) => (x.name === d.name ? { ...x, abbr: v } : x)));
                      }}
                    />
                    <button className="btn btn-ghost btn-sm" onClick={() => setRenaming(d)}>Rename</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => commit(lvl, l.map((x) => (x.name === d.name ? { ...x, retired: !x.retired } : x)))}>{d.retired ? 'Bring back' : 'Retire'}</button>
                  </li>
                ))}
              </ul>
              <form
                className="flex gap-2 border-t border-line p-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const n = newName[lvl].trim();
                  if (!n) return;
                  if (await commit(lvl, [...l, { name: n, level: lvl, order: l.length, retired: false, abbr: guessAbbr(n), needsProgram: NEEDS_PROGRAM.has(n) }])) setNewName((x) => ({ ...x, [lvl]: '' }));
                }}
              >
                <input id={`new-desig-${lvl}`} className="input" placeholder="New designation" value={newName[lvl]} onChange={(e) => setNewName((x) => ({ ...x, [lvl]: e.target.value }))} />
                <button className="btn">Add</button>
              </form>
            </section>
          );
        })}
      </div>

      <section className="panel mt-4 max-w-md p-3">
        <h2 className="font-display font-semibold">Settings</h2>
        <form className="mt-2 flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); const n = Math.round(+stale); if (n >= 1 && n <= 365) act(() => store.saveSettings({ ...model.settings, staleDays: n }), 'Saved.'); }}>
          <div className="flex-1">
            <label className="label" htmlFor="set-stale">Flag offices not updated in (days)</label>
            <input id="set-stale" type="number" min={1} max={365} className="input" value={stale} onChange={(e) => setStale(e.target.value)} />
          </div>
          <button className="btn">Save</button>
        </form>
        <p className="mt-1 text-xs text-muted">Used for the “Not updated in X days” flag on the AM and RM home screens.</p>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            id="set-forcepw"
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={model.settings.forcePasswordChange}
            onChange={(e) => act(() => store.saveSettings({ ...model.settings, forcePasswordChange: e.target.checked }), 'Saved.')}
          />
          <span>Ask everyone still on the default password to choose their own after signing in. <span className="text-muted">Leave off while testing; turn on before go-live.</span></span>
        </label>
      </section>

      {renaming && <RenameDesignation d={renaming} onClose={() => setRenaming(null)} count={used.get(renaming.level + '|' + renaming.name) ?? 0} />}
    </>
  );
}

function RenameDesignation({ d, onClose, count }: { d: Designation; onClose: () => void; count: number }) {
  const act = useAction();
  const [n, setN] = useState(d.name);
  return (
    <Modal title={`Rename designation`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={async () => (await act(() => store.renameDesignation(d.level, d.name, n), 'Renamed.')) && onClose()}>Rename</button></>}>
      <Field label="New name" htmlFor="rd-name" hint={`Also updates ${count} active staff record${count === 1 ? '' : 's'} in ${d.level === 'Region' ? 'Region Offices' : d.level === 'Area' ? 'Area Offices' : 'branches'} that use “${d.name}”.`}>
        <input id="rd-name" className="input" value={n} onChange={(e) => setN(e.target.value)} />
      </Field>
    </Modal>
  );
}

// =================================================================== data
function DataTab() {
  const { model } = useApp();
  const act = useAction();
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [parsing, setParsing] = useState('');
  const [mode, setMode] = useState<'replace' | 'merge'>('replace');
  const [addUnknown, setAddUnknown] = useState(true);
  const [result, setResult] = useState<store.ImportResult | null>(null);
  const [confirm, setConfirm] = useState<null | 'reset' | 'commit' | { restore: string; name: string }>(null);
  const [busy, setBusy] = useState(false);

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setPlan(null);
    setResult(null);
    try {
      const inputs = [];
      for (const [i, f] of [...files].entries()) {
        setParsing(`Reading ${f.name} (${i + 1} of ${files.length})…`);
        await new Promise((r) => setTimeout(r, 0));
        inputs.push(readWorkbook(f.name, await f.arrayBuffer()));
      }
      setParsing('Checking rows…');
      await new Promise((r) => setTimeout(r, 0));
      setPlan(buildImportPlan(inputs, model.designations));
    } catch (e) {
      act(() => Promise.reject(new Error(`Could not read the file: ${(e as Error).message}`)));
    }
    setParsing('');
  };

  const commit = async () => {
    if (!plan) return;
    setBusy(true);
    let r: store.ImportResult | null = null;
    const ok = await act(async () => { r = await store.commitImport(plan, mode, addUnknown); }, 'Import finished.');
    setBusy(false);
    setConfirm(null);
    if (ok) { setResult(r); setPlan(null); }
  };

  const exportAll = (layout: 'region' | 'flat') =>
    act(async () => {
      const head = ['SL', 'Staff ID', 'Name', 'Designation', 'PME / PMF', 'Remarks', 'Joined', 'Office', 'Office type', 'Area', 'Region', 'Last updated'];
      const offices = sortOffices(model, model.offices.filter((o) => o.isActive));
      const leaveBy = activeLeaveMap(model.leaves);
      const rowsFor = (os: Office[]) => {
        const out: (string | number)[][] = [];
        os.forEach((o) => {
          const order = new Map(model.designations.filter((d) => d.level === (o.type === 'Branch' ? 'Branch' : o.type === 'Area Office' ? 'Area' : 'Region')).map((d) => [d.name, d.order]));
          model.staff
            .filter((s) => s.officeId === o.id && s.status === 'Active')
            .sort((a, z) => (order.get(a.designation) ?? 999) - (order.get(z.designation) ?? 999) || a.name.localeCompare(z.name))
            .forEach((s) => out.push([out.length + 1, s.staffId, s.name, s.designation, s.program, remarksWithLeave(s, leaveBy.get(s.id)), joinedFromId(s.staffId) ?? '', model.label(o), o.type, o.areaId ? model.areaById.get(o.areaId)?.name ?? '' : '', model.regionById.get(o.regionId)?.name ?? '', o.lastUpdatedOn ? fmtDate(o.lastUpdatedOn) : '']));
        });
        return out;
      };
      const sheets = layout === 'flat'
        ? [{ name: 'All', headers: head, rows: rowsFor(offices), textCols: [1] }]
        : model.regions.map((r) => ({ name: r.name.replace(/ Region$/, ''), headers: head, rows: rowsFor(offices.filter((o) => o.regionId === r.id)), textCols: [1] }));
      await downloadXlsx(`PMUK_Field_Staff_${layout === 'flat' ? 'All' : 'by_Region'}_${fileStamp()}.xlsx`, sheets);
    });

  const sum = (k: 'staff' | 'pme' | 'pmf' | 'common' | 'noProgram') => plan?.perRegion.reduce((a, r) => a + r[k], 0) ?? 0;

  return (
    <div className="space-y-4">
      <section className="panel p-4">
        <h2 className="font-display text-lg font-semibold">Import from Excel</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          Choose the MF Field Staff Status workbook (sheet “All”), or select all 19 region tracker files (*_Region_Staff_Tracker_*.xlsx) together.
          Nothing changes until you check the preview and confirm. Files are read in this browser; nothing is uploaded.
        </p>
        <label className="btn btn-primary mt-3 cursor-pointer">
          <Icon name="upload" /> Choose Excel files
          <input id="import-files" type="file" accept=".xlsx,.xls,.xlsm" multiple className="sr-only" onChange={(e) => { onFiles(e.target.files); e.target.value = ''; }} />
        </label>
        {parsing && <p className="mt-2 text-sm text-muted">{parsing}</p>}

        {result && (
          <div className="mt-3">
            <Notice kind="info">
              Imported {result.offices} offices and {result.staffAdded.toLocaleString('en-US')} staff{result.staffSkipped ? `; skipped ${result.staffSkipped} whose Staff ID was already active` : ''}.
              {' '}{result.loginsCreated.toLocaleString('en-US')} staff logins were created (Staff ID + default password). Download the list from Admin → Users → Login list.
            </Notice>
          </div>
        )}

        {plan && (
          <div className="mt-4 space-y-3">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span>Source: <strong>{plan.sourceKind}</strong> ({plan.files.length} file{plan.files.length === 1 ? '' : 's'})</span>
              <span className="num"><strong>{plan.staff.length.toLocaleString('en-US')}</strong> staff</span>
              <span className="num"><strong>{plan.offices.length}</strong> offices ({plan.officeTypeCounts['Region Office']} Region Offices, {plan.officeTypeCounts['Area Office']} Area Offices, {plan.officeTypeCounts.Branch} Branches)</span>
              <span className="num">PME <strong className="text-pme">{sum('pme').toLocaleString('en-US')}</strong> · PMF <strong className="text-pmf">{sum('pmf').toLocaleString('en-US')}</strong> · no tag <strong>{sum('common').toLocaleString('en-US')}</strong>{sum('noProgram') ? <> · no program <strong className="text-danger">{sum('noProgram')}</strong></> : null}</span>
            </div>

            <div className="panel tbl-wrap max-h-80">
              <table className="tbl">
                <thead><tr><th>Region</th><th className="text-right">Offices</th><th className="text-right">Staff</th><th className="text-right">PME</th><th className="text-right">PMF</th><th className="text-right">No tag</th><th className="text-right">Missing tag</th></tr></thead>
                <tbody>
                  {plan.perRegion.map((r) => (
                    <tr key={r.region}>
                      <td className="whitespace-nowrap">{r.region}</td>
                      <td className="num text-right">{r.offices}</td>
                      <td className="num text-right font-medium">{r.staff}</td>
                      <td className="num text-right">{r.pme}</td>
                      <td className="num text-right">{r.pmf}</td>
                      <td className="num text-right">{r.common}</td>
                      <td className={cls('num text-right', r.noProgram > 0 && 'text-danger')}>{r.noProgram}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <IssueBox title="Unknown designations" empty="Every designation is on its office-type list.">
                {plan.unknownDesignations.map((d) => <li key={d.level + d.designation}><span className="num">{d.count}×</span> {d.designation} <span className="text-muted">({d.level} list)</span></li>)}
              </IssueBox>
              <IssueBox title="Duplicate Staff IDs" empty="No Staff ID appears twice.">
                {plan.duplicateIds.map((d) => <li key={d.staffId}><span className="font-mono">{d.staffId}</span> — {d.places.join(', ')}</li>)}
              </IssueBox>
              <IssueBox title="Staff IDs that lost leading zeros (fixed)" empty="None." count={plan.paddedIds.length}>
                {plan.paddedIds.slice(0, 30).map((d, i) => <li key={i}><span className="font-mono">{d.from}</span> → <span className="font-mono">{d.to}</span> <span className="text-muted">{d.office}</span></li>)}
                {plan.paddedIds.length > 30 && <li className="text-muted">…and {plan.paddedIds.length - 30} more</li>}
              </IssueBox>
              <IssueBox title="Legacy-format Staff IDs (kept as they are)" empty="None.">
                {plan.legacyIds.map((d) => <li key={d.staffId}><span className="font-mono">{d.staffId}</span> <span className="text-muted">{d.office}</span></li>)}
              </IssueBox>
            </div>
            {plan.hierarchyNotes.length > 0 && (
              <div className="rounded-md border border-line p-3 text-sm">
                <div className="mb-1 font-medium">Region → Area → Branch map: things to know</div>
                <ul className="list-disc space-y-0.5 pl-5 text-xs">{plan.hierarchyNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </div>
            )}
            {plan.missingDob > 0 && (
              <Notice>{plan.missingDob} staff have no date of birth in the file. Only managers who sign in need one; their first password then comes from the joining date or Staff ID instead (see the login list).</Notice>
            )}
            {plan.warnings.length > 0 && <Notice>{plan.warnings.map((w, i) => <div key={i}>{w}</div>)}</Notice>}
            {(plan.missingDesignation > 0 || plan.missingProgram > 0) && (
              <Notice>{plan.missingDesignation} rows have no designation and {plan.missingProgram} have no program. They import with a red highlight so the office can fix them.</Notice>
            )}

            <fieldset className="space-y-2 rounded-md border border-line p-3">
              <legend className="px-1 text-sm font-medium">How to apply</legend>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="imode" id="imode-replace" className="mt-0.5" checked={mode === 'replace'} onChange={() => setMode('replace')} />
                <span><strong>Replace</strong> — delete all current offices, staff, staff logins, transfers and leave, then load this file and create a login for every staff member. HO logins (like admin) and the activity log are kept.</span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="imode" id="imode-merge" className="mt-0.5" checked={mode === 'merge'} onChange={() => setMode('merge')} />
                <span><strong>Merge</strong> — keep current data; add new offices, and add staff (with logins) whose Staff ID is not already active anywhere.</span>
              </label>
              {plan.unknownDesignations.length > 0 && (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" id="imode-unknown" checked={addUnknown} onChange={(e) => setAddUnknown(e.target.checked)} /> Add the unknown designations to their lists
                </label>
              )}
            </fieldset>
            <div className="flex gap-2">
              <button className="btn" onClick={() => setPlan(null)}>Discard</button>
              <button className="btn btn-primary" onClick={() => setConfirm('commit')}>Import {plan.staff.length.toLocaleString('en-US')} staff</button>
            </div>
          </div>
        )}
      </section>

      <section className="panel p-4">
        <h2 className="font-display text-lg font-semibold">Export everything</h2>
        <p className="mt-1 text-sm text-muted">All active staff in every office, with Staff IDs kept as text.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn" onClick={() => exportAll('region')}><Icon name="download" /> One sheet per Region</button>
          <button className="btn" onClick={() => exportAll('flat')}><Icon name="download" /> One flat list</button>
        </div>
      </section>

      <section className="panel p-4">
        <h2 className="font-display text-lg font-semibold">{model.storage === 'database' ? 'Backup' : 'Backup and reset'}</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">
          {model.storage === 'database'
            ? 'Data is in the shared database. Download a JSON copy of everything (passwords excluded) whenever you want a snapshot of your own.'
            : 'Everything lives in this browser. Take a JSON backup before clearing browser data or switching computers, and restore it on the new one.'}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn" onClick={() => act(async () => saveFile(`PMUK_Staff_Tracker_Backup_${fileStamp()}.json`, await store.exportBackup(), 'application/json'))}><Icon name="download" /> Download JSON backup</button>
          {model.storage !== 'database' && <><label className="btn cursor-pointer">
            <Icon name="upload" /> Restore from backup
            <input id="restore-file" type="file" accept=".json,application/json" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setConfirm({ restore: await f.text(), name: f.name }); }} />
          </label>
          <button className="btn text-danger" onClick={() => setConfirm('reset')}>Reset demo data</button></>}
        </div>
        <p className="mt-2 text-xs text-muted">Storage: {model.storage === 'database' ? 'shared database (Supabase)' : model.storage === 'indexeddb' ? 'IndexedDB in this browser' : 'memory only (storage blocked)'} · {fmtDateTime(new Date().toISOString())}</p>
      </section>

      {confirm === 'commit' && plan && (
        <Modal title="Confirm import" onClose={() => setConfirm(null)} footer={<><button className="btn" onClick={() => setConfirm(null)}>Cancel</button><button className={cls('btn', mode === 'replace' ? 'btn-danger' : 'btn-primary')} disabled={busy} onClick={commit}>{busy ? 'Importing…' : mode === 'replace' ? 'Replace all roster data' : 'Merge'}</button></>}>
          <p className="text-sm">
            {mode === 'replace'
              ? `This deletes the ${model.staff.length.toLocaleString('en-US')} staff records and ${model.offices.length} offices now stored, and loads ${plan.staff.length.toLocaleString('en-US')} staff in ${plan.offices.length} offices from the file. Take a JSON backup first if you may need the current data.`
              : `This adds offices and staff from the file without removing anything.`}
          </p>
        </Modal>
      )}
      {confirm === 'reset' && (
        <Modal title="Reset demo data?" onClose={() => setConfirm(null)} footer={<><button className="btn" onClick={() => setConfirm(null)}>Cancel</button><button className="btn btn-danger" onClick={async () => (await act(() => store.resetDemo(), 'Demo data restored.')) && setConfirm(null)}>Reset everything</button></>}>
          <p className="text-sm">All offices, staff, users and the activity log in this browser go back to the built-in Barishal demo. This cannot be undone.</p>
        </Modal>
      )}
      {confirm && typeof confirm === 'object' && (
        <Modal title="Restore backup?" onClose={() => setConfirm(null)} footer={<><button className="btn" onClick={() => setConfirm(null)}>Cancel</button><button className="btn btn-danger" onClick={async () => (await act(() => store.restoreBackup(confirm.restore), 'Backup restored.')) && setConfirm(null)}>Restore</button></>}>
          <p className="text-sm">Everything in this browser is replaced by <strong>{confirm.name}</strong>: offices, staff, users and the activity log.</p>
        </Modal>
      )}
    </div>
  );
}

function IssueBox({ title, empty, children, count }: { title: string; empty: string; children: React.ReactNode; count?: number }) {
  const items = Array.isArray(children) ? children.flat().filter(Boolean) : children ? [children] : [];
  const n = count ?? items.length;
  return (
    <div className="rounded-md border border-line p-3">
      <div className="mb-1 flex items-center justify-between text-sm font-medium">
        {title}
        <span className={cls('chip', n ? 'bg-warn-soft text-warn' : 'bg-ok/10 text-ok')}>{n}</span>
      </div>
      {n ? <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs">{children}</ul> : <p className="text-xs text-muted">{empty}</p>}
    </div>
  );
}
