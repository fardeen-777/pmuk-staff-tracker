// v2.4.25 A list of people behind a number (e.g. samity-assigned staff with no program). Names open their office row; Staff IDs open the profile.
import { useAction, useApp } from '../state';
import { Icon, Modal } from './ui';
import { IdLink, OfficeLink, PersonLink } from './Links';
import type { Staff } from '../data/types';
import { downloadXlsx, fileStamp } from '../lib/excel';

export function PeopleListModal({ title, sub, people, file, onClose }: { title: string; sub?: string; people: Staff[]; file: string; onClose: () => void }) {
  const { model } = useApp();
  const act = useAction();
  const officeOf = (s: Staff) => model.allOfficeById.get(s.officeId);
  const area = (s: Staff) => model.areaById.get(officeOf(s)?.areaId ?? '')?.name ?? '';
  const region = (s: Staff) => (model.regionById.get(officeOf(s)?.regionId ?? '')?.name ?? '').replace(/ Region$/, '');
  const rows = [...people].sort((a, z) => region(a).localeCompare(region(z)) || model.label(a.officeId).localeCompare(model.label(z.officeId)) || a.name.localeCompare(z.name));
  const exportRows = () => act(() => downloadXlsx(`${file}_${fileStamp()}.xlsx`, [{
    name: 'People', title,
    headers: ['SL', 'Staff ID', 'Name', 'Designation', 'PME / PMF', 'Office', 'Area', 'Region'],
    rows: rows.map((s, i) => [i + 1, s.staffId, s.name, s.designation, s.program, officeOf(s)?.name ?? '', area(s), region(s)]),
    textCols: [1],
  }]));
  return (
    <Modal title={title} onClose={onClose} wide
      footer={<><button className="btn" disabled={!rows.length} onClick={exportRows}><Icon name="download" className="h-3.5 w-3.5" /> Excel</button><button className="btn btn-primary" onClick={onClose}>Close</button></>}>
      <div className="space-y-2">
        <p className="text-sm text-muted">{rows.length.toLocaleString('en-US')} {rows.length === 1 ? 'person' : 'people'}{sub ? ` · ${sub}` : ''}</p>
        <div className="tbl-wrap max-h-[60vh]">
          <table className="tbl text-sm">
            <thead><tr><th>SL</th><th>Staff ID</th><th>Name</th><th>Designation</th><th>Office</th><th>Region</th></tr></thead>
            <tbody>
              {rows.map((s, i) => (
                <tr key={s.id}>
                  <td className="num text-muted">{i + 1}</td>
                  <td className="whitespace-nowrap"><IdLink staffRef={s.id} staffId={s.staffId} /></td>
                  <td className="min-w-[9rem]"><PersonLink staffRef={s.id} name={s.name} /></td>
                  <td className="min-w-[10rem]">{s.designation}</td>
                  <td className="min-w-[10rem]"><OfficeLink id={s.officeId} highlight={s.id} /><div className="text-xs text-muted">{area(s)}</div></td>
                  <td className="whitespace-nowrap">{region(s)}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={6} className="py-6 text-center text-muted">Nobody.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </Modal>
  );
}
