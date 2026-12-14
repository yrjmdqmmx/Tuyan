import { Download, ExternalLink } from 'lucide-react';
import { JOURNAL_LEVELS } from '@paperbanana/api/journal-constants';
import './journal-export.css';

export const CHECK_STATUS = {
  unmet: ['未满足', 'fail'], pending: ['待确认', 'warn'],
  uncheckable: ['人工核对', 'muted'], checked: ['达标', 'pass'],
};

export function CheckBadges({ checks, error }) {
  return <span className="journal-check-badges">
    {checks?.length ? Object.entries(CHECK_STATUS).map(([status, [label]]) => {
      const count = checks.filter(c => c.status === status).length;
      return count ? <span key={status} data-status={status}>{label} {count}</span> : null;
    }) : <span title={error || undefined}>{error ? '检查失败' : '待检查'}</span>}
  </span>;
}

function downloadReport(report) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = 'journal-check.json';
  link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function JournalCheckReport({ report }) {
  const { checks = [], policy = [], sources = [] } = report;
  return <section className="journal-check-report" aria-label="期刊检查报告">
    <div className="journal-report-head"><strong>{report.journal} · {report.ruleVersion}</strong>
      <CheckBadges checks={checks}/>
    </div>
    {Object.entries(CHECK_STATUS).map(([status, [label]]) => {
      const group = checks.filter(c => c.status === status);
      if (!group.length) return null;
      return <details key={status} open={status === 'unmet'}>
        <summary>{label}（{group.length}）</summary>
        <ul>{group.map(c => <li key={c.id}>{JOURNAL_LEVELS[c.requirement] && <small>{JOURNAL_LEVELS[c.requirement]} · </small>}{c.text}</li>)}</ul>
      </details>;
    })}
    {policy.length > 0 && <details open={policy.some(i => i.blocking)}><summary>AI 使用与披露</summary>
      <ul>{policy.map(i => <li key={i.code}>{i.text}</li>)}</ul></details>}
    <details><summary>文件指纹与规则来源</summary>
      <p>检查时间 · {report.checkedAt}</p>
      <p className="journal-hash">原文件 SHA-256 · {report.sourceSha256 || '未提供'}<br/>导出文件 SHA-256 · {report.exportSha256}</p>
      {sources.map(src => <p key={src.id}><a href={src.url} target="_blank" rel="noreferrer">{src.title} <ExternalLink size={12}/></a> · {src.verifiedOn}</p>)}
      {report.notice && <p>{report.notice}</p>}
    </details>
    <button className="journal-report-download" type="button" onClick={() => downloadReport(report)}><Download size={15}/>下载检查报告 JSON</button>
  </section>;
}
