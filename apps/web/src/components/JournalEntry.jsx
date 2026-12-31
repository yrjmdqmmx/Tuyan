import { ui } from '../lib/siteText.js';
import { Suspense, useRef, useState } from 'react';
import { BookOpen, ChevronRight, TriangleAlert } from 'lucide-react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { journalStageLabels } from '@paperbanana/api/journal-constants';
import { journalLabel, journalName } from '../lib/journalNames.js';

const Specimen = lazyWithRetry(() => import('./JournalStyleGallery.jsx').then(m => ({ default:m.JournalSpecimen })));
export const JournalRulePicker = lazyWithRetry(() => import('./JournalRulePicker.jsx'));

export function JournalTrigger({ value, inherited, issue, compact, triggerRef, onOpen, disabled }) {
  const origin = value && inherited !== undefined ? inherited ? ui('继承自项目') : ui('本任务自定义') : '';
  const label = journalLabel(value);
  const title = [label || ui('选择期刊'), origin, issue].filter(Boolean).join(' · ');
  if (compact) return <button type="button" className="tw-journal-chip" data-warning={!!issue || undefined}
    disabled={disabled} ref={triggerRef} title={title} aria-haspopup="dialog" onClick={onOpen}
    aria-label={value ? `${ui('期刊 ·')} ${title}` : ui('期刊')}>
    {issue ? <TriangleAlert size={15} aria-hidden="true"/> : <BookOpen size={15} aria-hidden="true"/>}
    <span>{value ? journalName(value.journalId) : ui('期刊')}</span>
    {value?.widthMm && <span className="tw-journal-size">· {value.widthMm} mm</span>}
  </button>;
  return <div className="journal-setting">
    <button type="button" className="journal-entry" aria-label={value ? [label, ui(journalStageLabels(value.journalId).stages[value.stage]), origin].filter(Boolean).join(' · ') : undefined} ref={triggerRef} title={title} aria-haspopup="dialog" disabled={disabled} onClick={onOpen}>
      <BookOpen size={17} aria-hidden="true"/><span>{ui('期刊')}</span>
      <strong>{value ? journalName(value.journalId) : ui('不指定期刊')}</strong>
      {value && <small>{[origin, value.widthMm && `${value.widthMm} mm`].filter(Boolean).join(' · ')}</small>}
      <ChevronRight size={16} aria-hidden="true"/>
    </button>
  </div>;
}

// A single, lightweight entry on the composer, settings and project editor.
// Only an explicit open loads covers, the reader and the archived rules.
export default function JournalEntry(props) {
  const [open, setOpen] = useState(false), trigger = useRef(null);
  return <>
    <JournalTrigger {...props} triggerRef={trigger} onOpen={() => setOpen(true)}/>
    {open && <Suspense fallback={<span role="status">{ui('正在打开期刊书架…')}</span>}>
      <JournalRulePicker {...props} renderSpecimen={journalId => <Suspense fallback={null}><Specimen journalId={journalId}/></Suspense>} returnFocusRef={trigger} onClose={() => setOpen(false)}/>
    </Suspense>}
  </>;
}
