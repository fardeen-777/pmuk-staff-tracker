// v2.4.31 Recruitment — candidate profiles (phase 1). Fields follow the CM-1 / ABM (Loan) exam result sheet
// ("CM List"). Phase 2 will add actions on a profile and the appointment letters.
// Who: HO HRM, the Hiring admin, HR&Admin (own Region only — enforced by the database too).
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as store from '../data/store';
import { useAction, useApp, useKeep } from '../state';
import { Field, Icon, Modal, Notice, PageHead } from '../components/ui';
import { RECRUIT_POSTS, type Candidate } from '../data/types';
import { cls, fmtDate, todayYmd } from '../lib/util';
import { downloadXlsx } from '../lib/excel';
import { FIELD_LABEL, parseWorkbook, regionMatcher, toProfiles, type ColumnMap, type FieldKey, type ParsedSheet } from '../lib/recruitImport';

/** Age in whole years and months on a date (the exam date, else today). */
export function ageOn(dob: string | null, on?: string | null): { y: number; m: number } | null {
  if (!dob) return null;
  const [by, bm, bd] = dob.split('-').map(Number);
  const [ty, tm, td] = (on || todayYmd()).split('-').map(Number);
  let m = (ty - by) * 12 + (tm - bm) - (td < bd ? 1 : 0);
  if (m < 0) m = 0;
  return { y: Math.floor(m / 12), m: m % 12 };
}
const ageLabel = (c: Pick<Candidate, 'dob' | 'examDate' | 'ageText'>) => {
  const a = ageOn(c.dob, c.examDate);
  return a ? `${a.y} yrs${a.m ? ` ${a.m} mos` : ''}` : c.ageText;
};
const ageBn = (c: Candidate) => {
  const a = ageOn(c.dob, c.examDate);
  return a ? `${a.y} বছর${a.m ? ` ${a.m} মাস` : ''}` : c.ageText;
};
const total = (c: Pick<Candidate, 'marksWritten' | 'marksViva' | 'marksPhysical'>) =>
  c.marksWritten == null && c.marksViva == null && c.marksPhysical == null ? null : (c.marksWritten ?? 0) + (c.marksViva ?? 0) + (c.marksPhysical ?? 0);

