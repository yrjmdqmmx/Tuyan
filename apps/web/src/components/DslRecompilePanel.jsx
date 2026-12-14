import { useRef, useState } from 'react';
import { Check, Copy, Download, FilePlus2, Play, X } from 'lucide-react';
import LayoutEvidence from '../workspace/LayoutEvidence.jsx';
import { parseSvg } from '../lib/svgDocument.js';
import { copySource, downloadSource, sourceLanguageLabel } from '../workspace/workspaceVector.js';
import './figureDialogs.css';
import './vectorP2Panels.css';

const EDITABLE = new Set(['elk-json', 'dot', 'smiles']);

function compileMessage(error) {
  const detail = error?.error || error;
  const message = String(typeof detail === 'string' ? detail : detail?.message || error?.message || '编译失败，请检查源码。');
  const line = Number(detail?.line || detail?.lineNumber || error?.line || error?.details?.line || message.match(/\bline\s+(\d+)/i)?.[1]);
  return Number.isInteger(line) && line > 0 ? `第 ${line} 行 · ${message}` : message;
}

/**
 * The source language is authoritative, even if the result's engine differs.
 * onCompile({engine, content}) accepts source syntax names, including 'dot'.
 * onSaveVersion receives the validated SVG and sourceCode for a new version.
 */
export default function DslRecompilePanel({ sourceCode = null, source = null, versionId = '', engine = '', content = '', ...props }) {
  const input = sourceCode ?? source;
  const language = String(input?.language ?? input?.engine ?? engine).toLowerCase();
  const initial = typeof input === 'string' ? input : input?.content ?? content;
  return <SourceEditor key={`${versionId}:${language}:${initial}`} language={language} filename={input?.filename}
    initial={typeof initial === 'string' ? initial : ''} {...props} />;
}

function SourceEditor({ language, filename, initial, onCompile = null, onSaveVersion = null, onClose = null, readOnly = false }) {
  const [draft, setDraft] = useState(initial);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState(false);
  const request = useRef(0);
  const editable = !readOnly && EDITABLE.has(language);
  const name = sourceLanguageLabel(language) || '原始';
  const sourceCode = { language, content: draft, ...(filename && { filename }) };
  const tooLarge = editable && (new TextEncoder().encode(draft).length > 48000 || draft.split('\n').length > 500);
  const canCompile = editable && onCompile && !busy && !!draft.trim() && !tooLarge;

  function edit(value) {
    if (!editable || busy === 'save') return;
    // Editing invalidates even an in-flight compilation of the same text
    // (including editing away from and back to the original draft).
    request.current++;
    setDraft(value);
    setPreview(null);
    setBusy('');
    setError('');
    setSaved(false);
    setCopied(false);
  }

  async function compile() {
    if (!canCompile) return;
    const token = ++request.current;
    setBusy('compile');
    setPreview(null);
    setSaved(false);
    setError('');
    try {
      if (language === 'elk-json') JSON.parse(draft);
      const result = await onCompile({ engine: language, content: draft });
      if (token !== request.current) return;
      if (result?.error || result?.ok === false) throw result;
      const { svg } = parseSvg(typeof result === 'string' ? result : result?.svg);
      const returned = result?.sourceCode;
      setPreview({ ...(typeof result === 'object' ? result : {}), svg,
        sourceCode: returned?.language === language && returned.content === draft ? returned : sourceCode });
    } catch (e) {
      if (token === request.current) setError(compileMessage(e));
    } finally {
      if (token === request.current) setBusy('');
    }
  }

  async function save() {
    if (!editable || !preview || !onSaveVersion || saved || busy) return;
    setBusy('save');
    setError('');
    try {
      if (await onSaveVersion(preview) !== false) setSaved(true);
    } catch (e) { setError(e?.message || '新版本保存失败。'); }
    finally { setBusy(''); }
  }
  async function copy() {
    try { await copySource(sourceCode); setCopied(true); }
    catch (e) { setError(e?.message || '请手动复制源码。'); }
  }
  function download() {
    try { downloadSource(sourceCode); }
    catch { setError('下载失败，请复制源码。'); }
  }

  return <section className="vp-panel vp-source" role="dialog" aria-label={`${name} 源码`} aria-busy={!!busy}
    onKeyDown={e => {
      if (e.key === 'Escape' && onClose) { e.stopPropagation(); onClose(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && editable) { e.preventDefault(); compile(); }
    }}>
    <header className="vp-head">
      <strong>{name} 源码</strong>
      <span>{editable ? '零模型费' : '只读'}</span>
      <div className="vp-icons">
        <button type="button" title={copied ? '已复制源码' : '复制源码'} aria-label={copied ? '已复制源码' : '复制源码'} onClick={copy} disabled={!draft}>
          {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}</button>
        <button type="button" title="下载源码" aria-label="下载源码" onClick={download} disabled={!draft}><Download size={16} aria-hidden="true" /></button>
        {onClose && <button type="button" title="关闭源码" aria-label="关闭源码" onClick={onClose}><X size={16} aria-hidden="true" /></button>}
      </div>
    </header>
    <div className="vp-stage">
      <textarea aria-label={`${name} 源码内容`} value={draft} spellCheck={false} wrap="off" readOnly={!editable || busy === 'save'}
        onChange={e => edit(e.target.value)} />
      {editable && preview && <img className="vp-image" alt="编译预览" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg)}`} />}
    </div>
    {preview && <LayoutEvidence evidence={preview.layoutEvidence} />}
    {preview?.warnings?.map((warning, index) => <p className="vp-note" key={index}>{warning}</p>)}
    {language === 'python' && <p className="vp-note">Python 源码仅供查看，不执行。修改数据请用列映射或重新生成。</p>}
    {(tooLarge || error) && <p className="tw-figure-error" role="alert">{tooLarge ? '源码不能超过 48,000 字节或 500 行。' : error}</p>}
    {editable && <>
      {preview && <p className="vp-note" role="status">{saved ? '已存为独立新版本，原手工画布稿已保留。' : '生成独立新版本，保留原手工画布稿，不会覆盖。'}</p>}
      <div className="tw-figure-actions">
        <button type="button" className={!preview ? 'tw-figure-primary' : ''} onClick={compile} disabled={!canCompile}>
          <Play size={15} aria-hidden="true" />{busy === 'compile' ? '正在编译…' : '编译预览'}</button>
        {preview && <button type="button" className="tw-figure-primary" disabled={!!busy || !onSaveVersion || saved} onClick={save}>
          <FilePlus2 size={15} aria-hidden="true" />{busy === 'save' ? '正在保存…' : saved ? '已保存' : '存为新版本'}</button>}
      </div>
    </>}
  </section>;
}
