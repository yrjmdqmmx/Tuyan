import { globalSite } from '../lib/siteEdition.js';
import { sci, reportText } from '../i18n/scientificTools.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Copy, FileDown, LoaderCircle, RotateCcw } from 'lucide-react';
import { buildBilingualCaptionDraft, checkFigureCaptionConsistency } from '../../../../packages/api/src/caption-consistency.mjs';
import { extractEvidenceFromSvg, localVersionSvg } from '../lib/captionExtract.js';
import { journalName } from '../lib/journalNames.js';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import InfoTip from './InfoTip.jsx';
import './captionConsistency.css';

const verdicts = {pass:sci("通过"),warn:sci("需核对"),fail:sci("存在不一致")};
const locations = {captionZh:sci("中文"),captionEn:sci("英文"),caption:sci("图注"),manuscriptText:sci("正文")};
const severities = {error:sci("错误"),warning:sci("提醒"),info:sci("提示")};

function Editor({drafts, draftKey, readState, retry, svg, title, subtitle, items, journalId, widthMm, methodContent, existingCaption, figureNumber, entityBindings}) {
  const figureEvidence = useMemo(()=>{
    if (!svg) return {};
    try { return extractEvidenceFromSvg(svg); }
    catch { return null; }
  },[svg]);
  const draft = useMemo(()=>buildBilingualCaptionDraft({
    title,subtitle,figureNumber,journalId,methodContent,existingCaption,figureEvidence:figureEvidence || {},
    entityBindings:entityBindings || items?.map(item=>item.label).filter(Boolean),
  }),[title,subtitle,figureNumber,journalId,methodContent,existingCaption,figureEvidence,items,entityBindings]);
  // Session memory belongs to the workspace, never to a synced version or PPTX.
  const saved = drafts?.get(draftKey);
  const [zh,setZh] = useState(saved?.zh ?? (globalSite ? '' : draft.zh)), [en,setEn] = useState(saved?.en ?? draft.en);
  const [undo,setUndo] = useState(saved?.undo);
  function update(nextZh, nextEn, previous) {
    setZh(nextZh); setEn(nextEn); setUndo(previous);
    drafts?.set(draftKey, { zh: nextZh, en: nextEn, undo: previous });
  }
  const [manuscriptText,setManuscript] = useState('');
  const [busy,setBusy] = useState(false), [message,setMessage] = useState(''), [error,setError] = useState('');
  const active = useRef(true);
  useEffect(()=>{ active.current=true; return ()=>{active.current=false;}; },[]);
  const report = useMemo(()=>checkFigureCaptionConsistency({
    figureEvidence:figureEvidence || {},captionZh:zh,captionEn:en,journalId,methodContent,manuscriptText,
  }),[figureEvidence,zh,en,journalId,methodContent,manuscriptText]);
  const bilingual = (globalSite ? [en,zh] : [zh,en]).filter(Boolean).join('\n\n');
  const {prefix,separator,recommended,max} = draft.journalConvention;
  const fields = [
    [zh,'zh',sci("中文图注"),sci("中文"),report.metrics.zhCharCount+sci(" 字")],
    [en,'en','English Caption',sci("英文"),report.metrics.enWordCount+sci(" 词")],
  ];
  if (globalSite) fields.reverse();
  function regenerate() {
    const nextZh = globalSite ? '' : draft.zh;
    if (nextZh !== zh || draft.en !== en) update(nextZh, draft.en, {zh,en});
    setError(''); setMessage(sci("已重新生成草稿"));
  }
  async function copy(text,label) {
    setMessage(''); setError('');
    try { await navigator.clipboard.writeText(text); setMessage(sci("已复制")+label); }
    catch { setError(sci("无法访问剪贴板，请选中文字后复制。")); }
  }
  async function exportNotes() {
    setBusy(true); setError(''); setMessage('');
    try {
      const {exportSvgToPptx,downloadPptxResult,fidelitySummary}=await import('../lib/svgToPptx.js');
      const result=await exportSvgToPptx(svg,{widthMm,speakerNotes:bilingual,filename:'Tuyan-caption.pptx'});
      if (!active.current) return;
      downloadPptxResult(result);
      setMessage(fidelitySummary(result.stats));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  const status=!figureEvidence?.text && report.status==='pass'?'warn':report.status;
  return <div className="cc-layout">
    <section aria-label={sci("双语图注")} className="cc-drafts">
      <div className="cc-row">
        <strong>{sci("双语草稿")}</strong>
        {journalId && <span className="cc-pill">{journalName(journalId)} · {prefix} {figureNumber || 1}{separator}</span>}
        <InfoTip label={sci("图注核对说明")}>{sci("只在本机比对图中文字、图注和正文片段。请核实统计值和待补充内容。导出时仅将两版图注写入幻灯片备注。")}{max && sci("英文建议不超过 ")+recommended+sci(" 词，上限 ")+max+sci(" 词。")}</InfoTip>
      </div>
      {fields.map(([text,field,label,lang,count])=>
        <div key={lang} className="cc-field">
          <div className="cc-row"><label htmlFor={'cc-'+lang}>{label}</label><span>{count}</span>
            <button type="button" disabled={!text.trim()} onClick={()=>copy(text,lang)}><Copy size={14}/>{sci("复制")}{lang}</button>
          </div>
          <textarea id={'cc-'+lang} lang={lang===sci("中文")?'zh-CN':'en'} rows={5} value={text} onChange={e=>{update(field==='zh' ? e.target.value : zh, field==='en' ? e.target.value : en, undo);setMessage('');}}/>
        </div>)}
      <div className="cc-actions">
        <button type="button" onClick={regenerate}><RotateCcw size={14}/>{sci("重新生成草稿")}</button>
        {undo && <button type="button" onClick={()=>{update(undo.zh,undo.en);setMessage('');}}>{sci("撤销重新生成")}</button>}
        <button type="button" onClick={()=>copy(bilingual,sci("双语"))} disabled={!bilingual.trim()}><Copy size={14}/>{sci("复制双语")}</button>
        {svg && figureEvidence && <button type="button" className="tw-primary" disabled={busy || !bilingual.trim()} onClick={exportNotes}>
          {busy?<LoaderCircle size={15} className="tw-spin"/>:<FileDown size={15}/>}{sci("导出含图注 PPTX")}</button>}
      </div>
      {message && <span role="status">{message}</span>}
      {error && <span role="alert">{reportText(error,'Could not complete this action. Check your settings and try again.')}</span>}
    </section>
    <section aria-label={sci("一致性核对")} className="cc-review">
      <div className="cc-row"><strong>{sci("一致性核对")}</strong><span role="status" className="cc-pill" data-level={status}>{verdicts[status]}</span></div>
      {(!figureEvidence || readState==='failed') ? <p role="alert">{sci("读取失败（可重试）")} <button type="button" onClick={retry}>{sci("重试")}</button></p>
        : readState==='unread' ? <p role="status">{sci("未读取")}</p>
        : !figureEvidence.text && <p>{sci("无可核矢量文字，仅核对图注与正文。")}</p>}
      <details>
        <summary>{sci("粘贴正文引用段落（可选）")}</summary>
        <textarea aria-label={sci("正文引用段落")} rows={3} value={manuscriptText} onChange={e=>setManuscript(e.target.value)}/>
      </details>
      {!!report.findings.length && <ul aria-label={sci("核对结果")}>
        {[...report.findings].sort((a,b)=>Number(b.severity==='error')-Number(a.severity==='error')).map(f=>
          <li key={f.id}>
            <div><span className="cc-pill" data-level={f.severity}>{severities[f.severity]}</span>{locations[f.location]} · {globalSite ? f.messageEn : f.messageZh}</div>
            <div className="cc-diff">{f.expected!=='—' && <span>{sci("预期 ")}{f.expected}</span>}{f.actual!=='—' && <span>{f.expected!=='—' && sci("实际 ")}{f.actual}</span>}</div>
          </li>)}
      </ul>}
    </section>
  </div>;
}

export default function CaptionConsistencyDialog({svg,version,onClose,...props}) {
  const [attempt,setAttempt] = useState(0);
  const localDrafts = useRef(new Map());
  const [result,setResult] = useState(null);
  const { id, url, assetRef, svg: inline, format } = version || {};
  const read = svg == null && format==='svg';
  const request = useMemo(() => ({ id, url, assetRef, svg:inline, format }), [id,url,assetRef,inline,format,attempt]);
  useEffect(()=>{
    if (!read) return;
    let cancelled=false;
    localVersionSvg(request).then(value=>{
      if (!cancelled) setResult({request,svg:value, readState:value ? 'ready' : 'unread'});
    },()=>{if (!cancelled) setResult({request,svg:'', readState:'failed'});});
    return ()=>{cancelled=true;};
  },[read,request]);
  const source = read ? (result?.request === request ? result : null) : {svg,readState:svg || format==='png' ? 'ready' : 'unread'};
  return <WorkspaceDialog title={sci("图注与核对")} wide className="cc-dialog" onClose={onClose}>
    {source===null ? <span role="status">{sci("正在读取图件…")}</span> : <Editor key={props.draftKey || id} drafts={localDrafts.current} draftKey={id} {...props} {...source} retry={()=>setAttempt(n=>n+1)}/>}
  </WorkspaceDialog>;
}
