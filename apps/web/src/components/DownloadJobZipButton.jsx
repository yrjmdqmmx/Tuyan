import { globalSite } from '../lib/siteEdition.js';
import { useState } from 'react';
import { Archive } from 'lucide-react';
import { journalFigureExportRequest } from '../../../../packages/api/src/jobs.js';
import { collectJobImages, prepareJobArchive } from '../lib/jobArchive';
import { importWithRetry } from '../lib/chunkRecovery.js';
import { resolveImageUrl } from '../utils';
import './jobRecords.css';

export async function prepareJournalArchive(job, apiBase, onProgress, request = journalFigureExportRequest) {
  const { default: Zip } = await importWithRetry(() => import('jszip'));
  const zip = new Zip(), results = job.result_images || [];
  let hasIssues = false;
  for (const [index, image] of results.entries()) {
    const candidateId = image.candidate_id ?? index;
    let result;
    try {
      result = await request(apiBase, { jobId: job.id, candidateId, format: 'original', download: true, ...(!globalSite && {confirmedNoWatermark:true}) });
      if (!result?.file?.base64 || !result.report) throw Error('Incomplete inspection');
    } catch {
      // Never mix unchecked files or a partial result into a checked archive.
      throw Error(`候选图 ${Number(candidateId) + 1} 检查或下载失败，未生成压缩包。请重试。`);
    }
    const { file, report } = result;
    hasIssues ||= report.checks?.some(c => c.status === 'unmet' || c.status === 'pending') || report.policy?.some(c => c.blocking);
    const name = zip.file(file.filename) ? `${index + 1}-${file.filename}` : file.filename;
    zip.file(name, file.base64, { base64: true });
    zip.file(name + '.check.json', JSON.stringify(report, null, 2));
    onProgress(index + 1, results.length);
  }
  zip.file('journal-rules.json', JSON.stringify(job.journalProfile, null, 2));
  zip.file('README.txt', '仅包含最终结果和逐文件检查报告。请核对未满足项、待确认项、人工核对项及 AI 使用政策。');
  return { blob: await zip.generateAsync({ type: 'blob' }), hasIssues };
}

export default function DownloadJobZipButton({ job, apiBase }) {
  const [isPreparing, setIsPreparing] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const count = job.journalProfile ? job.result_images?.length : collectJobImages(job).length;
  const progress = (done, total) => setStatusMessage(done === total ? '正在生成压缩包…' : `${done} / ${total} 张`);
  async function downloadZip() {
    if (!count || isPreparing) return;
    setIsPreparing(true); progress(0, count);
    try {
      const audit = !globalSite ? await import('./DownloadConfirmation.jsx') : null;
      if (audit && !await audit.confirmDownload()) { setStatusMessage(''); return; }
      if (job.journalProfile) {
        const result = await prepareJournalArchive(job, apiBase, progress);
        triggerDownload(URL.createObjectURL(result.blob), `tuyan-${job.id}-journal-checked.zip`);
        setStatusMessage(`已打包 ${count} 张与检查报告${result.hasIssues ? '，请核对报告中的问题。' : '。'}`);
        return;
      }
      const fetchResult = async (url,filename) => {
        const stage = filename.startsWith('stages/');
        const rows = stage ? job.stages : job.result_images;
        const index = rows.findIndex(row => resolveImageUrl(apiBase,stage ? row.image?.url : row.url)===url);
        if (index < 0) throw Error('原图不存在');
        const candidateId = rows[index].candidate_id ?? (stage ? 0 : index);
        const file = await audit.originalFile(apiBase,{jobId:job.id,candidateId,...(stage && {stageIndex:index})});
        return new Blob([Uint8Array.from(atob(file.base64),c=>c.charCodeAt(0))],{type:file.mimeType});
      };
      const result = await prepareJobArchive(job, { ...(audit && {fetchResult}), resolveUrl: url => resolveImageUrl(apiBase, url), onProgress: progress });
      triggerDownload(URL.createObjectURL(result.blob), `paperbanana-${job.id || 'job'}.zip`);
      const { failures, includedCount } = result;
      setStatusMessage(failures.length ?
        `已打包 ${includedCount} 张，${failures[0].filename}${failures.length > 1 ? ` 等 ${failures.length} 张` : ''}下载失败。` :
        `已打包 ${includedCount} 张图片。`);
    } catch (error) {
      setStatusMessage(`打包失败，${error instanceof Error ? error.message : '请重试。'}`);
    } finally { setIsPreparing(false); }
  }
  if (!count) return null;
  return <div className="zip-download-control">
    <button type="button" className="zip-download-button" onClick={downloadZip} disabled={isPreparing}>
      <Archive size={16}/>{isPreparing ? '打包中' : job.journalProfile ? '检查并打包结果' : '下载全部'}
    </button>
    {statusMessage && <small className="zip-download-status" role="status">{statusMessage}</small>}
  </div>;
}

function triggerDownload(url, filename) {
  const link = document.createElement('a');
  link.href = url; link.download = filename;
  document.body.appendChild(link); link.click(); link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
