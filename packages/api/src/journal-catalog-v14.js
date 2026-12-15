// @ts-check
import { JOURNALS as previous, JOURNAL_SOURCES as sources } from './journal-catalog-v13.js';
import { JOURNAL_VERSION_V14 as JOURNAL_VERSION } from './journal-constants.js';

export { JOURNAL_VERSION };
export const policySchemaVersion = 3;
export const VERIFIED_ON = '2026-12-15';

// A new edition does not redate every rule citing a reviewed page. AMI returned
// 403, so its interpretation below relies on the archived 2026-10-13 wording.
export const JOURNAL_SOURCES = {...sources};
for (const id of [
  'natureInitial', 'natureFormatting', 'natureFinal', 'naturePanels', 'natureSpecs', 'natureExtended',
  'plos', 'hsscPolicy', 'hsscGuide', 'snVisualAi',
]) {
  JOURNAL_SOURCES[id] = {...sources[id], verifiedOn:VERIFIED_ON};
}

/** @typedef {import('./journal-rules.js').JournalRule} Rule */
/** @param {Rule} rule @returns {Rule} */
function revise(rule) {
  const next = {...rule, version:JOURNAL_VERSION};
  switch (rule.id) {
    case 'nature-dpi':
      return {...next, field:'dpi', requirement:'hard', value:{min:300}, verifiedOn:VERIFIED_ON,
        applicability:{stages:['production'], purposes:['main'], contentTypes:['primary'], formats:['png','tiff','jpeg']},
        text:'照片等位图类科研图像按最终尺寸最低 300 dpi（终稿页写 300–600 dpi）；在线校样最高 450 dpi，建议提供 450 dpi 及以上以获最佳清晰度。仅适用于照片/位图，不作为矢量示意图的统一门槛。'};
    case 'nature-extended-height':
      return {...next, field:'height', requirement:'hard', value:{max:170}, verifiedOn:VERIFIED_ON,
        text:'Extended Data 图件本身最高 170 mm，以为下方图注留出空间；Final submission 所写 180×240 mm 为含图注在内的整页最大尺寸，不作为纯图件高度。'};
    case 'nature-width':
      return {...next, requirement:'recommendation', verifiedOn:VERIFIED_ON,
        text:'正文终稿制作标准栏宽为单栏 89 mm、双栏 183 mm（终稿页另列 1.5 栏约 120–136 mm）；初投及格式指南中的 90/180 mm 为审稿前约略参考值。'};
    case 'nature-legend-length':
      return {...next, requirement:'recommendation', verifiedOn:VERIFIED_ON,
        text:'建议每条正文图注控制在 250 词以内（Formatting guide 上限为 300 词），先给简短图题再说明面板与符号，具体按编辑指示执行。'};
    case 'nature-format':
      return {...next, verifiedOn:VERIFIED_ON,
        text:'正文线图/组合图终稿优先可编辑矢量格式（AI、EPS、PDF、plain SVG）或分层 PSD；照片类位图终稿页接受分层 PSD 或高分辨率 TIFF（非照片类图件不宜以扁平 PNG/JPEG/TIFF 替代可编辑文件）；SVG 扩展名本身不能证明内容可编辑。'};
    case 'nature-format-conflict':
      return {...next, requirement:'manual', verifiedOn:VERIFIED_ON,
        text:'正文图件格式按图件类型区分：线图与组合图须尽量提供可编辑矢量或分层文件，纯照片类位图按终稿页接受分层 PSD 或 TIFF（编辑导出页不接受扁平 PNG/JPEG/TIFF）；将 PNG 转为 TIFF 或包进 SVG 容器不会产生可编辑图层，具体接收情况请以编辑指示为准。'};
    case 'plos-size':
      return {...next, requirement:'hard', verifiedOn:VERIFIED_ON,
        text:'单文件不超过 10 MB（页面速查表写 <10 MB，正文细则写 10 MB or less，建议留出余量；官方未注明十进制/二进制换算，边界区间待人工确认）。'};
    case 'ami-dpi':
      return {...next, requirement:'hard',
        text:'位图按最终印刷尺寸至少 300 dpi（正文要求“must be at least 300 dpi”，同页 Graphics FAQ 写“preferably at least 300 dpi”，均以 300 dpi 为底线，建议按 ≥ 300 dpi 准备）。'};
    default:
      return next;
  }
}

/** @type {import('./journal-rules.js').JournalDefinition[]} */
export const JOURNALS = previous.map(journal => {
  const next = {...journal, version:JOURNAL_VERSION, rules:journal.rules.map(revise)};
  if (journal.id === 'nature') {
    next.verifiedOn = VERIFIED_ON;
    next.summary = 'Nature 主刊。初投、修改稿与制作阶段分开；终稿线图优先可编辑矢量，照片类位图接受分层 PSD/TIFF 且 ≥ 300 dpi（推荐 450+ dpi）。封面禁止生成式 AI；选择期刊不代表图件获准投稿。';
    next.inheritance = journal.inheritance.map(item => item.sourceId === 'naturePanels' ? {...item,
      scope:'主刊投稿与格式指南直接链接这套图件指南；已对照终稿页区分编辑级矢量与照片位图、图件高度与整页尺寸口径。'} : item);
  } else if (journal.id === 'plos-one') {
    next.summary = '正文制作与补充图规则分开核实；TIFF 可导出，单文件上限 10 MB（十进制/二进制边界区间待人工确认）。';
  } else if (journal.id === 'advanced-materials-interfaces') {
    next.summary = '已核实本刊继承 Wiley 的 AI 图件条件；封面禁止生成式 AI，正文位图按最终尺寸 ≥ 300 dpi（正文要求与 FAQ 均指向 300 dpi 底线）。';
  } else if (journal.id === 'hssc') {
    next.inheritance = journal.inheritance.map(item => item.sourceId === 'snVisualAi' ? {...item,
      scope:'2026-12-15 复核确认：Springer Nature 集团视觉 AI 政策已放宽为可核验来源附条件允许，但 HSSC 本刊政策页与投稿指南仍保留较窄的有限例外条款且无替代声明，因此继续从严按本刊专节执行。'} : item);
  }
  return next;
});
