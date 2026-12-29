import { globalSite } from '../lib/siteEdition.js';
import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { journalStageLabels, JOURNAL_PURPOSES } from '@paperbanana/api/journal-constants';
import { journalFigureExportRequest } from '../../../../packages/api/src/jobs.js';
import AccessibleDialog from './AccessibleDialog.jsx';
import InfoTip from './InfoTip.jsx';
import DownloadChoices from './DownloadChoices.jsx';
import JournalCheckReport from './JournalCheckReport.jsx';

export function downloadJournalFile(file) {
  const bytes = Uint8Array.from(atob(file.base64), c => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
  const a = document.createElement('a');
  a.href = url; a.download = file.filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function JournalExportPanel({ jobId, snapshot, candidateId, apiBase, svg = false, originalOnly = false, backdropClassName, inspectRequest = journalFigureExportRequest }) {
  const [open, setOpen] = useState(false), [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const title = useId(), generation = useRef(0);
  const report = result?.report, facts = report?.facts;
  function close() {
    generation.current++; setOpen(false); setBusy(false); setResult(null);
  }
  useEffect(() => {
    close();
    return () => { generation.current++; };
  }, [jobId, candidateId, apiBase]);
  async function inspect(format = 'original') {
    const id = ++generation.current;
    setOpen(true); setBusy(true); setError(''); setResult(null);
    try {
      const response = await inspectRequest(apiBase, { jobId, candidateId, format, flattenWhite: format === 'tiff', download: globalSite });
      if (!response?.report?.facts || globalSite && !response?.file) throw Error('未取得完整的文件与检查报告。');
      if (id === generation.current) setResult({...response,format});
    } catch (e) {
      if (id === generation.current) setError(e.message || '文件检查失败，请重试。');
    } finally {
      if (id === generation.current) setBusy(false);
    }
  }
  async function download(watermarkMode) {
    if (globalSite) return downloadJournalFile(result.file);
    const id = ++generation.current;
    setBusy(true); setError('');
    try {
      const clean = watermarkMode==='none';
      if (clean && !await (await import('./DownloadConfirmation.jsx')).confirmDownload()) return;
      if (generation.current!==id) return;
      const {format} = result;
      const response = await inspectRequest(apiBase,{jobId,candidateId,format,flattenWhite:format==='tiff',download:true,watermarkMode,...(clean && {confirmedNoWatermark:true})});
      if (generation.current===id) downloadJournalFile(response.file);
    } catch(e) { if (generation.current===id) setError(e.message); }
    finally { if (generation.current===id) setBusy(false); }
  }
  return <>
    <button type="button" onClick={() => inspect()} aria-label={`检查并导出候选图 ${Number(candidateId) + 1}`}>检查并导出</button>
    {createPortal(<AccessibleDialog backdropClassName={backdropClassName} open={open} onClose={close} labelledBy={title} className="journal-export-dialog">
      <header className="journal-header"><h2 id={title}>期刊图件检查与导出</h2>
        <button type="button" aria-label="关闭期刊图件检查与导出" className="journal-close" onClick={close}><X size={18}/></button>
      </header>
      <div className="journal-export-body">
        <p><strong>{snapshot.name}</strong> · {journalStageLabels(snapshot.id).stages[snapshot.selection.stage]} · {JOURNAL_PURPOSES[snapshot.selection.purpose]} · {snapshot.version}
          <InfoTip label="检查依据">沿用任务保存的文件与规则。科学真实性、字体和 AI 披露仍需人工核对。{!svg && !originalOnly && '白底 TIFF 保留原像素。'}</InfoTip>
        </p>
        <div className="journal-export-actions">
          <button type="button" disabled={busy} onClick={() => inspect()}>检查原始文件</button>
          {!svg && !originalOnly && <button type="button" disabled={busy} onClick={() => inspect('tiff')}>转换并检查白底 TIFF</button>}
        </div>
        {busy && <p role="status">正在检查文件…</p>}
        {error && <p role="alert">{error}</p>}
        {report && <>
          <p>{facts.format.toUpperCase()} · {facts.width} × {facts.height} {facts.format === 'svg' ? '坐标单位' : 'px'} · {(facts.size / 1024).toFixed(1)} KiB · 版面宽度 {facts.widthMm} mm{facts.effectiveDpi ? ` · ${facts.effectiveDpi.toFixed(1)} ppi` : ''}</p>
          {report.conversions?.map(text => <p key={text}>{text}</p>)}
          <JournalCheckReport report={report}/>
          <div className="journal-export-actions">
            {globalSite ? <button type="button" className="journal-download" disabled={busy} onClick={download}>下载已检查文件{report.checks?.some(c => c.status === 'unmet') && '（仍有未满足项）'}</button>
              : <><DownloadChoices label="下载已检查文件" onDownload={download} busy={busy}/>
                {report.checks?.some(c => c.status === 'unmet') && <span>仍有未满足项</span>}</>}
          </div>
        </>}
      </div>
    </AccessibleDialog>, document.body)}
  </>;
}

export function JournalTaskSummary({ job }) {
  const snapshot = job?.journalProfile;
  if (!snapshot) return null;
  return <p className="journal-task-summary"><strong>{snapshot.name}</strong> · {journalStageLabels(snapshot.id).stages[snapshot.selection.stage]} · {JOURNAL_PURPOSES[snapshot.selection.purpose]} · {snapshot.version}</p>;
}
