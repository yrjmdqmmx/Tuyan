import { ui } from '../lib/siteText.js';
import { Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { referenceLibraryRequest } from '@paperbanana/api';
import { API_BASE_DEFAULT } from '../config.js';
import ReferenceLibraryPanel from '../components/ReferenceLibraryPanel.jsx';
import { buildReferencePageRequest, REFERENCE_SELECTION_LIMIT } from '../lib/referenceGallery.js';
import { currentDraft, currentJournal } from './workspaceState.js';
import HomeTemplateCarousel from './HomeTemplateCarousel.jsx';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

const InfographicGallery = lazyWithRetry(()=>import('../infographic/InfographicGallery.jsx'));
const JournalStyleGallery = lazyWithRetry(() => import('../components/JournalStyleGallery.jsx'));

function applyStyle({ applyPreset: { widthMm, stylePreset, legacyPaletteId } }, selection) {
  return (state, dispatch) => {
    const { refineContext } = currentJournal(state);
    const draft = currentDraft(state);
    const journalSelection = refineContext?.contentType ? { ...selection, contentType: refineContext.contentType } : selection;
    // SET_JOURNAL also writes source declarations. Restore the original
    // declarations in both modes: choosing a style cannot classify an upload.
    dispatch({ type: 'SET_JOURNAL', selection: journalSelection });
    const settings = {};
    for (const [mode, value] of Object.entries(draft.settings)) {
      settings[mode] = { ...value, journalSelection };
      if (value.figureStyle?.widthMm) settings[mode].figureStyle = { ...value.figureStyle, widthMm };
    }
    const active = settings[draft.mode];
    active.figureStyle = { ...active.figureStyle, stylePreset, palette: legacyPaletteId, widthMm };
    dispatch({ type: 'EDIT_DRAFT', patch: { settings } });
  };
}

const requestPage = options => referenceLibraryRequest(API_BASE_DEFAULT, { runtime: 'gateway' }, options);
const validId = id => typeof id === 'string' && /^journal_[a-z0-9._-]{1,110}$/i.test(id);
function savedFavorites(key) {
  try {
    const ids = JSON.parse(window.localStorage.getItem(key));
    if (Array.isArray(ids)) return [...new Set(ids.filter(validId))];
  } catch { /* Storage can be disabled in private windows. */ }
  return [];
}

// Exact lookup is limited to six IDs. A withdrawn case must not hide the rest.
async function exactRows(ids, signal) {
  try {
    const result = await requestPage({ referenceIds: ids, signal });
    return result.references.filter(row => ids.includes(row.id));
  } catch (error) {
    if (signal.aborted || (error.status !== 422 && error.details?.businessCode !== 'REFERENCE_LICENSE_UNVERIFIED')) throw error;
    if (ids.length === 1) return [];
    const mid = Math.ceil(ids.length / 2);
    return [...await exactRows(ids.slice(0, mid), signal), ...await exactRows(ids.slice(mid), signal)];
  }
}

export default function WorkspaceReferences({ selectedIds = [], onChange, initialTab, onClose, onApply, onReference, onInfographic, onApplyJournalStyle, userId, returnFocusRef }) {
  const [data, setData] = useState({ references: [], pageInfo: null });
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [tab, setTab] = useState(initialTab || 'papers');
  const key = 'tuyan.reference-favorites.v1:' + (userId || 'guest');
  const [favorites, setFavorites] = useState(() => initialTab ? savedFavorites(key) : []);
  const [cache, setCache] = useState(() => new Map());
  const [lookupError, setLookupError] = useState(''), [retry, setRetry] = useState(0);
  const request = useRef(null), lastQuery = useRef({});
  const [storageWarning, setStorageWarning] = useState('');
  const missing = [...new Set(tab === 'favorites' ? favorites : selectedIds)].filter(id => !cache.has(id) && validId(id));
  const lookupKey = missing.join('|');

  useEffect(() => {
    setLookupError('');
    if (!lookupKey) return;
    const controller = new AbortController();
    const ids = lookupKey.split('|');
    async function restore() {
      const rows = new Map();
      for (let i = 0; i < ids.length && !controller.signal.aborted; i += 6) {
        for (const item of await exactRows(ids.slice(i, i + 6), controller.signal)) rows.set(item.id, item);
      }
      if (!controller.signal.aborted) setCache(current => new Map([...current, ...ids.map(id => [id, rows.get(id)])]));
    }
    restore().catch(e => { if (!controller.signal.aborted) setLookupError(e.message); });
    return () => controller.abort();
  }, [tab, lookupKey, retry]);

  function favorite(id) {
    if (!validId(id) || !cache.get(id)) return;
    const next = favorites.includes(id) ? favorites.filter(value => value !== id) : [id, ...favorites];
    setFavorites(next);
    try { window.localStorage.setItem(key, JSON.stringify(next)); }
    catch { setStorageWarning(ui('浏览器存储不可用，本次收藏仅在当前窗口保留。')); }
  }
  async function load(options = {}) {
    lastQuery.current = options;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const { references, ...pageInfo } = await requestPage({ ...buildReferencePageRequest(options), signal: controller.signal });
      if (!controller.signal.aborted) {
        setData({ references, pageInfo });
        setCache(current => new Map([...current, ...references.map(item => [item.id, item])]));
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  useEffect(() => {
    if (tab === 'papers' && !data.pageInfo) void load(lastQuery.current);
  }, [tab]);
  useEffect(() => () => request.current?.abort(), []);
  const templates = initialTab && <HomeTemplateCarousel all onApply={onApply} onReference={onReference} selectedIds={selectedIds} />;
  const panel = <ReferenceLibraryPanel backdropClassName="tw-nested-backdrop"
    {...data} references={tab === 'favorites' ? favorites.map(id => cache.get(id)).filter(Boolean) : data.references}
    restored={cache} selectedIds={selectedIds} error={tab === 'papers' ? error : ''} onRetryPage={()=>load(lastQuery.current)} storageWarning={storageWarning} isLoading={tab === 'favorites' ? Boolean(lookupKey && !lookupError) : tab === 'papers' && busy}
    lookupError={lookupError} onRetry={() => {setLookupError('');setRetry(value => value + 1);}}
    infographics={onInfographic && <Suspense fallback={<span role="status">{ui('正在打开信息图模板…')}</span>}><InfographicGallery onOpen={onInfographic}/></Suspense>}
    journalStyles={initialTab && <Suspense fallback={<span role="status">{ui('正在打开顶刊风格…')}</span>}>
      <JournalStyleGallery onApplyJournalStyle={onApplyJournalStyle && ((card, selection) => onApplyJournalStyle(applyStyle(card, selection)))} />
    </Suspense>}
    tab={tab} onTab={setTab} templates={templates} onClose={onClose} returnFocusRef={returnFocusRef}
    favorites={favorites} onFavorite={initialTab ? favorite : undefined}
    onRequest={load} readOnly={!onChange} onClear={() => onChange?.([])} onToggle={id => onChange(selectedIds.includes(id)
      ? selectedIds.filter(x => x !== id) : selectedIds.length < REFERENCE_SELECTION_LIMIT ? [...selectedIds, id] : selectedIds)} />;
  return initialTab ? createPortal(panel, document.body) : panel;
}
