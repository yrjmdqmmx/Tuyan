import { useEffect, useState } from 'react';
import { importWithRetry } from './chunkRecovery.js';

// The composer only needs the current names, never the archived rule sets.
/** @type {Map<string, string> | null} */
let names = null;
/** @type {Promise<Map<string, string>> | null} */
let pending = null;

export function loadJournalNames() {
  pending ||= importWithRetry(() => import('../../../../packages/api/src/journal-constants.js')).then(module => {
    names = new Map(Object.entries(module.JOURNAL_NAMES));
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
