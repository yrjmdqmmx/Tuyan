import { useAppLocale } from './BenchmarkLocale.jsx'
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, Check, Copy, ExternalLink, X } from 'lucide-react';
import AccessibleDialog from './AccessibleDialog';
import { AGENT_CONNECTION_PROMPT, AGENT_INSTALLATION_URL, AGENT_SKILL_URL, AGENT_MCP_URL, AGENT_SETUP_COMMANDS } from '../lib/agentAccess';
import './toolDialogs.css';

export default function AgentConnectionDialog({ open, onClose }) {
  const { t, locale } = useAppLocale()
  const en = locale === 'en';
  const [client, setClient] = useState('');
  const command = AGENT_SETUP_COMMANDS[client];
  const value = command || (en
    ? `Read ${AGENT_INSTALLATION_URL} and set up the Tuyan Skill and MCP where supported. Verify with read-only checks and explain how to use them.`
    : AGENT_CONNECTION_PROMPT);
  const [copyState, setCopyState] = useState('idle');
  const promptRef = useRef(null);
  const copyVersion = useRef(0);

  useEffect(() => {
    copyVersion.current += 1;
    setClient('');
    setCopyState('idle');
    return () => { copyVersion.current += 1; };
  }, [open]);

  const selectPrompt = () => {
    promptRef.current?.focus({ preventScroll: true });
    promptRef.current?.select();
  };

  const copyPrompt = async () => {
    const version = ++copyVersion.current;
    setCopyState('copying');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(value);
      if (version === copyVersion.current) setCopyState('copied');
    } catch {
      if (version !== copyVersion.current) return;
      setCopyState('failed');
      selectPrompt();
    }
  };

  const close = () => {
    copyVersion.current += 1;
    onClose();
  };

  const copyLabel = command ? (en ? 'Copy command' : '复制命令') : t('复制接入口令');
  const copiedLabel = command ? (en ? 'Command copied' : '命令已复制') : t('口令已复制');
  const selectLabel = command ? (en ? 'Select command' : '选择全部命令') : t('选择全部口令');

  // Keep the workspace's generic form rules off the dialog and its primary action.
  return createPortal(
    <AccessibleDialog open={open} onClose={close} labelledBy="agent-connection-title" describedBy="agent-connection-description" className="agent-connection-dialog" backdropClassName="agent-connection-backdrop">
      <button type="button" className="agent-connection-close" aria-label={t("关闭智能体接入")} data-autofocus onClick={close}><X size={18} /></button>
      <div className="agent-connection-heading">
        <span className="agent-connection-icon" aria-hidden="true"><Bot size={25} /></span>
        <h2 id="agent-connection-title">{t("连接你的智能体")}</h2>
      </div>
      <div role="group" aria-label={en ? 'Setup method' : '接入方式'} style={{display:'flex',flexWrap:'wrap',gap:'0 14px',marginTop:14}}>
        {['', ...Object.keys(AGENT_SETUP_COMMANDS)].map(name => (
          <button key={name} type="button" aria-pressed={client === name} aria-controls="agent-connection-prompt"
            style={{background:'none',border:0,borderRadius:0,padding:'8px 0',fontSize:13,cursor:'pointer',color:client === name?'var(--sage)':'var(--ink-soft)',
              fontWeight:client === name?700:400,textDecoration:client === name?'underline':'none',textUnderlineOffset:6}}
            onClick={() => { copyVersion.current += 1; setCopyState('idle'); setClient(name); }}>
            {name || (en ? 'Ask agent' : '交给 Agent')}
          </button>
        ))}
      </div>
      <label id="agent-connection-description" className="agent-prompt-label" htmlFor="agent-connection-prompt">
        {command ? (command.includes(' && ') ? 'Skill + MCP' : 'Skill') + (en ? ' · Terminal command' : ' · 终端命令') : t('接入口令')}
      </label>
      <textarea ref={promptRef} id="agent-connection-prompt" className="agent-connection-prompt" readOnly value={value} spellCheck={false}
        rows={command ? 5 : 8} style={{minHeight:0,fieldSizing:'content',resize:'none',fontFamily:command?'ui-monospace, monospace':undefined}} />
      <button type="button" className="agent-copy-button" onClick={copyPrompt} disabled={copyState === 'copying'}>
        {copyState === 'copied' ? <Check size={18} /> : <Copy size={18} />}
        {copyState === 'copying' ? t('复制中…') : copyState === 'copied' ? copiedLabel : copyLabel}
      </button>
      <div className="agent-copy-feedback" role="status" aria-live="polite" aria-atomic="true">
        {copyState === 'copied' && (command ? (en ? 'Paste in your terminal.' : '请粘贴到终端运行。') : t('口令已复制，请发送给你的 Agent。配置和验证由 Agent 继续完成。'))}
        {copyState === 'failed' && <><span>{command ? (en ? 'Copy the selected command manually.' : '请手动复制已选中的命令。') : t("复制失败，已选中口令，请手动复制。")}</span><button type="button" className="text-button" onClick={selectPrompt}>{selectLabel}</button></>}
        {copyState === 'copying' && t('复制中…')}
      </div>
      <div className="agent-capabilities">
        <section><h3>Skill v2</h3><p>{en ? 'Project colors, bilingual caption checks and editable PPTX guidance.' : '配色锁定、双语图注、可编辑 PPTX 指南'}</p></section>
        <section><h3>{t("MCP · 只读公共知识")}</h3><p>{en ? 'Journal rules, style cards and palettes. No research uploads.' : '期刊规范、风格卡和色板，无需上传论文'}</p></section>
      </div>
      <nav className="agent-document-links" aria-label={t("手动接入文档")}>
        <a href={AGENT_INSTALLATION_URL} target="_blank" rel="noopener noreferrer">{t("官方接入说明 ")}<ExternalLink size={13} /></a>
        <a href={AGENT_SKILL_URL} target="_blank" rel="noopener noreferrer">{t("Skill 文档 ")}<ExternalLink size={13} /></a>
        <a href={AGENT_MCP_URL} target="_blank" rel="noopener noreferrer">{t("MCP 文档 ")}<ExternalLink size={13} /></a>
      </nav>
    </AccessibleDialog>, document.body,
  );
}
