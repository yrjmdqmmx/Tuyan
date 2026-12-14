import { JOURNAL_NAMES } from '@paperbanana/api/journal-constants';

export async function loadJournalNames() {
  return new Map(Object.entries(JOURNAL_NAMES));
}

export function journalName(id) {
  return Object.hasOwn(JOURNAL_NAMES, id) ? JOURNAL_NAMES[id] : id || '';
}

export function journalLabel(selection) {
  return selection ? [journalName(selection.journalId), selection.widthMm && `${selection.widthMm} mm`].filter(Boolean).join(' · ') : '';
}
