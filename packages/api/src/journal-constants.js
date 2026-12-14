// No catalogue or taxonomy imports. Safe for the workspace shell and saved selections.
export const JOURNAL_VERSION_V12 = '2026-12-14.v12';
export const JOURNAL_VERSION = JOURNAL_VERSION_V12;
export const JOURNAL_STAGES = Object.freeze({initial:'初次投稿',revision:'修改稿',production:'录用后制作'});
export const JOURNAL_PURPOSES = Object.freeze({main:'正文图',supplementary:'补充图',graphical_abstract:'图形摘要',toc:'TOC 图',cover:'封面'});
export const JOURNAL_CONTENT = Object.freeze({schematic:'普通示意图',data:'数据图',primary:'原始科研图像',illustration:'艺术性插图'});
export const JOURNAL_LEVELS = Object.freeze({hard:'官方要求',recommendation:'官方建议',manual:'人工判断',unspecified:'未规定',pending:'待确认',conflict:'来源冲突'});
export const JOURNAL_STATUS = Object.freeze({supported:'已支持',partial:'部分支持',pending:'待核实'});
export const JOURNAL_SETTINGS_KEY = 'tuyan.journal-selection.v1';

// This small index is checked against the current catalogue by the contract
// tests. A saved selection can be named without importing any historical rule.
export const JOURNAL_NAMES = Object.freeze({
  nature:'Nature', 'plos-one':'PLOS ONE', 'frontiers-ai':'Frontiers in Artificial Intelligence',
  'advanced-materials-interfaces':'Advanced Materials Interfaces', 'acs-omega':'ACS Omega',
  'ieee-access':'IEEE Access', 'cell-reports':'Cell Reports', 'scientific-reports':'Scientific Reports',
  jingjixuejia:'经济学家', 'caijing-luncong':'财经论丛', 'shanxi-finance-economics':'山西财经大学学报',
  'social-sciences-in-china':'中国社会科学', 'sage-open':'Sage Open',
  hssc:'Humanities and Social Sciences Communications', 'population-research':'人口研究',
  'acta-psychologica-sinica':'心理学报', 'advances-psychological-science':'心理科学进展',
  'library-information-service':'图书情报工作',
});
export function journalSelectionSummary(selection) {
  if (!selection) return '';
  const {journalId, stage, purpose, contentType, widthMm} = selection;
  const name = Object.hasOwn(JOURNAL_NAMES, journalId) ? JOURNAL_NAMES[journalId] : journalId;
  return [name, JOURNAL_STAGES[stage], JOURNAL_PURPOSES[purpose], JOURNAL_CONTENT[contentType],
    Number.isFinite(widthMm) ? `${widthMm} mm` : ''].filter(Boolean).join(' · ');
}
export function loadJournalSelection(storage) {
  try{return JSON.parse(storage.getItem(JOURNAL_SETTINGS_KEY)||'null');}catch{return null;}
}
export function saveJournalSelection(storage,value) {
  try{storage.setItem(JOURNAL_SETTINGS_KEY,JSON.stringify(value));return true;}catch{return false;}
}
