import { ui } from '../lib/siteText.js';
import { useEffect, useState } from 'react';
import { Check, Code2, Copy, FileDown } from 'lucide-react';
import { copySource, downloadSource, resultSource, sourceSyncNotice, sourceLanguageLabel, vectorEngineLabel } from './workspaceVector.js';
import './vectorSource.css';

/** Engine badge plus copy / download for the source a vector result reports. */
export default function VectorSourceActions({ engine, syntax, source: raw, omitted, stem, onError = () => {} }) {
  const source = resultSource(raw), [copied, setCopied] = useState(false);
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(false), 1500); return () => clearTimeout(timer); }, [copied]);
  if (!engine && !source && !syntax) return null;
  const language = source && sourceLanguageLabel(source.language);
  const input = syntax && sourceLanguageLabel(syntax);
  async function copy() { try { await copySource(source); setCopied(true); } catch (error) { onError(error.message); } }
  return <span className="tw-vector-source">
    {engine && <span className="tw-engine-badge" title={ui("执行引擎")}><Code2 size={13} aria-hidden="true" />{vectorEngineLabel(engine)}</span>}
    {input && <span className="tw-engine-badge" title={ui("输入源码语法")}>{input} {ui('语法')}</span>}
    {source && <>
      {omitted && <span role="status">{sourceSyncNotice(omitted)}</span>}
      <button type="button" aria-label={`${ui('复制')} ${language} ${ui('源码')}`} title={`${ui('复制')} ${language} ${ui('源码')}`} onClick={copy}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}<span>{copied ? ui('已复制') : ui('复制源码')}</span></button>
      <button type="button" aria-label={`${ui('下载')} ${language} ${ui('源码')}`} title={`${ui('下载')} ${language} ${ui('源码')}`} onClick={() => downloadSource(source, stem)}><FileDown size={15} aria-hidden="true" /><span>{ui('下载源码')}</span></button>
    </>}
  </span>;
}