export function RecruitmentPage() {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const hra = me.role === 'HRA' && !!me.regionId;
  const [list, setList] = useState<Candidate[] | null>(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useKeep('recruit.q', '');
  const [region, setRegion] = useKeep('recruit.region', '');
  const [post, setPost] = useKeep('recruit.post', '');
  const [exam, setExam] = useKeep('recruit.exam', '');
  const [editing, setEditing] = useState<Candidate | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Candidate | null>(null);
  const regionName = (id: string) => model.regions.find((r) => r.id === id)?.name ?? '';

  const load = useCallback(() => {
    store.recruitList().then((l) => { setList(l); setErr(''); }).catch((e: Error) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  const examDates = useMemo(() => [...new Set((list ?? []).map((c) => c.examDate).filter(Boolean) as string[])].sort().reverse(), [list]);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (list ?? []).filter((c) => (!region || c.regionId === region) && (!post || c.post === post) && (!exam || c.examDate === exam)
      && (!t || `${c.name} ${c.fatherName} ${c.mobile} ${c.examSerial} ${c.homeDistrict} ${c.homeUpazila}`.toLowerCase().includes(t)));
  }, [list, q, region, post, exam]);

  const [importing, setImporting] = useState<{ file: string; p: ParsedSheet } | null>(null);
  const openFile = async (f: File) => {
    try {
      const p = parseWorkbook(await f.arrayBuffer());
      if (!p) { setErr(`“${f.name}”: no header row with a candidate name column was found.`); return; }
      if (!p.rows.length) { setErr(`“${f.name}”: the header was found but there are no names under it.`); return; }
      setErr(''); setImporting({ file: f.name, p });
    } catch (e) { setErr(`“${f.name}” could not be read: ${(e as Error).message}`); }
  };
  const exportXlsx = () => act(async () => {
    await downloadXlsx(`PMUK_Recruitment_Profiles_${todayYmd()}.xlsx`, [{
      name: 'CM List',
      title: `Recruitment profiles${region ? ` — ${regionName(region)}` : ''}${exam ? ` — exam ${fmtDate(exam)}` : ''} (exported ${fmtDate(todayYmd())})`,
      headers: ['ক্রম নং', 'পরীক্ষার সিরিয়াল নম্বর', 'প্রার্থীর নাম', 'পিতার নাম', 'শিক্ষাগত যোগ্যতার বিবরণ (সকল পরীক্ষার নাম-বিভাগ-বোর্ড)', 'বয়স (বছর, মাস)',
        'নিজ জেলা', 'নিজ উপজেলা', 'চলমান অভিজ্ঞতা', 'পূর্ব অভিজ্ঞতা', 'সিএম পদে কর্মকাল', 'প্রার্থীর মোবাইল নম্বর', 'পরীক্ষার ফি',
        'লিখিত পরীক্ষার নম্বর (50)', 'মৌখিক পরীক্ষার নম্বর (40)', 'ফিজিক্যাল এ্যাপিয়ারেন্স (10)', 'সর্বমোট (100)', 'মন্তব্য', 'নোট',
        'Post', 'Region', 'Exam venue', 'Exam date', 'Date of birth'],
      rows: rows.map((c, i) => [i + 1, c.examSerial, c.name, c.fatherName, c.education, ageBn(c), c.homeDistrict, c.homeUpazila, c.expCurrent, c.expPrevious,
        c.cmTenure, c.mobile, c.examFee, c.marksWritten, c.marksViva, c.marksPhysical, total(c), c.remarks, c.note,
        c.post, regionName(c.regionId), c.examVenue, c.examDate ? fmtDate(c.examDate) : '', c.dob ? fmtDate(c.dob) : '']),
      textCols: [1, 11],
      widths: [6, 10, 24, 22, 50, 14, 14, 14, 40, 40, 14, 15, 9, 10, 10, 10, 10, 30, 30, 24, 18, 22, 14, 14],
    }]);
  });

  return (
    <>
      <PageHead title="Recruitment" sub="Candidate profiles for CM-1 / ABM (Loan) recruitment — the fields of the exam result sheet. Appointment letters come in phase 2."
        actions={<>
          <button className="btn" onClick={exportXlsx} disabled={!rows.length}><Icon name="download" /> Excel</button>
          <label className="btn cursor-pointer"><Icon name="upload" /> Upload Excel
            <input type="file" accept=".xlsx,.xls,.xlsm,.csv" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) openFile(f); }} />
          </label>
          <button className="btn btn-primary" onClick={() => setEditing('new')}><Icon name="plus" /> New profile</button>
        </>} />
      <div className="panel mb-3 grid grid-cols-2 gap-2 p-3 sm:grid-cols-5">
        <div className="col-span-2">
          <label className="label" htmlFor="rc-q">Name, father, mobile, serial or district</label>
          <input id="rc-q" className="input" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {!hra && <div>
          <label className="label" htmlFor="rc-region">Region</label>
          <select id="rc-region" className="input" value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="">All</option>
            {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>}
        <div>
          <label className="label" htmlFor="rc-post">Post</label>
          <select id="rc-post" className="input" value={post} onChange={(e) => setPost(e.target.value)}>
            <option value="">All</option>
            {RECRUIT_POSTS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="rc-exam">Exam date</label>
          <select id="rc-exam" className="input" value={exam} onChange={(e) => setExam(e.target.value)}>
            <option value="">All</option>
            {examDates.map((d) => <option key={d} value={d}>{fmtDate(d)}</option>)}
          </select>
        </div>
      </div>
      {err && <Notice kind="warn">{err}</Notice>}
      <div className="mb-2 text-sm text-muted">{list === null ? 'Loading…' : `${rows.length} profile${rows.length === 1 ? '' : 's'}`}</div>
      <div className="panel tbl-wrap max-h-[70vh]">
        <table className="tbl">
          <thead><tr>
            <th className="w-px" /><th>Serial</th><th>Candidate</th><th>Post · Region</th><th>Age</th><th>Home</th><th>Education</th><th>Experience</th>
            <th>Mobile</th><th className="text-right">Written<br />/50</th><th className="text-right">Viva<br />/40</th><th className="text-right">Phys.<br />/10</th><th className="text-right">Total<br />/100</th><th>Remarks</th>
          </tr></thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="whitespace-nowrap">
                  <button className="btn btn-sm" onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}><Icon name="edit" className="h-3.5 w-3.5" /></button>
                  <button className="btn btn-sm ml-1 text-danger" onClick={() => setDeleting(c)} aria-label={`Delete ${c.name}`}><Icon name="trash" className="h-3.5 w-3.5" /></button>
                </td>
                <td className="num whitespace-nowrap">{c.examSerial || '—'}{c.examDate && <div className="text-xs text-muted">{fmtDate(c.examDate)}</div>}</td>
                <td className="min-w-[10rem]"><div className="font-medium">{c.name}</div>{c.fatherName && <div className="text-xs text-muted">Father: {c.fatherName}</div>}</td>
                <td className="min-w-[9rem] text-[13px]">{c.post}<div className="text-xs text-muted">{regionName(c.regionId)}</div></td>
                <td className="whitespace-nowrap">{ageLabel(c) || '—'}</td>
                <td className="min-w-[7rem] text-[13px]">{[c.homeUpazila, c.homeDistrict].filter(Boolean).join(', ') || '—'}</td>
                <td className="min-w-[14rem] max-w-[22rem] text-[12px] text-muted"><div className="line-clamp-3" title={c.education}>{c.education || '—'}</div></td>
                <td className="min-w-[14rem] max-w-[22rem] text-[12px]">
                  {c.expCurrent && <div className="line-clamp-2" title={c.expCurrent}><span className="text-muted">Now:</span> {c.expCurrent}</div>}
                  {c.expPrevious && <div className="line-clamp-2" title={c.expPrevious}><span className="text-muted">Before:</span> {c.expPrevious}</div>}
                  {c.cmTenure && <div><span className="text-muted">As CM:</span> {c.cmTenure}</div>}
                  {!c.expCurrent && !c.expPrevious && !c.cmTenure && <span className="text-muted">—</span>}
                </td>
                <td className="num whitespace-nowrap select-all">{c.mobile || '—'}</td>
                <td className="num text-right">{c.marksWritten ?? '—'}</td>
                <td className="num text-right">{c.marksViva ?? '—'}</td>
                <td className="num text-right">{c.marksPhysical ?? '—'}</td>
                <td className="num text-right font-semibold">{total(c) ?? '—'}</td>
                <td className="min-w-[10rem] text-[12px] text-muted">{c.remarks}{c.note && <div>{c.note}</div>}</td>
              </tr>
            ))}
            {list !== null && !rows.length && <tr><td colSpan={14} className="py-8 text-center text-muted">No profiles yet. Use “New profile”.</td></tr>}
          </tbody>
        </table>
      </div>
      {importing && <ImportDialog file={importing.file} p={importing.p} onClose={() => setImporting(null)} onDone={load} />}
      {editing && <ProfileDialog c={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={load} />}
      {deleting && (
        <Modal title="Delete profile" onClose={() => setDeleting(null)}
          footer={<><button className="btn" onClick={() => setDeleting(null)}>Back</button>
            <button className="btn btn-danger" onClick={async () => { if (await act(() => store.recruitDelete(deleting.id), `Profile of ${deleting.name} deleted.`)) { setDeleting(null); load(); } }}>Delete</button></>}>
          <p className="text-sm">Delete the profile of <span className="font-semibold">{deleting.name}</span>{deleting.examSerial && ` (serial ${deleting.examSerial})`}? This cannot be undone.</p>
        </Modal>
      )}
    </>
  );
}

