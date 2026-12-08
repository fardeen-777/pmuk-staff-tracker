// v2.4.5: a one-page app keeps running the code it first loaded, even after a new version is deployed.
// Check version.json now and then; once a newer build is out, the next move to another page reloads the site
// (never in the middle of typing: only when you click to another page).
declare const __BUILD_ID__: string;

let stale = false;
async function check() {
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const j = (await r.json()) as { build?: string };
    if (j.build && j.build !== __BUILD_ID__) stale = true;
  } catch { /* offline or no version file (single-file build): carry on */ }
}

export function startUpdateCheck() {
  if (import.meta.env.DEV) return;
  check();
  setInterval(check, 5 * 60 * 1000);
  window.addEventListener('focus', check);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  window.addEventListener('hashchange', () => { if (stale) location.reload(); });
}
