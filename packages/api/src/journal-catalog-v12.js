// A structured transcription of v11, not a new publisher verification. Keep each
// rule's source IDs, applicability, requirement level and original verifiedOn.
import { JOURNALS as previous, JOURNAL_SOURCES, VERIFIED_ON } from './journal-catalog-v11.js';
import { JOURNAL_VERSION_V12 as JOURNAL_VERSION } from './journal-constants.js';
export { JOURNAL_SOURCES, JOURNAL_VERSION, VERIFIED_ON };
export const policySchemaVersion = 3;

const subjects = {
  'plos-one': ['综合科学','自然科学','生命科学','医学','社会科学','工程技术'],
  'frontiers-ai': ['人工智能','计算机科学','机器学习','自然语言处理','机器人学'],
  'advanced-materials-interfaces': ['材料科学','表面与界面','功能材料','纳米技术'],
  'acs-omega': ['化学','化学工程','材料科学','生物化学'],
  'ieee-access': ['电气与电子工程','计算机科学','通信工程','信息技术'],
  'cell-reports': ['生命科学','细胞生物学','分子生物学','遗传学','免疫学'],
  'scientific-reports': ['综合科学','自然科学','生命科学','物理科学','医学','工程'],
};

// Presets are convenient working widths. They never replace ranges, content
// restrictions or a source conflict. In particular 504 pt is exactly 177.8 mm.
const single = widthMm => ({label:'单栏', widthMm, columns:'1'});
const middle = widthMm => ({label:'1.5 栏', widthMm, columns:'1.5'});
const double = widthMm => ({label:'双栏', widthMm, columns:'2'});
const presets = {
  'nature-width': [single(89), double(183)],
  'plos-width': [single(85), middle(132), {...double(190.5), label:'全栏', columns:'full'}],
  'frontiers-width': [single(85), double(180)],
  'ami-width': [single(85), double(178)],
  'acs-width': [single(83), {...double(178), label:'双栏（约 178 mm，上限 177.8 mm / 504 pt）'}],
  'ieee-width': [single(88.9), double(182)],
  'cell-main-width': [single(85), middle(114), double(174)],
  'hssc-width': [{...single(87), label:'单栏（简单矢量）'}, {...single(88), label:'单栏（位图）'}, double(180)],
};

const values = {
  'nature-font': {minPt:5, maxPt:7, families:['Arial','Helvetica'], preferSansSerif:true, panelLabelPt:8},
  'nature-stroke': {minPt:0.25, maxPt:1},
  'plos-font': {minPt:8, maxPt:12, families:['Arial','Times','Symbol']},
  'plos-panels': {case:'either', format:'parens'},
  'frontiers-font': {minPt:8},
  'frontiers-stroke': {minPt:2},
  'frontiers-panels': {case:'upper', format:'parens'},
  'ami-font': {minPt:10, maxPt:12},
  'ami-panel': {case:'lower', format:'plain', labelPt:12},
  'acs-font': {minPt:4.5},
  'acs-font-family': {families:['Helvetica','Arial']},
  'acs-stroke': {minPt:0.5},
  'acs-toc-font': {minPt:6, preferSansSerif:true},
  'ieee-font': {minPt:8, maxPt:10, families:['Times New Roman','Helvetica','Arial','Cambria','Symbol']},
  'ieee-vector-font': {embedOrOutline:true},
  'ieee-panel': {case:'lower', format:'parens', labelPt:8},
  'cell-main-font': {minPt:6, maxPt:8, families:['Arial']},
  'cell-main-stroke': {minPt:0.5, maxPt:1.5},
  'cell-main-panels': {case:'upper'},
  'cell-ga-font': {minPt:8, maxPt:12, families:['Arial']},
  'srep-font': {preferSansSerif:true},
  'srep-stroke': {minPt:1},
  'srep-panel': {case:'lower', bold:true},
  'srep-background': {whiteRequired:true},
  'cjlc-font': {families:['宋体']},
  'sage-font': {preferSansSerif:true},
  'hssc-font': {preferSansSerif:true},
  'hssc-stroke': {minPt:1},
  'hssc-panels': {case:'lower', bold:true, format:'plain'},
  'acta-figure-font': {families:['宋体']},
  'acta-final-font': {families:['Times New Roman']},
  'advances-final-font': {families:['Times New Roman']},
  'lis-font': {minPt:7, maxPt:7},
};
const text = {
  'ami-supp-package': '补充图应嵌入单独的 Word/PDF 补充文件，不单独提交图像。',
  'hssc-pdf-vector': '最终 PDF 的矢量内容须人工核对。',
  'cell-main-format': '正文终稿按本刊最终清单提交单独高分辨率 TIFF 或 PDF；通用 EM 格式列表不能替代这份专项清单。',
  'cell-ga-format': '图形摘要优选 TIFF、PDF、JPG。',
  'ieee-ga-format': 'GA 理想格式为 JPG。',
  'cell-supplement': '终稿补充图/表及图注须整理为完整可发表的补充 PDF（数据文件另论），建议不超过 20 幅补充图。',
};
// Split a dimension out of an existing compound rule without widening its scope.
const derived = {
  'nature-font': {id:'nature-panels', field:'panels', text:'多面板标号用 8 pt 粗体正体小写 a、b、c。', value:{case:'lower', bold:true, format:'plain', labelPt:8}},
  'hssc-labels': {id:'hssc-background', field:'background', text:'图件用白底，减少装饰。', value:{whiteRequired:true}},
  'ami-toc': {id:'ami-toc-font', field:'font', text:'TOC 文字至少 10 pt。', value:{minPt:10}},
};
function upgrade(rule) {
  const {id} = rule;
  const next = {...rule, version:JOURNAL_VERSION};
  if (presets[id]) next.value = {...rule.value, presets:presets[id]};
  if (values[id]) next.value = values[id];
  if (text[id]) next.text = text[id];
  if (id === 'frontiers-format') next.excludeStages = ['production'];
  if (id === 'frontiers-stroke') next.chemicalBonds = {minPt:0.6, boldPt:2};
  return derived[id] ? [next, {...next, ...derived[id], derivedFrom:id}] : [next];
}

// Share immutable source data and untouched fields instead of cloning another
// full catalogue. journalSnapshot creates the independent task-owned copy.
export const JOURNALS = previous.map(journal => ({
  ...journal, version:JOURNAL_VERSION, kind:'journal', specSchemaVersion:1,
  subjects:journal.subjects ?? subjects[journal.id],
  rules:journal.rules.flatMap(upgrade),
}));
