'use client';
import { useEffect, useRef } from 'react';
import { describeClientFailure } from './lib/auth/client-failure';

/** Deliberately independent of auth, workspace, storage and the app shell. */
export default function GlobalError({ error }: { error: Error & { digest?: string }; reset?: () => void }) {
  const reported = useRef<Error | null>(null);
  useEffect(() => {
    if (reported.current === error) return;
    reported.current = error;
    void fetch('/api/access/client-error', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(describeClientFailure(error, window.location.pathname)),
    }).catch(() => { /* Recovery must remain available if diagnostics fail. */ });
  }, [error]);
  return <html lang="fr"><body style={{ margin: 0, background: '#f5f7fa', color: '#182d43', fontFamily: 'Arial, sans-serif' }}>
    <main style={{ maxWidth: 480, margin: '15vh auto', padding: 28 }}>
      <p>ÉQUIPE FORBES · CRM</p><h1 style={{ fontSize: 26 }}>Impossible de charger cette page</h1>
      <p>Réessayez ou revenez à la connexion. Vos données sont conservées.</p>
      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 24 }}>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: '10px 16px', cursor: 'pointer' }}>Réessayer</button>
        <a href="/login" style={{ padding: '10px 0', color: 'inherit' }}>Revenir à la connexion</a>
      </div>
    </main>
  </body></html>;
}
