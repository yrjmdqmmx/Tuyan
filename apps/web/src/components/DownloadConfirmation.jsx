import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { exportFigureRequest } from '@paperbanana/api/figure-export';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import './downloadConfirmation.css';

export function DownloadConfirmation({ onDecision }) {
  const [accepted,setAccepted] = useState(false);
  return <WorkspaceDialog title="无显式水印原图下载确认" className="tw-download-confirm" onClose={() => onDecision(false)}>
    <p>您正在下载不含画面显式水印的 AI 生成科研图示，文件已依法保留隐式 AIGC 元数据标识。依据《人工智能生成合成内容标识办法》，对外发表或传播时须自行依法履行 AI 生成内容披露与标识义务，且平台将依法留存本次下载日志不少于 6 个月。</p>
    <label><input type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)}/>
      我已知悉并承诺遵守上述 AI 内容标识义务与法定下载日志留存规定</label>
    <div className="tw-download-actions">
      <button type="button" className="tw-secondary" onClick={() => onDecision(false)}>取消</button>
      <button type="button" className="tw-primary" disabled={!accepted} onClick={() => accepted && onDecision(true)}>确认下载原图</button>
    </div>
  </WorkspaceDialog>;
}

export function confirmDownload(signal) {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    const element = document.body.appendChild(document.createElement('div'));
    const root = createRoot(element);
    const abort = () => decide(false);
    function decide(accepted) {
      signal?.removeEventListener('abort',abort);
      root.unmount();
      element.remove();
      resolve(accepted);
    }
    signal?.addEventListener('abort',abort,{once:true});
    root.render(<DownloadConfirmation onDecision={decide}/>);
  });
}

// Called only after confirmation, including once for each entry in a ZIP.
export async function originalFile(base, source, accountId, signal) {
  const {file} = await exportFigureRequest(base, {...source, format:'original', confirmedNoWatermark:true}, {accountId,signal});
  return file;
}

export async function versionDownload(version, task, base, userId) {
  if (!userId) throw Error('请先登录后再下载原图。');
  const jobId = task.runs?.find(r => r.id === version.runId)?.execution?.jobId;
  let source;
  if (version.resultId) source = {resultId:version.resultId};
  else if (jobId && Number.isSafeInteger(version.jobCandidateId)) source = {jobId,candidateId:version.jobCandidateId};
  else {
    const {workspaceVersionDataUrl} = await import('../workspace/workspaceResultAsset.js');
    const url = await workspaceVersionDataUrl(version,base,userId);
    source = {pngBase64:url.split(',')[1]};
  }
  const file = await originalFile(base,source,userId);
  return 'data:'+file.mimeType+';base64,'+file.base64;
}
