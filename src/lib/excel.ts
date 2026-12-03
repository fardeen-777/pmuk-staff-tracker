// Excel / CSV export via SheetJS. Staff IDs are written as text cells so leading zeros survive.
import * as XLSX from 'xlsx';

type Cell = string | number | null | undefined;

interface ClaudeHost { use?: (name: string) => Promise<{ save: (r: { filename: string; data: Blob | ArrayBuffer | string }) => Promise<unknown> } | null> }

/** Save a file: inside a claude.ai artifact use the viewer's downloads capability, else a normal browser download. */
export async function saveFile(filename: string, data: ArrayBuffer | string, mime: string): Promise<void> {
  const host = (window as unknown as { claude?: ClaudeHost }).claude;
  if (host?.use) {
    const d = await host.use('downloads').catch(() => null);
    if (d) {
      try {
        await d.save({ filename, data: new Blob([data], { type: mime }) });
        return;
      } catch (e) {
        const code = (e as { code?: string }).code;
        if (code === 'declined') return;
        throw new Error('The download could not start here. Open the app in a normal browser tab to export.');
      }
    }
  }
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export interface SheetSpec {
  name: string; // max 31 chars, sanitised here
  title?: string; // optional first row
  headers: string[];
  rows: Cell[][];
  textCols?: number[]; // column indexes forced to text (Staff ID)
  widths?: number[];
}

function sheetName(n: string, used: Set<string>): string {
  let s = n.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet';
  let i = 2;
  while (used.has(s.toLowerCase())) s = `${s.slice(0, 27)} ${i++}`;
  used.add(s.toLowerCase());
  return s;
}

export function buildWorkbook(sheets: SheetSpec[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  for (const sh of sheets) {
    const aoa: Cell[][] = [];
    if (sh.title) aoa.push([sh.title], []);
    const headerRow = aoa.length;
    aoa.push(sh.headers, ...sh.rows);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    // force text on Staff ID columns
    (sh.textCols ?? []).forEach((c) => {
      for (let r = headerRow + 1; r < aoa.length; r++) {
        const ref = XLSX.utils.encode_cell({ r, c });
        if (ws[ref]) { ws[ref].t = 's'; ws[ref].v = String(ws[ref].v); ws[ref].z = '@'; }
      }
    });
    ws['!cols'] = sh.headers.map((h, i) => ({ wch: sh.widths?.[i] ?? Math.min(48, Math.max(8, h.length + 2, ...sh.rows.slice(0, 300).map((r) => String(r[i] ?? '').length + 1))) }));
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: headerRow, c: 0 }, e: { r: aoa.length - 1, c: sh.headers.length - 1 } }) };
    XLSX.utils.book_append_sheet(wb, ws, sheetName(sh.name, used));
  }
  return wb;
}

export async function downloadXlsx(filename: string, sheets: SheetSpec[]) {
  const wb = buildWorkbook(sheets);
  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  await saveFile(filename, out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

export async function downloadCsv(filename: string, headers: string[], rows: Cell[][]) {
  const esc = (v: Cell) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const body = [headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  await saveFile(filename, '﻿' + body, 'text/csv;charset=utf-8');
}

export const fileStamp = () => new Date().toISOString().slice(0, 10);
export const safeName = (s: string) => s.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_|_$/g, '');
