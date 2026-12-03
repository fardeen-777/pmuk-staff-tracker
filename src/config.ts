// Where the data lives.
// Without these two values the app runs in "browser mode": data stays in this browser (Phase 1 prototype).
// With them it uses the shared Supabase database (Phase 2). Set them at build time:
//   VITE_SUPABASE_URL=https://xxxx.supabase.co  VITE_SUPABASE_ANON_KEY=...  npm run build
// Both values are public by design: the database only answers through functions that check the session.
const env = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}) as Record<string, string | undefined>;

export const SUPABASE_URL = (env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
export const SUPABASE_KEY = (env.VITE_SUPABASE_ANON_KEY ?? '').trim();
export const REMOTE = !!(SUPABASE_URL && SUPABASE_KEY);
