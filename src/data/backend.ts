// Phase 1 persistence: IndexedDB, with an in-memory fallback when the browser blocks storage
// (private windows, some embedded previews). Only store.ts imports this file.
// Phase 2 deletes this file and re-implements store.ts on Supabase.

export type StoreName = 'regions' | 'areas' | 'offices' | 'staff' | 'users' | 'activity' | 'transfers' | 'leaves' | 'resignations' | 'meta';
export const ALL_STORES: StoreName[] = ['regions', 'areas', 'offices', 'staff', 'users', 'activity', 'transfers', 'leaves', 'resignations', 'meta'];

export interface TxApi {
  get<T>(store: StoreName, key: string): Promise<T | undefined>;
  getAll<T>(store: StoreName): Promise<T[]>;
  byIndex<T>(store: StoreName, index: string, value: string): Promise<T[]>;
  put(store: StoreName, value: object): void;
  del(store: StoreName, key: string): void;
  clear(store: StoreName): void;
}

export interface Backend {
  kind: 'indexeddb' | 'memory';
  getAll<T>(store: StoreName): Promise<T[]>;
  tx<R>(stores: StoreName[], fn: (t: TxApi) => Promise<R>): Promise<R>;
}

const DB_NAME = 'pmuk-staff-tracker';
const DB_VERSION = 3;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function openIdb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      const mk = (n: StoreName, keyPath: string) => (db.objectStoreNames.contains(n) ? null : db.createObjectStore(n, { keyPath }));
      mk('regions', 'id');
      mk('areas', 'id');
      mk('offices', 'id');
      const st = mk('staff', 'id');
      st?.createIndex('officeId', 'officeId');
      st?.createIndex('staffId', 'staffId');
      const us = mk('users', 'id');
      us?.createIndex('username', 'username');
      mk('activity', 'id');
      mk('transfers', 'id');
      mk('leaves', 'id');
      mk('resignations', 'id');
      mk('meta', 'key');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('Storage is blocked by another open tab of an older version. Close other tabs and reload.'));
  });
}

class IdbBackend implements Backend {
  kind = 'indexeddb' as const;
  constructor(private db: IDBDatabase) {}

  async getAll<T>(store: StoreName): Promise<T[]> {
    const t = this.db.transaction(store, 'readonly');
    return req(t.objectStore(store).getAll()) as Promise<T[]>;
  }

  tx<R>(stores: StoreName[], fn: (t: TxApi) => Promise<R>): Promise<R> {
    const t = this.db.transaction(stores, 'readwrite');
    const api: TxApi = {
      get: (s, k) => req(t.objectStore(s).get(k)),
      getAll: (s) => req(t.objectStore(s).getAll()),
      byIndex: (s, i, v) => req(t.objectStore(s).index(i).getAll(v)),
      put: (s, v) => void t.objectStore(s).put(v),
      del: (s, k) => void t.objectStore(s).delete(k),
      clear: (s) => void t.objectStore(s).clear(),
    };
    return new Promise<R>((res, rej) => {
      let result: R;
      let failed: unknown = null;
      t.oncomplete = () => (failed ? rej(failed) : res(result));
      t.onerror = () => rej(t.error ?? failed);
      t.onabort = () => rej(failed ?? t.error ?? new Error('Save cancelled'));
      fn(api).then(
        (r) => (result = r),
        (e) => {
          failed = e;
          try { t.abort(); } catch { /* already finished */ }
        },
      );
    });
  }
}

const KEYS: Record<StoreName, string> = { regions: 'id', areas: 'id', offices: 'id', staff: 'id', users: 'id', activity: 'id', transfers: 'id', leaves: 'id', resignations: 'id', meta: 'key' };

class MemoryBackend implements Backend {
  kind = 'memory' as const;
  private data = new Map<StoreName, Map<string, object>>(ALL_STORES.map((s) => [s, new Map()]));

  async getAll<T>(store: StoreName): Promise<T[]> {
    return [...this.data.get(store)!.values()].map((v) => structuredClone(v)) as T[];
  }

  async tx<R>(stores: StoreName[], fn: (t: TxApi) => Promise<R>): Promise<R> {
    // Apply writes only if fn succeeds.
    const pending: (() => void)[] = [];
    const m = (s: StoreName) => {
      if (!stores.includes(s)) throw new Error(`Store ${s} not in transaction`);
      return this.data.get(s)!;
    };
    const api: TxApi = {
      get: async (s, k) => structuredClone(m(s).get(k)) as never,
      getAll: async (s) => [...m(s).values()].map((v) => structuredClone(v)) as never,
      byIndex: async (s, i, v) => [...m(s).values()].filter((x) => (x as Record<string, unknown>)[i] === v).map((x) => structuredClone(x)) as never,
      put: (s, v) => pending.push(() => m(s).set((v as Record<string, string>)[KEYS[s]], structuredClone(v))),
      del: (s, k) => pending.push(() => m(s).delete(k)),
      clear: (s) => pending.push(() => m(s).clear()),
    };
    const r = await fn(api);
    pending.forEach((p) => p());
    return r;
  }
}

export async function openBackend(): Promise<Backend> {
  try {
    if (typeof indexedDB === 'undefined') throw new Error('no indexedDB');
    // some browsers / file:// setups never answer; fall back after 6 seconds instead of waiting forever
    const db = await Promise.race([
      openIdb(),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('IndexedDB did not open')), 6000)),
    ]);
    return new IdbBackend(db);
  } catch {
    return new MemoryBackend();
  }
}
