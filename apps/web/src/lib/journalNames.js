import { useEffect, useState } from 'react';
import { importWithRetry } from './chunkRecovery.js';

// The composer summary only names the selected journal. The catalog (every
// rule version) loads when a selection exists; until then the ID is shown.
/** @type {Map<string, string> | null} */
let names = null;
/** @type {Promise<Map<string, string>> | null} */
let pending = null;

export function loadJournalNames() {
  pending ||= importWithRetry(() => import('../../../../packages/api/src/journal-catalog-v11.js')).then(module => {
    names = new Map();
    for (const journal of module.JOURNALS) if (!names.has(journal.id)) names.set(journal.id, journal.name);
    return names;
  }).catch(error => { pending = null; throw error; });
  return pending;
}

/** @param {string | null | undefined} journalId */
export function useJournalName(journalId) {
  const [, setLoaded] = useState(false);
  useEffect(() => {
    if (!journalId || names) return undefined;
    let live = true;
    loadJournalNames().then(() => { if (live) setLoaded(true); }).catch(() => {});
    return () => { live = false; };
  }, [journalId]);
  return journalId ? names?.get(journalId) || journalId : '';
}
