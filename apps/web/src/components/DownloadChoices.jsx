import { globalBuild } from '../lib/siteEdition.js';
import { Download, LoaderCircle } from 'lucide-react';
import './downloadChoices.css';

export default function DownloadChoices({ onDownload, busy, disabled, label, groupLabel = '下载方式' }) {
  if (globalBuild) return null;
  return <span className="tw-download-choices" role="group" aria-label={groupLabel}>
    <button type="button" disabled={busy || disabled} onClick={() => onDownload('explicit')}
      aria-label={label} aria-description={label ? '带 AI 标识下载' : undefined}>
      {busy ? <LoaderCircle size={15} className="tw-spin" aria-hidden="true"/> : <Download size={15} aria-hidden="true"/>}
      带 AI 标识下载
    </button>
    <button type="button" disabled={busy || disabled} onClick={() => onDownload('none')}>无显式水印原图</button>
  </span>;
}
