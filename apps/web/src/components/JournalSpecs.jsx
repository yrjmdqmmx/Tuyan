import { sci } from '../i18n/scientificTools.js';
import './journal-specs.css';

function range(min, max, unit, exclusive = false) {
  if (min != null && min === max) return `${min} ${unit}`;
  if (min != null && max != null) return `${exclusive ? '>' : ''}${min}–${max} ${unit}`;
  if (min != null) return `${exclusive ? '>' : '≥'} ${min} ${unit}`;
  if (max != null) return `≤ ${max} ${unit}`;
}

// Display the actual effective rules. Absent thresholds never become invented
// values. A production target is advisory until the user selects that scope.
export function journalSpecRows(specs) {
  if (!specs) return [];
  const { font, stroke, dpi, panels, acceptedFormats } = specs;
  const panel = [
    { upper: sci("大写"), lower: sci("小写"), either: sci("大小写一致") }[panels?.case],
    panels?.format === 'parens' && sci("带括号"), panels?.bold && sci("粗体"), panels?.labelPt && `${panels.labelPt} pt`,
  ].filter(Boolean).join(' · ');
  return [
    ['font', sci("字号"), range(font?.minPt, font?.maxPt, 'pt')],
    ['stroke', sci("线宽"), range(stroke?.minPt, stroke?.maxPt, 'pt')],
    ['dpi', sci("分辨率"), range(dpi?.min, dpi?.max, 'dpi', dpi?.exclusiveMin)],
    ['font', sci("字体"), font?.families?.join(' / ') || (font?.preferSansSerif && sci("无衬线"))],
    ['panels', sci("面板标号"), panel],
    ['format', sci("格式"), acceptedFormats?.filter?.(f => f !== '*').map(f => f.toUpperCase()).join(' / ')],
  ].filter(([, , value]) => value);
}

export default function JournalSpecs({ specs, sourceStages, stage, checkMode, compact = false, rules = [] }) {
  const rows = journalSpecRows(specs).filter(([, label]) => !compact || ![sci("字体"), sci("面板标号")].includes(label));
  const production = checkMode === 'production-target';
  // A hard rule about one field (e.g. line weight) does not upgrade another
  // field's working preset to a publisher requirement.
  const section = field => {
    if (!production && stage && stage !== 'production' && sourceStages?.[field] === 'production') return sci("终稿参考");
    if (rules.some(r => r.field === field && r.value && r.requirement !== 'hard')) return sci("排版参考");
    return production ? sci("终稿标准") : sci("当前要求");
  };
  const groups = new Map();
  for (const row of rows) {
    const key = section(row[0]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return <div className="journal-specs">
    {Array.from(groups, ([key,list]) => <div key={key} className="journal-spec-row">
      <b>{key}</b>
      <dl>{list.map(([, label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </div>)}
  </div>;
}
