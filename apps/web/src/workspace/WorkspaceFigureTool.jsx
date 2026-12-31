import { ui } from '../lib/siteText.js';
import { Suspense } from 'react';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

// Journal rules and the preflight client load only when a check is opened.
const PublicationExportDialog = lazyWithRetry(() => import('../components/PublicationExportDialog.jsx'));
const ImageLayeringDialog = lazyWithRetry(() => import('../components/ImageLayeringDialog.jsx'));
const FigurePreflightDialog = lazyWithRetry(() => import('../components/FigurePreflightDialog.jsx'));
const CaptionConsistencyDialog = lazyWithRetry(() => import('../components/CaptionConsistencyDialog.jsx'));

/**
 * Result-level figure tools (submission preflight, publication export, PNG
 * layering), each loaded on first use. `defaults` carries the task's or
 * its paper project's journal rule and width; `exportPreset` preselects the
 * export format a preflight fix handed over.
 */
export default function WorkspaceFigureTool({ kind, version, run, base, userId, onClose, defaults, exportPreset, onExport, onVision, onBack, onEditLayers, captionSession, onApplySvg, ...layering }) {
  const subject = `${ui('候选')} ${version.candidateLabel} · v${version.number} · ${version.format.toUpperCase()}`;
  if (kind === 'caption') return <Suspense fallback={null}><CaptionConsistencyDialog {...captionSession} version={version}
    title={layering.taskTitle} methodContent={run?.input?.text} existingCaption={run?.input?.caption}
    widthMm={defaults?.widthMm} journalId={defaults?.journalSelection?.journalId} onClose={onClose}/></Suspense>;
  if (kind === 'preflight') return <Suspense fallback={null}><FigurePreflightDialog target={{ version, run }} subject={subject} preset={exportPreset} defaults={defaults} onVision={onVision} onApplySvg={onApplySvg} base={base} userId={userId} onExport={onExport} onClose={onClose} /></Suspense>;
  if (kind === 'publication') return <Suspense fallback={null}><PublicationExportDialog onEditLayers={onEditLayers} target={{ version, run }} subject={subject} base={base} userId={userId} defaults={defaults}
    initialFormat={exportPreset?.format} initialWidthMm={exportPreset?.widthMm} initialDpi={exportPreset?.dpi}
    journalSelection={exportPreset?.journalSelection} checkMode={exportPreset?.checkMode}
    preserveNativePixels={exportPreset?.preserveNativePixels} onBack={onBack} onClose={onClose} /></Suspense>;
  return <Suspense fallback={null}><ImageLayeringDialog {...layering} version={version} run={run} base={base} userId={userId} onClose={onClose} /></Suspense>;
}