type Form = Record<string, string>;
const toForm = (c: Candidate | null, regionId: string): Form => ({
  regionId: c?.regionId ?? regionId, post: c?.post ?? RECRUIT_POSTS[0], examVenue: c?.examVenue ?? '', examDate: c?.examDate ?? '', examSerial: c?.examSerial ?? '',
  name: c?.name ?? '', fatherName: c?.fatherName ?? '', education: c?.education ?? '', dob: c?.dob ?? '', ageText: c?.ageText ?? '',
  homeDistrict: c?.homeDistrict ?? '', homeUpazila: c?.homeUpazila ?? '', expCurrent: c?.expCurrent ?? '', expPrevious: c?.expPrevious ?? '', cmTenure: c?.cmTenure ?? '',
  mobile: c?.mobile ?? '', examFee: c?.examFee == null ? '' : String(c.examFee),
  marksWritten: c?.marksWritten == null ? '' : String(c.marksWritten), marksViva: c?.marksViva == null ? '' : String(c.marksViva),
  marksPhysical: c?.marksPhysical == null ? '' : String(c.marksPhysical), remarks: c?.remarks ?? '', note: c?.note ?? '',
});

function ProfileDialog({ c, onClose, onSaved }: { c: Candidate | null; onClose: () => void; onSaved: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const hra = me.role === 'HRA' && !!me.regionId;
  const [v, setV] = useState<Form>(() => toForm(c, hra ? me.regionId! : ''));
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((x) => ({ ...x, [k]: e.target.value }));
  const num = (k: string) => (v[k] === '' ? null : Number(v[k]));
  const tot = total({ marksWritten: num('marksWritten'), marksViva: num('marksViva'), marksPhysical: num('marksPhysical') });
  const age = ageOn(v.dob || null, v.examDate || null);
  const over = (k: string, max: number) => v[k] !== '' && (Number.isNaN(Number(v[k])) || Number(v[k]) < 0 || Number(v[k]) > max);
  const digits = v.mobile.replace(/\D/g, '');
  const err = !v.regionId ? 'Choose the Region.' : !v.name.trim() ? 'Write the candidate’s name.'
    : over('marksWritten', 50) || over('marksViva', 40) || over('marksPhysical', 10) ? 'Marks are out of 50, 40 and 10.'
    : v.mobile && !(digits.length === 11 || digits.length === 10 || (digits.length === 13 && digits.startsWith('880'))) ? 'The mobile number must have 11 digits.' : '';
  const save = async (again: boolean) => {
    setBusy(true);
    const ok = await act(() => store.recruitSave({ ...(c ? { id: c.id } : {}), ...v }), `${v.name.trim()} ${c ? 'updated' : 'added'}.`);
    setBusy(false);
    if (!ok) return;
    onSaved();
    if (again) setV((x) => ({ ...toForm(null, x.regionId), post: x.post, examVenue: x.examVenue, examDate: x.examDate, examFee: x.examFee,
      examSerial: /^\d+$/.test(x.examSerial) ? String(Number(x.examSerial) + 1) : '' }));
    else onClose();
  };
  const ta = 'input min-h-[4.5rem] py-2';
  return (
    <Modal wide title={c ? `Edit profile — ${c.name}` : 'New candidate profile'} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        {!c && <button className="btn" disabled={!!err || busy} onClick={() => save(true)}>Save and add next</button>}
        <button className="btn btn-primary" disabled={!!err || busy} onClick={() => save(false)}>Save</button>
      </>}>
      <div className="space-y-4 text-sm">
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="label mb-1">Exam</legend>
          <Field label="Region" htmlFor="rp-region">
            <select id="rp-region" className="input" value={v.regionId} onChange={set('regionId')} disabled={hra}>
              <option value="">Choose…</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label="Post" htmlFor="rp-post">
            <select id="rp-post" className="input" value={v.post} onChange={set('post')}>{RECRUIT_POSTS.map((p) => <option key={p}>{p}</option>)}</select>
          </Field>
          <Field label="Exam venue (পরীক্ষার স্থান)" htmlFor="rp-venue"><input id="rp-venue" className="input" value={v.examVenue} onChange={set('examVenue')} placeholder="e.g. Mymensingh Region Office" /></Field>
          <Field label="Exam date" htmlFor="rp-edate" hint={v.examDate ? fmtDate(v.examDate) : undefined}><input id="rp-edate" type="date" className="input" value={v.examDate} onChange={set('examDate')} /></Field>
          <Field label="Exam serial no. (পরীক্ষার সিরিয়াল নম্বর)" htmlFor="rp-serial"><input id="rp-serial" className="input" value={v.examSerial} onChange={set('examSerial')} /></Field>
          <Field label="Exam fee (পরীক্ষার ফি)" htmlFor="rp-fee"><input id="rp-fee" className="input" inputMode="numeric" value={v.examFee} onChange={set('examFee')} placeholder="200" /></Field>
        </fieldset>
        <fieldset className="grid gap-3 sm:grid-cols-3">
          <legend className="label mb-1">Candidate</legend>
          <Field label="Candidate's name (প্রার্থীর নাম)" htmlFor="rp-name"><input id="rp-name" className="input" value={v.name} onChange={set('name')} /></Field>
          <Field label="Father's name (পিতার নাম)" htmlFor="rp-father"><input id="rp-father" className="input" value={v.fatherName} onChange={set('fatherName')} /></Field>
          <Field label="Mobile (প্রার্থীর মোবাইল নম্বর)" htmlFor="rp-mobile"><input id="rp-mobile" className="input" inputMode="tel" value={v.mobile} onChange={set('mobile')} placeholder="01XXXXXXXXX" /></Field>
          <Field label="Date of birth" htmlFor="rp-dob" hint={age ? `Age ${age.y} yrs ${age.m} mos${v.examDate ? ' on the exam date' : ' today'}` : 'Age (বয়স) is worked out from it'}>
            <input id="rp-dob" type="date" className="input" value={v.dob} onChange={set('dob')} />
          </Field>
          {!v.dob && <Field label="Or age as written (বয়স)" htmlFor="rp-age"><input id="rp-age" className="input" value={v.ageText} onChange={set('ageText')} placeholder="33 বছর 2 মাস" /></Field>}
          <Field label="Home district (নিজ জেলা)" htmlFor="rp-dist"><input id="rp-dist" className="input" value={v.homeDistrict} onChange={set('homeDistrict')} /></Field>
          <Field label="Home upazila (নিজ উপজেলা)" htmlFor="rp-upa"><input id="rp-upa" className="input" value={v.homeUpazila} onChange={set('homeUpazila')} /></Field>
        </fieldset>
        <Field label="Education (শিক্ষাগত যোগ্যতার বিবরণ — every exam: name, division / GPA, board)" htmlFor="rp-edu">
          <textarea id="rp-edu" className={ta} value={v.education} onChange={set('education')} placeholder="SSC (Humanities), GPA 3.75, Dhaka Board | HSC … | BSS (Hons) …" />
        </Field>
        <fieldset className="grid gap-3 sm:grid-cols-[1fr_1fr_11rem]">
          <legend className="label mb-1">Experience (অভিজ্ঞতা — organisation, post, period, loan outstanding)</legend>
          <Field label="Current (চলমান অভিজ্ঞতা)" htmlFor="rp-expc"><textarea id="rp-expc" className={ta} value={v.expCurrent} onChange={set('expCurrent')} /></Field>
          <Field label="Previous (পূর্ব অভিজ্ঞতা)" htmlFor="rp-expp"><textarea id="rp-expp" className={ta} value={v.expPrevious} onChange={set('expPrevious')} /></Field>
          <Field label="Time as CM (সিএম পদে কর্মকাল)" htmlFor="rp-cm"><input id="rp-cm" className="input" value={v.cmTenure} onChange={set('cmTenure')} placeholder="4 years 11 months" /></Field>
        </fieldset>
        <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <legend className="label mb-1">Exam marks (পরীক্ষার নম্বর বিন্যাস)</legend>
          <Field label="Written (লিখিত) /50" htmlFor="rp-mw"><input id="rp-mw" className={cls('input', over('marksWritten', 50) && 'border-danger')} inputMode="decimal" value={v.marksWritten} onChange={set('marksWritten')} /></Field>
          <Field label="Viva (মৌখিক) /40" htmlFor="rp-mv"><input id="rp-mv" className={cls('input', over('marksViva', 40) && 'border-danger')} inputMode="decimal" value={v.marksViva} onChange={set('marksViva')} /></Field>
          <Field label="Physical appearance /10" htmlFor="rp-mp"><input id="rp-mp" className={cls('input', over('marksPhysical', 10) && 'border-danger')} inputMode="decimal" value={v.marksPhysical} onChange={set('marksPhysical')} /></Field>
          <div><div className="label">Total (সর্বমোট) /100</div><div className="num mt-2 font-display text-xl font-semibold">{tot ?? '—'}</div></div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Remarks (মন্তব্য)" htmlFor="rp-rem"><textarea id="rp-rem" className={ta} value={v.remarks} onChange={set('remarks')} /></Field>
          <Field label="Note" htmlFor="rp-note"><textarea id="rp-note" className={ta} value={v.note} onChange={set('note')} /></Field>
        </div>
        {err && (v.name || v.mobile || v.marksWritten) && <p className="text-xs text-danger">{err}</p>}
      </div>
    </Modal>
  );
}

