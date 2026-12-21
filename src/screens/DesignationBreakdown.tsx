import type { DesignationLevel, Staff } from '../data/types';
import { useApp } from '../state';
import { GLOBAL_ORDER } from '../data/designations';

export function designationRows(staff: Staff[], order: string[]) {
  const map = new Map<string, { pme: number; pmf: number; common: number; missing: number }>();
  staff.forEach((s) => {
    if (s.designation === 'Trainee') return; // v2.4: trainees are not staff counts
    const k = s.designation || '(no designation)';
    const r = map.get(k) ?? { pme: 0, pmf: 0, common: 0, missing: 0 };
    if (s.program === 'PME') r.pme++;
    else if (s.program === 'PMF' || s.program === 'UNITED') r.pmf++;
    else r.common++; // no PME / PMF tag
    map.set(k, r);
  });
  const rank = (n: string) => {
    const i = order.indexOf(n);
    return i < 0 ? 999 : i;
  };
  return [...map.entries()].sort((a, z) => rank(a[0]) - rank(z[0]) || a[0].localeCompare(z[0]));
}

export function DesignationBreakdown({ staff, level }: { staff: Staff[]; level?: DesignationLevel }) {
  const { model } = useApp();
  const order = level
    ? model.designations.filter((d) => d.level === level).sort((a, z) => a.order - z.order).map((d) => d.name)
    : GLOBAL_ORDER;
  const rows = designationRows(staff, order);
  const hasMissing = false;
  if (!rows.length) return <p className="text-sm text-muted">No active staff.</p>;
  const tot = rows.reduce((a, [, r]) => ({ pme: a.pme + r.pme, pmf: a.pmf + r.pmf, common: a.common + r.common, missing: a.missing + r.missing }), { pme: 0, pmf: 0, common: 0, missing: 0 });
  return (
    <div className="panel tbl-wrap">
      <table className="tbl">
        <thead>
          <tr>
            <th>Designation</th>
            <th className="text-right">PME</th>
            <th className="text-right">PMF</th>
            {hasMissing && <th className="text-right">No program</th>}
            <th className="text-right">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([d, r]) => (
            <tr key={d}>
              <td className="min-w-[14rem]">{d}</td>
              <td className="num text-right">{r.pme || <span className="text-muted">0</span>}</td>
              <td className="num text-right">{r.pmf || <span className="text-muted">0</span>}</td>
              {hasMissing && <td className="num text-right text-danger">{r.missing || ''}</td>}
              <td className="num text-right font-medium">{r.pme + r.pmf + r.common + r.missing}</td>
            </tr>
          ))}
          <tr className="font-semibold [&>td]:bg-sunken">
            <td>Total</td>
            <td className="num text-right">{tot.pme}</td>
            <td className="num text-right">{tot.pmf}</td>
            {hasMissing && <td className="num text-right text-danger">{tot.missing}</td>}
            <td className="num text-right">{tot.pme + tot.pmf + tot.common + tot.missing}</td>
          </tr>
        </tbody>
      </table>
      {tot.common > 0 && <p className="px-3 py-2 text-xs text-muted">Total includes {tot.common} without a PME / PMF tag (accounts, office assistants and others). Trainees are not counted.</p>}
    </div>
  );
}
