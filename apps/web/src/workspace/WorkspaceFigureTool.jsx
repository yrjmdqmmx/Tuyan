import { Suspense } from 'react';
import PublicationExportDialog from '../components/PublicationExportDialog.jsx';
import ImageLayeringDialog from '../components/ImageLayeringDialog.jsx';
import { lazyWithRetry } from '../lib/chunkRecovery.js';

// Journal rules and the preflight client load only when a check is opened.
const FigurePreflightDialog = lazyWithRetry(() => import('../components/FigurePreflightDialog.jsx'));

/**
 * Result-level figure tools (submission preflight, publication export, PNG
 * layering), loaded together on first use. `defaults` carries the task's or
 * its paper project's journal rule and width; `exportPreset` preselects the
 * export format a preflight fix handed over.
 */
export default function WorkspaceFigureTool({ kind, version, run, base, userId, onClose, defaults, exportPreset, onExport, ...layering }) {
  const subject = `候选 ${version.candidateLabel} · v${version.number} · ${version.format.toUpperCase()}`;
  if (kind === 'preflight') return <Suspense fallback={null}><FigurePreflightDialog target={{ version, run }} subject={subject} defaults={defaults} base={base} userId={userId} onExport={onExport} onClose={onClose} /></Suspense>;
  if (kind === 'publication') return <PublicationExportDialog target={{ version, run }} subject={subject} base={base} userId={userId} initialFormat={exportPreset?.format} initialWidthMm={exportPreset?.widthMm ?? defaults?.widthMm} onClose={onClose} />;
  return <ImageLayeringDialog {...layering} version={version} run={run} base={base} userId={userId} onClose={onClose} />;
}
