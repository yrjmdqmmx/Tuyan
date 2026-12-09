import PublicationExportDialog from '../components/PublicationExportDialog.jsx';
import ImageLayeringDialog from '../components/ImageLayeringDialog.jsx';

/** Result-level figure tools (publication export, PNG layering), loaded together on first use. */
export default function WorkspaceFigureTool({ kind, version, run, base, userId, onClose, ...layering }) {
  if (kind === 'publication') return <PublicationExportDialog target={{ version, run }} subject={`候选 ${version.candidateLabel} · v${version.number} · ${version.format.toUpperCase()}`} base={base} userId={userId} onClose={onClose} />;
  return <ImageLayeringDialog {...layering} version={version} run={run} base={base} userId={userId} onClose={onClose} />;
}
