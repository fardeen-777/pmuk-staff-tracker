import { useCallback, useEffect, useState } from 'react';
import * as store from './data/store';
import { AppProvider } from './state';
import { Login } from './screens/Login';
import { Shell } from './screens/Shell';
import { S } from './strings';

export default function App() {
  const [phase, setPhase] = useState<'loading' | 'login' | 'in' | 'error'>('loading');
  const [model, setModel] = useState<store.Model | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    (async () => {
      try {
        await store.ready();
        const u = await store.restoreSession();
        if (u) {
          setModel(await store.loadModel());
          setPhase('in');
        } else setPhase('login');
      } catch (e) {
        setMsg((e as Error).message);
        setPhase('error');
      }
    })();
  }, []);

  const onLogout = useCallback((m?: string) => {
    store.logout();
    setModel(null);
    setMsg(m ?? '');
    setPhase('login');
    try { history.replaceState(null, '', location.pathname + location.search); } catch { /* sandboxed */ }
  }, []);

  if (phase === 'loading') return <div className="grid min-h-screen place-items-center text-muted">{S.loading}</div>;
  if (phase === 'error') return <div className="grid min-h-screen place-items-center p-6 text-danger">{msg}</div>;
  if (phase === 'login' || !model)
    return (
      <Login
        message={msg}
        onLoggedIn={async () => {
          setModel(await store.loadModel());
          setMsg('');
          setPhase('in');
        }}
      />
    );
  return (
    <AppProvider key={model.me.userId} initial={model} onLogout={onLogout}>
      <Shell />
    </AppProvider>
  );
}
