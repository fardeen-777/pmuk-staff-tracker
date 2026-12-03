import { useEffect, useMemo, useState } from 'react';
import * as store from '../data/store';
import { useApp } from '../state';
import { Icon, PageHead, ProgramChip } from '../components/ui';
import { countsByOffice } from '../lib/stats';
import { S } from '../strings';

export function useSearch(q: string): store.SearchResult | null {
  const { version } = useApp();
  const [res, setRes] = useState<store.SearchResult | null>(null);
  useEffect(() => {
    if (!q.trim()) { setRes(null); return; }
    const t = setTimeout(() => store.search(q).then(setRes), 120);
    return () => clearTimeout(t);
  }, [q, version]);
  return res;
}

export function SearchResults({ res, onPick }: { res: store.SearchResult | null; onPick?: () => void }) {
  const { model, nav } = useApp();
  const counts = useMemo(() => countsByOffice(model), [model]);
  if (!res) return <p className="px-2 py-3 text-sm text-muted">{S.loading}</p>;
  if (!res.offices.length && !res.staff.length) return <p className="px-2 py-3 text-sm text-muted">{S.noResults}</p>;
  return (
    <div className="space-y-3">
      {res.offices.length > 0 && (
        <div>
          <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted">{S.offices}</div>
          <ul>
            {res.offices.map((o) => {
              const c = counts.get(o.id);
              return (
                <li key={o.id}>
                  <button
                    className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left hover:bg-sunken"
                    onClick={() => { onPick?.(); nav({ page: 'office', id: o.id }, { breakdown: true }); }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{model.label(o)}</span>
                      <span className="block truncate text-xs text-muted">
                        {o.type} · {[o.areaId && model.areaById.get(o.areaId)?.name, model.regionById.get(o.regionId)?.name].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {c && <span className="num shrink-0 text-xs text-muted">{c.total} staff</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      {res.staff.length > 0 && (
        <div>
          <div className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted">{S.staff}</div>
          <ul>
            {res.staff.map((s) => (
              <li key={s.id}>
                <button
                  className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-2 text-left hover:bg-sunken"
                  onClick={() => { onPick?.(); nav({ page: 'office', id: s.officeId }, { highlight: s.id }); }}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{s.name}</span>
                    <span className="block truncate text-xs text-muted"><span className="font-mono">{s.staffId}</span> · {s.designation} · {model.label(s.officeId)}</span>
                  </span>
                  <ProgramChip p={s.program} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function SearchPage() {
  const [q, setQ] = useState('');
  const res = useSearch(q);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHead title={S.searchTitle} sub={S.searchIntro} />
      <div className="relative mb-3">
        <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input id="page-search" autoFocus className="input py-2.5 pl-9 text-base" placeholder={S.searchPlaceholder} value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {q.trim() ? (
        <div className="panel p-2"><SearchResults res={res} /></div>
      ) : (
        <p className="text-sm text-muted">Try “Hizla”, “Gournadi Area Office” or a Staff ID such as 0990…</p>
      )}
    </div>
  );
}
