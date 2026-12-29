import { globalSite } from '../lib/siteEdition.js';
import DownloadChoices from './DownloadChoices.jsx';
import JournalExportPanel from './JournalExportPanel.jsx';
import { useAppLocale } from './BenchmarkLocale.jsx'
import { reviewStatusText } from '../lib/workflowSettings.js';
import { useState } from 'react';
import { FileDown } from 'lucide-react';
import { resolveImageUrl } from '../utils';
import { thumbnailSrc, thumbnailFallback } from '../lib/thumbnailSource.js';
import { CheckBadges } from './JournalCheckReport.jsx';
import './resultFigure.css';

export default function ResultFigure({ image, apiBase, labelPrefix = '候选图', outputFormat = '', onUseForRefine, journalProfile, jobId }) {
  const { t } = useAppLocale()
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadError,setDownloadError] = useState('');
  const url = resolveImageUrl(apiBase, image.url);
  const candidateNumber = Number(image.candidate_id ?? 0) + 1;
  const format = inferFormat(image.mime_type, outputFormat);
  const filenameKind = labelPrefix === '结果图' ? 'result' : labelPrefix === '参考图' ? 'reference' : 'candidate';
  const filename = `paperbanana-${filenameKind}-${candidateNumber}.${format}`;
  // Exhausting the configured rounds is a normal completion, not a result warning.
  // Keep the stored review and show interrupted/failed reviews as before.
  const completedRevision = image.review?.status === 'modified_unreviewed'
    && image.review.limit > 0 && image.review.roundsUsed >= image.review.limit;

  const domestic = !globalSite && filenameKind!=='reference';
  const label = t("下载{v0} {v1}", {v0:labelPrefix, v1:candidateNumber});
  async function downloadImage(watermarkMode) {
    if (!url || isDownloading) return;
    setIsDownloading(true);
    if (domestic) {
      try {
        setDownloadError('');
        const {confirmDownload,originalFile} = await import('./DownloadConfirmation.jsx');
        if (watermarkMode!=='explicit' && !await confirmDownload()) return;
        const file = await originalFile(apiBase,{jobId,candidateId:image.candidate_id??0},undefined,undefined,watermarkMode);
        triggerDownload('data:'+file.mimeType+';base64,'+file.base64, filename, false);
      } catch(error) { setDownloadError(error.message); }
      finally { setIsDownloading(false); }
      return;
    }
    try {
      const blob = await fetchImageBlob(url);
      triggerDownload(URL.createObjectURL(blob), filename, true);
    } catch {
      triggerDownload(url, filename, false);
    } finally {
      setIsDownloading(false);
    }
  }

  return (
    <figure>
      <img style={image.review?.displayBackground === '#ffffff' ? { background: '#ffffff' } : undefined} src={thumbnailSrc(image, value => resolveImageUrl(apiBase, value))} alt={`${labelPrefix} ${candidateNumber}`} loading="lazy" decoding="async" onError={thumbnailFallback(image, value => resolveImageUrl(apiBase, value))} />
      <figcaption className="result-caption">
        <span>{labelPrefix} {candidateNumber} · {format.toUpperCase()}</span>
        {domestic && <span className="tw-version-journal">AI 生成</span>}
        {url ? (
          <span className="result-actions">
            {onUseForRefine ? (
              <button type="button" onClick={() => onUseForRefine(url, {...image,outputFormat:format})} aria-label={format==='svg'?`修改 SVG ${candidateNumber}`:t(`${labelPrefix === '精修结果' ? '继续精修结果' : `精修${labelPrefix}`} ${candidateNumber}`)} >
                {format==='svg'?'修改 SVG':t(labelPrefix === '精修结果' ? '继续精修' : '精修')}
              </button>
            ) : null}
            {downloadError&&<span role="alert">{downloadError}</span>}
            {journalProfile?<JournalExportPanel jobId={jobId} snapshot={journalProfile} candidateId={image.candidate_id??0} apiBase={apiBase} svg={format==='svg'}/>
              :domestic?<DownloadChoices onDownload={downloadImage} busy={isDownloading} label={label}/>
              :<button type="button" onClick={downloadImage} disabled={isDownloading} aria-label={label}>
              <FileDown size={15} />
              {t(isDownloading ? '准备中' : '下载')}
            </button>}
          </span>
        ) : null}
      </figcaption>
      {journalProfile && <CheckBadges checks={image.journalCheck?.checks} error={image.journalCheck?.error}/>}
      {image.review && !completedRevision ? <p className={`result-review ${image.review.status}`} role="status">{reviewStatusText(image.review, t)}{image.review.note ? <><br />{image.review.note}</> : null}</p> : null}
    </figure>
  );
}

function inferFormat(mimeType = '', outputFormat = '') {
  if (mimeType.includes('svg')) return 'svg';
  if (mimeType.includes('png')) return 'png';
  if (mimeType.includes('jpeg') || mimeType.includes('jpg')) return 'jpg';
  if (mimeType.includes('webp')) return 'webp';
  return outputFormat === 'svg' ? 'svg' : 'png';
}

async function fetchImageBlob(url) {
  if (url.startsWith('data:')) {
    const response = await fetch(url);
    return await response.blob();
  }
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return await response.blob();
}

function triggerDownload(url, filename, revokeAfterClick) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noreferrer';
  document.body.appendChild(link);
  link.click();
  link.remove();
  if (revokeAfterClick) {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