/** v2.4.32: bulk add from any Excel layout — check the column mapping, set what the file leaves out, add. */
function ImportDialog({ file, p, onClose, onDone }: { file: string; p: ParsedSheet; onClose: () => void; onDone: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const me = model.me;
  const hra = me.role === 'HRA' && !!me.regionId;
  const match = useMemo(() => regionMatcher(model.regions), [model.regions]);
  const [cols, setCols] = useState<ColumnMap[]>(p.columns);
  const [regionId, setRegionId] = useState(hra ? me.regionId! : match(`${p.meta.examVenue} ${p.meta.titleText}`));
  const [post, setPost] = useState(p.meta.post);
  const [venue, setVenue] = useState(p.meta.examVenue);
  const [examDate, setExamDate] = useState(p.meta.examDate);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ added: number; skipped: number; failed: { row: number; name: string; error: string }[] } | null>(null);
  const profiles = useMemo(() => toProfiles(p, cols, { regionId, post, examVenue: venue, examDate }, match), [p, cols, regionId, post, venue, examDate, match]);
  const hasRegionCol = cols.some((c) => c.field === 'region');
  const missingRegion = !regionId && profiles.some((r) => !r.regionId);
  const setField = (col: number, f: FieldKey | 'skip') => setCols((x) => x.map((c) => (c.col === col ? { ...c, field: f } : c)));
  const go = async () => {
    setBusy(true);
    const total = { added: 0, skipped: 0, failed: [] as { row: number; name: string; error: string }[] };
    const ok = await act(async () => {
      for (let i = 0; i < profiles.length; i += 300) {
        const r = await store.recruitImport(profiles.slice(i, i + 300));
        total.added += r.added; total.skipped += r.skipped; total.failed.push(...r.failed.map((f) => ({ ...f, row: f.row + i })));
      }
    }, () => `${total.added} profile${total.added === 1 ? '' : 's'} added.`);
    setBusy(false);
    if (ok) { setResult(total); onDone(); }
  };
  const fields = Object.keys(FIELD_LABEL) as (FieldKey | 'skip')[];
  if (result) return (
    <Modal title="Upload finished" onClose={onClose} footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}>
      <div className="space-y-2 text-sm">
        <p><span className="font-semibold">{result.added}</span> added · <span className="font-semibold">{result.skipped}</span> already on the site (skipped) · <span className={cls('font-semibold', result.failed.length > 0 && 'text-danger')}>{result.failed.length}</span> not added</p>
        {result.failed.length > 0 && <div className="max-h-64 overflow-auto rounded border border-line p-2 text-xs">
          {result.failed.map((f) => <div key={f.row}>Row {f.row}{f.name ? ` — ${f.name}` : ''}: {f.error}</div>)}
        </div>}
      </div>
    </Modal>
  );
  return (
    <Modal wide title={`Upload — ${file}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy || !profiles.length || missingRegion} onClick={go}>{busy ? 'Adding…' : `Add ${profiles.length} profile${profiles.length === 1 ? '' : 's'}`}</button></>}>
      <div className="space-y-4 text-sm">
        <p className="text-muted">Sheet “{p.sheet}”, headings on row {p.headerRow + 1}: <span className="font-semibold text-ink">{profiles.length}</span> people found.
          {cols.some((c) => c.bijoy) && ' Bijoy (SutonnyMJ) text is turned into Unicode Bangla.'} Someone already on the site (same name, and the same exam date and serial or the same mobile) is skipped.</p>
        <fieldset className="grid gap-3 sm:grid-cols-4">
          <legend className="label mb-1">For everyone in this file {hasRegionCol ? '(the file’s own Region column wins)' : ''}</legend>
          <Field label="Region" htmlFor="im-region">
            <select id="im-region" className={cls('input', missingRegion && 'border-danger')} value={regionId} onChange={(e) => setRegionId(e.target.value)} disabled={hra}>
              <option value="">Choose…</option>
              {model.regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          <Field label="Post" htmlFor="im-post"><select id="im-post" className="input" value={post} onChange={(e) => setPost(e.target.value)}>{RECRUIT_POSTS.map((x) => <option key={x}>{x}</option>)}</select></Field>
          <Field label="Exam venue" htmlFor="im-venue"><input id="im-venue" className="input" value={venue} onChange={(e) => setVenue(e.target.value)} /></Field>
          <Field label="Exam date" htmlFor="im-date" hint={examDate ? fmtDate(examDate) : undefined}><input id="im-date" type="date" className="input" value={examDate} onChange={(e) => setExamDate(e.target.value)} /></Field>
        </fieldset>
        <div>
          <div className="label mb-1">Columns — check what each one is used for</div>
          <div className="tbl-wrap max-h-64 rounded border border-line">
            <table className="tbl">
              <thead><tr><th>Column in the file</th><th>Used as</th><th>Example (as it will be saved)</th></tr></thead>
              <tbody>
                {cols.filter((c) => c.label || c.sample).map((c) => (
                  <tr key={c.col}>
                    <td className="min-w-[12rem] text-[13px]">{c.label || <span className="text-muted">(no heading)</span>}</td>
                    <td><select className="input py-1" value={c.field} onChange={(e) => setField(c.col, e.target.value as FieldKey | 'skip')}>
                      {fields.map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}
                    </select></td>
                    <td className="max-w-[22rem] truncate text-[12px] text-muted" title={c.sample}>{c.sample}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <div className="label mb-1">First people</div>
          <div className="tbl-wrap rounded border border-line">
            <table className="tbl">
              <thead><tr><th>Serial</th><th>Name</th><th>Father</th><th>Home</th><th>Mobile</th><th>Age</th><th className="text-right">Marks</th></tr></thead>
              <tbody>
                {profiles.slice(0, 5).map((r, i) => (
                  <tr key={i}>
                    <td>{r.examSerial}</td><td>{r.name}</td><td>{r.fatherName}</td><td>{[r.homeUpazila, r.homeDistrict].filter(Boolean).join(', ')}</td>
                    <td className="num">{r.mobile}</td><td>{r.dob ? ageLabel({ dob: r.dob, examDate: r.examDate || null, ageText: '' }) : r.ageText}</td>
                    <td className="num text-right">{[r.marksWritten, r.marksViva, r.marksPhysical].filter(Boolean).join(' + ') || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {missingRegion && <p className="text-xs text-danger">Choose the Region.</p>}
      </div>
    </Modal>
  );
}
