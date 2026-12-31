import { checkSession } from '../lib/sessionExpired.js';
import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import { preserveHidden, siteRegistry, siteLibrary } from '../lib/siteModels.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API_BASE_DEFAULT, LOCAL_CONSUMPTION_TEST } from '../config.js';
import useBackendRegistry from '../hooks/useBackendRegistry.js';
import { browserCredentialKey, emptyLibrary } from './workspaceModelKeys.js';
import {useTokenDance} from '../hooks/useTokenDance.js';
import { importWithRetry } from '../lib/chunkRecovery.js';

// Lifecycle audit (with the generated model catalog) is only needed to save.
const loadModelAudit = () => importWithRetry(() => import('../lib/modelAudit.js'));

export default function useWorkspaceModels(userId, base = API_BASE_DEFAULT) {
  const catalog = useBackendRegistry(base, { refreshMs: 0, timeoutMs: 60000 });
  const tokenDance = useTokenDance(base,userId,!globalSite && Boolean(userId));
  const [complete, setLibrary] = useState(emptyLibrary), [summary, setSummary] = useState(null);
  const library = useMemo(()=>siteLibrary(complete),[complete]);
  const registry = useMemo(()=>siteRegistry(catalog.registry),[catalog.registry]);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [ready, setReady] = useState(false);
  const live = useRef(true), lock = useRef(false);
  const guestKey = `tuyan.workspace-models.v1:${base}:guest`;
  const request = useCallback(async (path, body) => {
    const res = await fetch(base + path, { method: body ? 'PUT' : 'GET', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Workspace-Account': userId || '' }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    checkSession(res.status,userId);
    const data = await res.json();
    if (!res.ok) throw Error(data.error || data.message || ui('账号数据读取失败'));
    return data;
  }, [base, userId]);
  const decorate = data => ({ ...data, connections: data.connections.map(c => ({ ...c, hasCredential: c.scope === 'browser' ? !!localStorage.getItem(browserCredentialKey(base, userId, c)) : c.hasCredential })) });
  const refresh = useCallback(async () => {
    try {
      const data = userId ? await request('/api/model-library') : JSON.parse(localStorage.getItem(guestKey) || 'null') || emptyLibrary();
      if (live.current) { setLibrary(decorate(data)); setReady(true); setError(''); }
    } catch (e) { if (live.current) setError(e.message); }
    if (userId && LOCAL_CONSUMPTION_TEST) try { const data = await request('/api/workspace-account'); if (live.current) setSummary(data); } catch (e) { if (live.current) setSummary({ error: e.message }); }
  }, [userId, request, guestKey]);
  useEffect(() => { live.current = true; void refresh(); return () => { live.current = false; }; }, [refresh]);
  async function save(next, credentialChange, { intent = 'save' } = {}) {
    if (lock.current || !ready) return false;
    lock.current = true; setBusy(true); setError('');
    try {
      const { assertModelLibraryAdditions } = await loadModelAudit();
      assertModelLibraryAdditions(next, library.revision ? library : null, Date.now(), intent);
      const retained = preserveHidden(complete, library, next);
      const connections = retained.connections.map(({ hasCredential, ...c }) => c);
      const body = { revision: library.revision, connections, models: retained.models, intent };
      if (credentialChange?.value) {
        const c = connections.find(c => c.id === credentialChange.id);
        if (c.scope === 'account') body.credentials = { [c.id]: credentialChange.value };
        // Browser secrets are persisted only after metadata CAS succeeds.
      }
      const data = userId ? await request('/api/model-library', body) : { ...body, revision: body.revision + 1 };
      if (credentialChange?.value) {
        const connection = connections.find(c => c.id === credentialChange.id);
        if (connection.scope === 'browser') localStorage.setItem(browserCredentialKey(base, userId, connection), credentialChange.value);
      }
      // A key moved out of the browser leaves no plaintext copy behind.
      for (const connection of connections) {
        const previous = library.connections.find(c => c.id === connection.id);
        if (previous?.scope === 'browser' && connection.scope !== 'browser') localStorage.removeItem(browserCredentialKey(base, userId, previous));
      }
      if (!userId) localStorage.setItem(guestKey, JSON.stringify(data));
      if (live.current) setLibrary(decorate(data));
      return true;
    } catch (e) { if (live.current) setError(e.message); return false; }
    finally { lock.current = false; if (live.current) setBusy(false); }
  }
  return { ...catalog, registry, library, summary:globalSite ? summary || {} : {...summary, tokenDance:tokenDance.connection}, tokenDance, busy, ready, error, save, refresh, userId };
}
