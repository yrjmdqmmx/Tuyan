// @ts-check
// Only new selections use this edition. Earlier verification dates, source
// records and operation-specific decisions are part of the archived evidence.
import { JOURNALS as previous, JOURNAL_SOURCES as sources } from './journal-catalog-v12.js';
import { JOURNAL_VERSION_V13 as JOURNAL_VERSION } from './journal-constants.js';

export { JOURNAL_VERSION };
export const policySchemaVersion = 3;
export const VERIFIED_ON = '2026-12-14';

/** @typedef {import('./journal-rules.js').JournalRule} Rule */
/** @typedef {import('./journal-rules.js').JournalSource} Source */
/** @typedef {import('./journal-rules.js').JournalDefinition} Book */
/** @typedef {import('./journal-rules.js').JournalAiPolicy} Policy */
/** @typedef {{[K in Rule['field']]: Pick<Extract<Rule,{field:K}>, 'field'|'value'>}[Rule['field']]} Spec */
/** @typedef {Spec & Pick<Rule,'text'|'aiPolicy'|'openFormatList'> & Partial<Pick<Rule,'requirement'|'applicability'|'sourceIds'>> & {key?:string}} Draft */
/** @typedef {Pick<Book,'id'|'name'|'publisher'|'publisherGroup'|'subjects'|'summary'|'inheritance'> & {
 *   kind:NonNullable<Book['kind']>, status?:'partial'|'pending', guide:string, widthMm:number,
 *   main:Draft[], other?:Draft[], policy?:Draft[]
 * }} Entry */

/** @type {Record<string, Source>} */
export const JOURNAL_SOURCES = {...sources};

// verifiedOn dates the review, not a promise of access or applicability.
// Keep inaccessible entry points traceable, with the gap visible in the reader.
/** @param {string} id @param {string} title @param {string} url @param {string} scope */
function source(id, title, url, scope, verification = 'official-page', note = '') {
  if (Object.hasOwn(JOURNAL_SOURCES, id)) throw Error('Duplicate journal source ' + id);
  JOURNAL_SOURCES[id] = {id, title, url, scope, verification, verifiedOn:VERIFIED_ON, ...(note && {note})};
  return id;
}
/** @param {string} id @param {string} title @param {string} url */
function portal(id, title, url) {
  return source(id, title, url, '官方入口，具体图件条款需复核。', 'unverified-access',
    '未核实完整现行细则。工作预设不能作为该刊硬性要求。');
}

// Preserve supplied URLs for provenance, without directing readers to a known 404.
/** @param {string} id @param {string} title @param {string} url */
function retired(id, title, url) {
  return source(id,title,url,'原入口已失效，请使用本条目中的现行指南。','unverified-404','本次 HEAD 和 GET 均返回 404。');
}

/** @type {Rule['applicability']} */
const main = {stages:['production'], purposes:['main']};
const article = {purposes:['main','supplementary']};
const ga = {stages:['production'], purposes:['graphical_abstract']};
const toc = {stages:['production'], purposes:['toc']};
const extended = {stages:['production'], purposes:['supplementary']};
const sans = ['Arial','Helvetica'];
const rgb = {spaces:['srgb','rgb']};

/** @param {number[]} widths @param {string[]} [labels] @returns {Draft} */
function width(widths, labels = []) {
  const presets = widths.map((widthMm, i) => ({
    label:labels[i] ?? (i === 0 ? '单栏' : i === widths.length - 1 ? '双栏' : '1.5 栏'), widthMm,
  }));
  return {field:'width', value:{presets}, text:'排版参考：' + presets.map(p => p.label + ' ' + p.widthMm + ' mm').join('、') + '。'};
}
/** @param {import('./journal-rules.js').JournalFont} value @param {string} text @returns {Draft} */
function font(value, text) { return {field:'font', value, text}; }
/** @param {import('./journal-rules.js').JournalDpi} value @param {string} text @returns {Draft} */
function dpi(value, text) { return {field:'dpi', value, text}; }
/** @param {number} minPt @param {number} [maxPt] @returns {Draft} */
function stroke(minPt, maxPt) {
  return {field:'stroke', value:{minPt, ...(maxPt && {maxPt})}, text:'线宽' + (maxPt ? ' ' + minPt + '–' + maxPt : '至少 ' + minPt) + ' pt。'};
}
/** @param {string[]} value @param {string} [text] @returns {Draft} */
function format(value, text = '制作格式参考：' + value.join('、').toUpperCase() + '。') {
  return {field:'format', value, openFormatList:true, text};
}
/** @param {string} text @returns {Draft} */
function layout(text) { return {field:'layout', value:null, text}; }
/** @param {string} text @returns {Draft} */
function fileLimit(text) { return {field:'fileSize', value:{boundaryMB:10}, text}; }
/** @param {Draft[]} rules @param {string[]} sourceIds @param {Rule['requirement']} [requirement] @returns {Draft[]} */
function from(rules, sourceIds, requirement = 'manual') {
  return rules.map(r => ({...r, sourceIds, requirement:r.requirement ?? requirement}));
}
/** @param {Draft[]} rules @param {Rule['applicability']} applicability @returns {Draft[]} */
function at(rules, applicability) { return rules.map(r => ({...r, applicability})); }

// A conditional decision never opts a user into a special use (e.g. a cover)
// or grants a scientific-image exception. No matching decision stays pending.
/** @param {string} text @param {string[]} sourceIds @param {Policy['status']} [status]
 * @param {Rule['applicability']} [applicability] @param {string} [key]
 * @param {Policy['operation'][]} [operations] @returns {Draft[]} */
function ai(text, sourceIds, status = 'conditional', applicability = article, key = 'ai', operations = ['generate','generative-refine']) {
  return operations.map(operation => ({
    key:key + '-' + operation, field:'ai', value:null, aiPolicy:{operation,status},
    requirement:status === 'prohibited' ? 'hard' : status === 'conditional' ? 'manual' : 'pending',
    sourceIds, applicability, text,
  }));
}
/** @param {string} sourceId @param {string} scope @param {'verified'|'pending'} [status] */
function inherit(sourceId, scope, status = 'pending') { return {sourceId, scope, status}; }

/** @param {Entry} entry @returns {Book} */
function book(entry) {
  const {id, guide, widthMm, main:art, other = [], policy, status = 'partial', ...identity} = entry;
  /** @type {Draft[]} */
  const drafts = [
    {field:'scope', value:null, text:entry.summary},
    ...at(art, main), ...other,
    ...(policy ?? ai('图像生成与精修的适用条款未核实。请确认当期政策和披露要求。', [guide], 'unverified')),
  ];
  /** @type {Rule[]} */
  const rules = drafts.map(({key, requirement = 'manual', applicability = {}, sourceIds = [guide], ...spec}) => ({
    ...spec, id:id + '-rule-' + (key ?? [applicability.purposes?.[0],spec.field].filter(Boolean).join('-')), requirement, sourceIds,
    applicability:{
      purposes:['main','supplementary','graphical_abstract','toc','cover'],
      ...(spec.field === 'dpi' && {formats:['png','jpeg','tiff']}),
      ...applicability,
    },
    version:JOURNAL_VERSION, verifiedOn:VERIFIED_ON,
  }));
  const sourceIds = [...new Set([guide, ...entry.inheritance.map(i => i.sourceId), ...rules.flatMap(r => r.sourceIds)])];
  return {...identity, id, status, version:JOURNAL_VERSION, verifiedOn:VERIFIED_ON, specSchemaVersion:1,
    defaults:{widthMm}, sourceIds, rules};
}

// A. Research settings. The numerical working values are intentionally manual.
const templateNotice = '通用参考模板，非单一出版社强制规定，投稿/申报前请以当年官方模板为准。';
const nsfc = source('nsfc', '国家自然科学基金委员会', 'https://www.nsfc.gov.cn/', '年度指南和申请入口。');
const nsfcNotice = source('nsfcNotice', '2026 年度项目申请与结题通告', 'https://www.nsfc.gov.cn/p1/3381/2824/99667.html', '申请材料中的生成式人工智能使用、核实及标识。');
const gb = source('gb7713', '国家标准全文公开系统', 'https://openstd.samr.gov.cn/', '标准查询入口。', 'official-entry');
const thesis = source('gb7713Part1', 'GB/T 7713.1—2025 学位论文编写规则', 'https://openstd.samr.gov.cn/bzgk/std/newGbInfo?hcno=36C05B5738C54D42B4B262525320B52F', '标准目录与版本。版心、字号以学位授予单位模板为准。', 'official-search-index');
const poster = source('nihPoster', 'NIH · Creating a Scientific Poster', 'https://www.training.nih.gov/creating-a-scientific-poster/', '科学海报设计参考，不规定本模板幅宽或字号。', 'official-search-index');
const arxiv = source('arxivTex', 'arXiv · TeX / LaTeX 提交说明', 'https://info.arxiv.org/help/submit_tex.html', '按编译引擎核对图件格式与源文件。');
const biorxiv = portal('biorxiv', 'bioRxiv · 稿件提交', 'https://www.biorxiv.org/submit-a-manuscript');
const paperWidth = width([72,145], ['半栏','通栏']);
const raster300 = dpi({min:300}, '优先矢量，位图按最终尺寸建议至少 300 dpi。');
const cnFont = font({families:['宋体','黑体','Arial','Times New Roman'],minPt:8,maxPt:10.5},
  '中文宋体或黑体，西文 Arial 或 Times New Roman。图内文字建议 8–10.5 pt。');
const accessible = layout('用线型、符号和明度共同编码，检查黑白打印与色觉差异下的可读性。');
const vector = format(['pdf','eps'], '线图优先用 PDF 或 EPS 矢量源文件，按提交工具链转换并嵌入字体。');
const readable = font({minPt:8,maxPt:10}, '按最终版面检查可读性，图内文字参考 8–10 pt。');
const templates = [
  book({id:'nsfc-proposal', name:'国家自然科学基金（NSFC）申请书', kind:'template', publisher:'国家自然科学基金委员会',
    subjects:['基金申请','研究方案','技术路线'], summary:templateNotice, guide:nsfc, inheritance:[], widthMm:145,
    main:[paperWidth, cnFont, raster300, accessible],
    policy:ai('按年度通告核实、声明并标识 AI 辅助内容。不得直接使用生成式 AI 生成的申请书或未经核实的内容。单独图件请核对申报要求。', [nsfcNotice])}),
  book({id:'thesis-gbt7713', name:'学位论文通用规范（GB/T 7713.1）', kind:'template', publisher:'学位授予单位模板优先',
    subjects:['学位论文','毕业论文','国家标准'], summary:templateNotice, guide:gb, widthMm:145,
    inheritance:[inherit(thesis, 'GB/T 7713.1 为标准依据，图内字号和宽度是工作预设。')],
    main:[paperWidth, {...cnFont, text:cnFont.text + '按学校模板复核小五、五号等中文字号。'}, raster300,
      {field:'panels',value:{case:'lower',format:'parens'},text:'子图用小写字母 (a)、(b) 标示。'},
      layout('变量斜体，单位正体。用不同线型和符号确保黑白复印可辨。')]}),
  book({id:'academic-poster', name:'学术海报 / 答辩汇报通用', kind:'template', publisher:'科研交流参考',
    subjects:['学术海报','答辩','会议展示'], summary:templateNotice, guide:poster, inheritance:[], widthMm:180,
    main:[width([180,260],['窄幅','宽幅']), raster300,
      font({families:sans,preferSansSerif:true,minPt:12,maxPt:18},'图内标注采用 Arial 或 Helvetica，参考 12–18 pt。展板放大后按实际观看距离复核。'),
      layout('采用高对比、色盲友好配色，图例同时使用线型或形状。')]}),
  book({id:'preprint-arxiv', name:'arXiv / bioRxiv 预印本通用', kind:'template', publisher:'arXiv / bioRxiv',
    subjects:['预印本','开放科学'], summary:templateNotice, guide:arxiv, widthMm:85,
    inheritance:[inherit(biorxiv,'bioRxiv 的文件要求独立核对，不套用 arXiv 编译规则。')],
    main:[width([85,165]), readable, raster300, format(['pdf','eps','png'],'优先 PDF 或 EPS 矢量图。按编译引擎选择兼容格式，位图可用 PNG。')]}),
];

// B. Publisher baselines. A working width is not an equality constraint.
// Mixed panels and bilevel artwork cannot be inferred from a grayscale file.
const baseline = '出版集团通用基线。按目标期刊、稿型和当期模板复核，专刊细则优先。';
const springerArt = source('springerArt', 'Springer · 图件排版示例', 'https://media.springer.com/full/springer-instructions-for-authors-assets/pdf/43440_Instructions%20for%20Authors%20PREP_May_2023.pdf', '分刊示例，含 84 / 174 mm 版宽与 0.3 pt 线宽。不可外推为所有期刊的统一规格。', 'official-search-index');
const elsevierArt = source('elsevierArt', 'Elsevier · Artwork and media instructions', 'https://www.elsevier.com/about/policies-and-standards/author/artwork-and-media-instructions', '现行图件制作入口。');
const elsevierLegacy = retired('elsevierLegacy', 'Elsevier · 原入口', 'https://www.elsevier.com/about/policies-and-standards/artwork-and-media-instructions');
const elsevierSizing = source('elsevierSizing', 'Elsevier · Artwork sizing', 'https://www.elsevier.com/en-gb/about/policies-and-standards/author/artwork-and-media-instructions/artwork-sizing', '图件版宽和文字排印。按实际期刊版心选取。', 'official-search-index');
const wileyArt = source('wileyArt', 'Wiley · Electronic artwork guidelines', 'https://authorservices.wiley.com/asset/photos/electronic_artwork_guidelines.pdf', '线稿与照片的制作建议。文件示例含 80 / 180 mm 画布，实际版宽由各刊决定。', 'official-pdf');
const wileyFigures = source('wileyFigures', 'Wiley · Guidelines for preparing figures', 'https://authors.wiley.com/author-resources/Journal-Authors/Prepare/manuscript-preparation-guidelines.html/figure-preparation.html', '通用图件与上传准备。', 'official-search-index');
const jacsArt = source('jacsArt', 'JACS · Author Guidelines', 'https://researcher-resources.acs.org/publish/author_guidelines?coden=jacsat', 'JACS 图件分辨率、栏宽、字号和线宽。');
const estArt = source('estArt', 'ES&T · Author Guidelines', 'https://researcher-resources.acs.org/publish/author_guidelines?coden=esthag', 'ES&T 图件分辨率、栏宽、字号和线宽。');
const acsPolicy = source('acsPolicyV13', 'ACS · AI policy for authors', sources.acsAi.url, '2026-11-06 政策。区分 TOC 图、研究结果与其他说明图。', 'official-search-index');
const ieeeArt = source('ieeeArt', 'IEEE · Create graphics for your article', 'https://journals.ieeeauthorcenter.ieee.org/create-your-ieee-journal-article/create-graphics-for-your-article/', '期刊图形的分辨率、尺寸、格式和字体入口。');
const aps = source('aps', 'APS · Editorial policies and practices', 'https://journals.aps.org/authors/editorial-policies', '物理学会编辑政策。');
const apsLegacy = retired('apsLegacy', 'APS · 原入口', 'https://journals.aps.org/authors/editorial-policies-practices');
const apsStyle = source('apsStyle', 'APS · Style basics', 'https://journals.aps.org/authors/style-basics', 'Physical Review 排印参考，复核目标刊物。', 'official-search-index');
const apsAi = source('apsAi', 'APS · Appropriate use of AI tools', 'https://journals.aps.org/authors/appropriate-use-ai-tools', '实质性使用的披露、科研方法及图形生成。', 'official-search-index');
const rsc = portal('rsc', 'RSC · Author guidelines', 'https://www.rsc.org/publishing/journals/guidelines/authorguidelines/');
const rscArtwork = source('rscArtwork','RSC Advances · Author guidelines','https://www.rsc.org/publishing/publish-with-us/publish-a-journal-article/rsc-advances',
  '分刊示例。图件栏宽 8.3 / 17.1 cm，TIFF 至少 600 dpi，EPS 和 PDF 将转换。','official-search-index');
const rscAi = source('rscAi', 'RSC · Author responsibilities', 'https://www.rsc.org/publishing/journals/processes-and-policies/author-responsibilities', '图像工具的训练许可、商用授权与披露。', 'official-search-index');
const mdpi = source('mdpi', 'MDPI · Author layout style guide', 'https://www.mdpi.com/authors/layout', '正文图清晰度、推荐分辨率与开放格式列表。');
const mdpiGa = source('mdpiGa', 'MDPI · Graphical abstract 示例', 'https://www.mdpi.com/journal/aipa/instructions', '分刊图形摘要示例，原文按高 × 宽列出像素下限。', 'official-search-index');
const mdpiAi = source('mdpiAi', 'MDPI · Research and publication ethics', 'https://www.mdpi.com/ethics', '生成式人工智能的说明义务。', 'official-search-index');
const tfLegacy = retired('tfLegacy', 'Taylor & Francis · 原入口', 'https://authorservices.taylorandfrancis.com/publishing-your-research/writing-your-paper/formatting-figures-and-tables/');
const tfArt = source('tfArt', 'Taylor & Francis · Electronic artwork', 'https://authorservices.taylorandfrancis.com/publishing-your-research/making-your-submission/submit-electronic-artwork/', '彩色、灰度、混合与线稿的分辨率及线宽。', 'official-search-index');
const tfAi = source('tfAi', 'Taylor & Francis · AI policy', 'https://taylorandfrancis.com/our-policies/ai-policy/', '图像完整性、使用范围与披露。', 'official-search-index');

const artDpi = dpi({byKind:{color:300,grayscale:300,lineart:1000},combinationMin:500},
  '半色调 300 dpi，组合图 500 dpi，线稿 1000 dpi。组合图需手动辨认，灰度不等于组合图。');
const springerPolicy = ai('不得使用缺乏可独立核验依据的生成图，或将生成内容冒充实测结果。保留原始材料与可复现方法，核查使用权、科学准确性并按要求披露。', ['natureVisualAi','natureAiFaq']);
const elsevierPolicy = [
  ...ai('说明图仅可辅助表达作者可核验的概念或流程，逐图核查权利与准确性，在图注和全文声明工具、版本及用法。精修不得改变科学内容。',
    ['elsevier','elsevierAiFaq'], 'conditional', {...article,contentTypes:['schematic']}),
  ...ai('数据图须直接来自可复现的底层数据和分析方法。方法部分写明工具、版本和开发者，保留原始数据并逐项核对。',
    ['elsevier'], 'conditional', {...article,contentTypes:['data']}, 'data', ['generate']),
  ...ai('不得通过生成式精修改动实验或观测数据图。请从原数据重新计算和绘图。',
    ['elsevier'], 'prohibited', {...article,contentTypes:['data']}, 'data', ['generative-refine']),
  ...ai('不得以通用生成式 AI 创建或修改原始研究影像。可复现研究方法中的例外需独立核实。',
    ['elsevier'], 'prohibited', {contentTypes:['primary']}, 'original'),
  ...ai('图形摘要不得使用通用生成式 AI 生成或重绘。专用科学插图工具的条件须另行核对。',
    ['elsevier','elsevierAiFactsheet'], 'prohibited', {purposes:['graphical_abstract']}, 'ga'),
  ...ai('封面需事先获得期刊编辑和出版方的许可，并确认完整的素材权利与署名。', ['elsevier'], 'conditional', {purposes:['cover']}, 'cover'),
];
const wileyPolicy = ai('核实示意图、数据可视化的准确性和使用权，说明 AI 工具与用法。不得用生成式 AI 增强研究照片，具体用途由编辑判断。', ['wileyAi']);
const apsPolicy = ai('实质性 AI 使用须在投稿时申报。研究用途写入方法，制图用途请在图注说明，按当期模板核对独立声明或致谢位置。作者负责准确性与授权。', [apsAi]);

/** @param {boolean} [medical] @returns {Draft[]} */
function elsevierFigures(medical = false) {
  return from([width([90,140,190]), artDpi, format(['eps','pdf','tiff','jpeg']),
    font({families:medical ? sans : [...sans,'Times New Roman','Symbol'],minPt:6}, '终稿文字建议 7 pt，避免低于 6 pt。' +
      (medical ? '优先 Arial / Helvetica。' : '可用 Arial、Helvetica、Times New Roman 或 Symbol。'))], [elsevierSizing,elsevierArt]);
}
/** @param {boolean} [angew] @returns {Draft[]} */
function wileyArtwork(angew = false) {
  return [
    ...from([width([angew ? 84 : 85,178]),
      angew ? font({families:sans,minPt:6},'优先 Arial / Helvetica，建议 7–8 pt，避免低于 6 pt。')
        : font({families:sans,minPt:8,maxPt:12},'Arial / Helvetica，图内文字参考 8–12 pt。'),
      format(['eps','pdf','tiff','png']), fileLimit('每个文件以 10 MB 为准备上限，核对投稿系统的实际限制。')], [wileyFigures]),
    ...from([dpi({byKind:{color:300,grayscale:300,lineart:600}},'彩色及灰度照片建议至少 300 dpi，线稿至少 600 dpi。')], [wileyArt], 'recommendation'),
  ];
}
/** @param {string[]} ids @param {boolean} [specific] @returns {Draft[]} */
function acsArtwork(ids, specific = false) {
  return from([
    {field:'width', value:{presets:[{label:'单栏',widthMm:83},{label:'双栏',widthMm:177.8}],
      ranges:[[0,240*25.4/72],[300*25.4/72,177.8]]}, text:'单栏不超过 240 pt，双栏 300–504 pt。83 mm 为工作预设，双栏上限 177.8 mm。'},
    dpi({byKind:{color:300,grayscale:600,lineart:1200}},'彩色 300 dpi、灰度 600 dpi、黑白线稿 1200 dpi。'),
    {...font({families:['Helvetica','Arial'],minPt:4.5},'终稿文字不小于 4.5 pt，优先 Helvetica 或 Arial。'),requirement:'recommendation'},
    {...stroke(0.5),requirement:'recommendation'},
  ],ids,specific ? 'hard' : 'recommendation');
}
const acsSpecial = [
  ...at(from([
    {field:'width', value:{max:82.55,presets:[{label:'TOC 最大宽度',widthMm:82.55}]}, text:'TOC / 摘要图最大宽度 82.55 mm。'},
    {field:'height', value:{max:44.45}, text:'TOC / 摘要图最大高度 44.45 mm。'},
  ],['acsToc'],'hard'),{...toc,purposes:['toc','graphical_abstract']}),
  ...at(from([{field:'ai', value:{blockAI:true}, requirement:'hard',
    text:'禁止使用生成式 AI 创建或重绘 TOC / 摘要图，转换格式不能解除限制。'}],[acsPolicy,'acsToc']),{purposes:['toc','graphical_abstract']}),
];
const acsRules = [
  ...ai('允许范围内的说明图须核实权利和内容，图注与致谢披露工具、版本和用途，实质使用另述方法。',
    [acsPolicy], 'conditional', {...article,contentTypes:['schematic','illustration']}),
  ...ai('不得用生成式 AI 创建或改动研究结果及呈现结果的图像。研究方法例外须提供方法和原始数据，当前生成与精修不适用。',
    [acsPolicy], 'prohibited', {...article,contentTypes:['data','primary']}, 'results'),
];
const apsFigures = from([
  width([86,178]), format(['eps','pdf'],'线图优先 EPS / PDF 矢量文件。'),
  font({minPt:8},'以最终字形高度约 2 mm 检查可读性。8 pt 是排版起点，字高与磅值不能直接等同。'),
  stroke(0.5), dpi({byKind:{color:300,grayscale:300,lineart:600}},'位图制作参考 300–600 dpi，线稿取高值。'),
], [apsStyle]);
const publishers = [
  book({id:'springer-nature-general', name:'Springer Nature 通用规范', kind:'publisher-baseline', publisher:'Springer Nature',
    subjects:['综合出版','科研制图'], guide:springerArt, summary:baseline + '不同系列的分辨率与字级有差异。', widthMm:84,
    inheritance:[inherit('natureVisualAi','集团 AI 视觉内容政策。','verified')], policy:springerPolicy,
    main:[width([84,89,129,174,180],['单栏','宽单栏','1.5 栏','双栏','宽双栏']),
      font({families:sans,minPt:5,maxPt:8},'紧凑版式参考 Arial / Helvetica 5–8 pt，部分刊物要求更大字号。'),
      stroke(0.3), {...artDpi,text:artDpi.text + '仅作工作参考，部分系列采用 600 / 1200 dpi。'},
      {field:'color',value:rgb,text:'彩色图优先用 RGB，印刷转换按分刊指南核对。'}]}),
  book({id:'elsevier-general', name:'Elsevier (ScienceDirect) 通用规范', kind:'publisher-baseline', publisher:'Elsevier',
    subjects:['综合出版','科学与工程'], guide:elsevierArt, summary:baseline, widthMm:90,
    inheritance:[inherit(elsevierLegacy,'原入口失效，改用现行图件指南。'),inherit('elsevier','Elsevier 期刊 AI 图像政策。','verified')], main:elsevierFigures(), policy:elsevierPolicy}),
  book({id:'wiley-general', name:'Wiley 通用规范', kind:'publisher-baseline', publisher:'Wiley',
    subjects:['学术出版','图件制作'], guide:wileyArt, summary:baseline, widthMm:85,
    inheritance:[inherit('wileyAi','集团 AI 指南，分刊许可另核。')], main:wileyArtwork(), policy:wileyPolicy}),
  book({id:'acs-general', name:'ACS（美国化学会）通用规范', kind:'publisher-baseline', publisher:'American Chemical Society',
    subjects:['化学','材料科学'], guide:jacsArt, summary:baseline + '正文取 JACS 与 ES&T 共有的排版条件。', widthMm:83,
    inheritance:[inherit(estArt,'两刊共同图件要求，其他刊物需复核。'),inherit(acsPolicy,'ACS 通用 AI 政策。','verified')],
    main:acsArtwork([jacsArt,estArt]), other:acsSpecial, policy:acsRules}),
  book({id:'ieee-transactions', name:'IEEE Transactions / 期刊通用', kind:'publisher-baseline', publisher:'IEEE',
    subjects:['电子工程','计算机科学','通信'], guide:ieeeArt, summary:baseline + '严格大于与至少的边界按具体模板复核。', widthMm:88.9,
    inheritance:[inherit('ieeePspb','IEEE PSPB 操作手册，图像许可需单独确认。')],
    main:[width([88.9,182],['单栏（3.5 in）','双栏（约 7.16 in）']),
      ...from([dpi({byKind:{color:300,grayscale:300,lineart:600},exclusiveMin:true},'彩色和灰度图大于 300 dpi，纯线稿大于 600 dpi。')],['ieee'],'recommendation'),
      font({families:['Helvetica','Times New Roman','Arial','Cambria','Symbol'],minPt:8,maxPt:10,embedOrOutline:true},'终稿文字参考 8–10 pt，使用常见字体并嵌入或转轮廓。'),
      format(['eps','ps','pdf','tiff','png'])],
    policy:ai('按 IEEE PSPB 与目标期刊要求在致谢说明 AI 系统、使用范围和程度。严禁伪造，披露义务不代表图像操作已获许可。',['ieeePspb','ieeeAuthorAi'],'unspecified')}),
  book({id:'aps-general', name:'APS（Physical Review 系列）通用规范', kind:'publisher-baseline', publisher:'American Physical Society',
    subjects:['物理学','物理评论'], guide:aps, summary:baseline, widthMm:86, inheritance:[inherit(apsLegacy,'原入口失效，改用现行编辑政策。'),inherit(apsAi,'APS 期刊 AI 政策。','verified')],
    main:apsFigures, policy:apsPolicy}),
  book({id:'rsc-general', name:'RSC（英国皇家化学会）通用规范', kind:'publisher-baseline', publisher:'Royal Society of Chemistry',
    subjects:['化学','化学工程'], guide:rsc, summary:baseline + '图件规格以 RSC Advances 为例。', widthMm:83,
    inheritance:[inherit(rscArtwork,'RSC Advances 图件要求，其他分刊单独确认。'),inherit(rscAi,'RSC 作者责任与图像许可。','verified')],
    main:[...from([width([83,171]),dpi({min:600},'位图建议至少 600 dpi。'),
      format(['tiff','eps','pdf'],'优先 TIFF，EPS 或 PDF 在终稿制作时可能转换为 TIFF。')],[rscArtwork],'recommendation'),
      font({families:sans,minPt:7},'Arial / Helvetica，终稿字号以约 7 pt 为参考。')],
    policy:ai('须确认工具使用获许可的训练数据且输出可供商业出版。投稿信声明用途，在方法或图注说明，并在致谢中列出工具及版本。',[rscAi])}),
  book({id:'mdpi-general', name:'MDPI 通用规范', kind:'publisher-baseline', publisher:'MDPI',
    subjects:['综合出版','开放获取'], guide:mdpi, summary:baseline, widthMm:85, inheritance:[inherit(mdpiGa,'图形摘要取分刊示例，提交前确认目标刊要求。')],
    main:[width([85,130,170]), {...dpi({min:600},'建议至少 600 dpi。300 dpi 是部分期刊的最低参考值，不能当作集团统一门槛。'),requirement:'recommendation'},
      {...format(['tiff','png','jpeg']),requirement:'recommendation'}, {field:'color',value:{...rgb,depth:'uchar'},text:'建议用 8-bit RGB 位图，按目标刊核对色深。'}],
    other:at(from([{field:'pixelDimensions',value:{width:1100,height:560,minimum:true},text:'图形摘要参考下限 560 × 1100 px（高 × 宽），分刊另有规定时从其规定。'}],[mdpiGa],'recommendation'),ga),
    policy:ai('透明披露生成式 AI 的工具、用途和使用范围，由作者核实图件内容及权利。',[mdpiAi])}),
  book({id:'taylor-francis-general', name:'Taylor & Francis 通用规范', kind:'publisher-baseline', publisher:'Taylor & Francis',
    subjects:['学术出版','人文与科学'], guide:tfArt, summary:baseline, widthMm:80, inheritance:[inherit(tfLegacy,'原入口失效，改用电子图件指南。')],
    main:[width([80,168]),font({families:[...sans,'Times New Roman']},'优先 Arial、Helvetica 或 Times New Roman。'),format(['eps','ps','tiff','jpeg']),
      ...from([dpi({byKind:{color:300,grayscale:600,lineart:1200},combinationMin:600},'彩色照片 300 dpi，灰度与组合图 600 dpi，线稿 1200 dpi。'),stroke(0.3)],[tfArt],'recommendation')],
    policy:ai('不得利用 AI 伪造或篡改图像，须披露工具和使用过程。制作前核对图像类别和期刊许可。',[tfAi])}),
];

// C. Journal-specific instructions stay separate from family references.
const science = source('science', 'Science · Initial manuscript', 'https://www.science.org/content/page/instructions-preparing-initial-manuscript', '初投分辨率、常用栏宽、字体及面板标号。');
const scienceAi = portal('scienceAi', 'Science · Editorial policies', 'https://www.science.org/content/page/science-journals-editorial-policies');
const cell = portal('cellMain', 'Cell · Information for authors', 'https://www.cell.com/cell/authors');
const pnas = source('pnas', 'PNAS · Submitting your manuscript', 'https://www.pnas.org/author-center/submitting-your-manuscript', '矢量文件、照片、带字位图和线稿的分辨率。');
const lancet = portal('lancet', 'The Lancet · Information for authors', 'https://www.thelancet.com/pb/assets/raw/Lancet/authors/tl-info-for-authors.pdf');
const nejm = portal('nejm', 'NEJM · New manuscripts', 'https://www.nejm.org/author-center/new-manuscripts');
const nejmSubmission = source('nejmSubmission','NEJM · New Manuscripts','https://www.nejm.org/page/author-center/manuscript-submission',
  'Tables、Figures and Multimedia。原著图表总数、可编辑矢量图、影像改动披露及生成式 AI 限制。','official-search-index');
const nejmPolicy = source('nejmPolicy','NEJM · Editorial Policies','https://www.nejm.org/page/about-nejm/editorial-policies',
  'Author Use of AI-Assisted Technologies。投稿信与稿件双重披露。','official-search-index');
const nejmArt = source('nejmArt','NEJM · Technical Guidelines for Figures','https://www.nejm.org/pb-assets/pdfs/Technical-Guidelines-for-Figures-1511366945697.pdf',
  '旧版技术指南，含可编辑矢量 PDF。当前文件格式以投稿系统为准。','official-search-index');
const icmje = source('icmje', 'ICMJE · AI use by authors', 'https://icmje.org/recommendations/browse/artificial-intelligence/ai-use-by-authors.html', '医学期刊作者披露建议，不单独授予图像生成许可。', 'official-search-index');
const jama = source('jama', 'JAMA · Instructions for authors', 'https://jamanetwork.com/journals/jama/pages/instructions-for-authors', '分类图件技术条件与临床图像 AI 限制。');
const bmj = source('bmj', 'BMJ · Formatting your paper', 'https://authors.bmj.com/writing-and-formatting/formatting-your-paper/', '图像类别、文件格式、分辨率和图层。');
const bmjAi = source('bmjAi', 'The BMJ · AI use', 'https://www.bmj.com/content/ai-use', '适用于图、表及其他媒体的 AI 披露与编辑审查。', 'official-search-index');
const angewandte = source('angewandte', 'Angewandte Chemie · Notice to authors', 'https://onlinelibrary.wiley.com/page/journal/15213773/homepage/notice-to-authors', '目录图的最大外框和字号。');
const advanced = portal('advanced', 'Advanced Materials · For authors', 'https://onlinelibrary.wiley.com/page/journal/15214095/homepage/2089_forauthors.html');
const advancedGuide = source('advancedGuide', 'Advanced Materials · Author guidelines', 'https://advanced.onlinelibrary.wiley.com/hub/journal/15214095/author-guidelines', '目录图的两种版式及位图像素宽度。', 'official-search-index');
const prl = source('prl', 'Physical Review Letters · Authors', 'https://journals.aps.org/prl/authors', 'PRL 作者入口。按稿型核对图件要求。');

const medicalWidth = width([85,175]);
/** @param {number} max @returns {Draft} */
function height(max) { return {field:'height',value:{max},text:'版面限高参考 ' + max + ' mm，请为图注留出空间。'}; }
/** @param {string} id @param {string} name @param {string} url @param {string[]} subjects */
function natureJournal(id, name, url, subjects) {
  const communications = id === 'nature-communications';
  const guide = portal(id, name + ' · Submission guidelines', url);
  return book({id, name, subjects, guide, kind:'journal', publisher:'Nature Portfolio', publisherGroup:'Springer Nature',
    summary:'参考 Nature Portfolio 图件指南。分刊版心与图件类别需单独核对，主刊要求不自动适用。', widthMm:89,
    inheritance:[inherit('natureSpecs','集团图件工作参考，核对本刊终稿通知。'), inherit('natureVisualAi','集团 AI 视觉政策，另核分刊例外。')],
    main:[width(communications ? [89,120,183] : [89,183]),height(communications ? 247 : 170),
      ...from([font({families:sans,minPt:5,maxPt:7,panelLabelPt:8},'Arial / Helvetica 5–7 pt，按最终印刷尺寸检查。'),
        {field:'panels',value:{case:'lower',bold:true,labelPt:8,format:'plain'},text:'子图用小写粗体 a、b、c，参考 8 pt。'},
        stroke(0.25,1), dpi({min:300},'正文照片制作以 300 dpi 为起点，按本刊要求复核。'),
        {field:'color',value:rgb,text:'彩色图用 RGB。'}],['natureSpecs','naturePanels'])],
    other:communications ? [] : at(from([
      fileLimit('若属于 Extended Data，参考每个文件不超过 10 MB。普通补充材料需另核。'),
      ...(id === 'nature-medicine' ? [dpi({extendedDataMax:300},'仅对 Extended Data 位图参考最高 300 dpi，不套用到普通补充材料。')] : []),
    ],['natureExtended']),extended), policy:springerPolicy});
}
/** @param {string} id @param {string} name @param {string} code @param {string} guide @param {string[]} subjects */
function acsJournal(id, name, code, guide, subjects) {
  const link = portal(id, name + ' · 投稿入口', 'https://publish.acs.org/publish/author_guidelines?coden=' + code);
  return book({id, name, subjects, kind:'journal', publisher:'American Chemical Society', publisherGroup:'ACS', guide,
    summary:'按本刊作者指南区分单栏和双栏，TOC / 摘要图另有尺寸与 AI 限制。', widthMm:83,
    inheritance:[inherit(link,'旧版作者入口，正文以 ACS Researcher Resources 本刊页面为准。'),
      inherit('acsToc','ACS 目录与摘要图指南。','verified'),inherit(acsPolicy,'ACS 作者 AI 政策。','verified')],
    main:acsArtwork([guide],true), other:acsSpecial, policy:acsRules});
}
/** @param {boolean} isAngew */
function wileyJournal(isAngew) {
  const tocGuide = isAngew ? angewandte : advancedGuide;
  return book({id:isAngew ? 'angewandte-chemie' : 'advanced-materials', name:isAngew ? 'Angewandte Chemie Int. Ed.' : 'Advanced Materials',
    kind:'journal', publisher:'Wiley-VCH', publisherGroup:'Wiley', subjects:isAngew ? ['化学','分子科学'] : ['材料科学','纳米技术'],
    guide:isAngew ? angewandte : advanced, widthMm:isAngew ? 84 : 85, summary:'正文参考 Wiley 制图指南，目录图按本刊另列。请核对稿件类型与最新模板。',
    inheritance:[inherit(wileyArt,'Wiley 图件制作建议。'),inherit('wileyAi','集团 AI 指南，分刊例外另核。')],
    main:wileyArtwork(isAngew), other:at(from([
      width([55,110],['竖式','横式']),
      {field:'dimensions', value:{pairs:[[55,50],[110,20]],pixelWidths:isAngew ? [] : [650,1300]},
        requirement:isAngew ? 'manual' : 'recommendation', text:isAngew
          ? 'TOC 工作预设 55 × 50 或 110 × 20 mm。官方最大外框分别为 55 × 50 或 115 × 25 mm。请复核 6–7 pt 的最低字级。'
          : 'TOC 可选 55 × 50 或 110 × 20 mm，位图宽度分别为 650 或 1300 px。'},
    ],[tocGuide]),toc), policy:wileyPolicy});
}
const journals = [
  book({id:'science', name:'Science', kind:'journal', publisher:'AAAS', subjects:['综合科学','自然科学'], guide:science,
    summary:'初投稿按常用三栏版心排版。高分辨率终稿与 AI 图像的编辑许可须另核。', widthMm:57,
    inheritance:[inherit(scienceAi,'编辑政策页的现行例外和书面许可条件需复核。')],
    main:[{...width([57,121,184],['一栏','两栏','三栏']),requirement:'recommendation'},
      {...font({families:['Helvetica','Arial'],minPt:5,preferSansSerif:true},'优先 Helvetica 等无衬线字体，可参考 Arial。缩版后约 7 pt，不小于 5 pt。'),requirement:'recommendation'},
      {field:'panels',value:{case:'upper',bold:true,labelPt:10},text:'多面板采用大写粗体 A、B、C，终稿参考 10 pt。',requirement:'recommendation'},
      stroke(0.5),dpi({byKind:{color:300,grayscale:300,lineart:1200}},'制作参考：照片至少 300 dpi，线稿至少 1200 dpi。终稿另核。'),
      format(['ai','eps','pdf','tiff'])],
    other:[{...dpi({min:300},'初稿建议按 300 dpi 准备以控制文件大小。'), key:'initial-dpi',requirement:'recommendation',applicability:{stages:['initial'],purposes:['main']}}],
    policy:ai('生成式 AI 图像须事先取得编辑书面许可，未获许可请勿使用。不得生成或修改原始科研图像，授权范围与披露要求须逐案确认。',[scienceAi],'conditional',{})}),
  book({id:'cell', name:'Cell', kind:'journal', publisher:'Cell Press', publisherGroup:'Elsevier', subjects:['细胞生物学','生命科学'], guide:cell,
    summary:'Cell 主刊工作参考。沿用 Cell Press 通用制图及 Elsevier 图像政策，单独核对主刊的稿型与编辑例外。', widthMm:85,
    inheritance:[inherit('cellFigures','Cell Press 图件制作指南。'),inherit('cellGaVersioned','Cell Press 图形摘要指南。'),inherit('cellElsevier','Elsevier AI 图像政策。')],
    main:from([width([85,114,174]), font({families:['Arial'],minPt:6,maxPt:8,panelLabelPt:12},'Arial 6–8 pt，图内文字保持一致。'),
      {field:'panels',value:{case:'upper',bold:true,labelPt:12},text:'大写面板 A、B、C，12 pt 粗体。'},stroke(0.5,1.5),
      dpi({byKind:{color:300,grayscale:300,lineart:1000},binaryMin:500},'彩色/灰度 300 ppi，二值黑白 500 ppi，纯线稿 1000 ppi。黑白类型须人工确认。'),
      format(['tiff','pdf'])],['cellFigures'],'recommendation'),
    other:at(from([{field:'pixelDimensions',value:{width:1200,height:1200},text:'图形摘要按 1200 × 1200 px 正方形准备。'},
      {...font({families:['Arial'],minPt:8,maxPt:12},'图形摘要用 Arial 8–12 pt。'),key:'ga-font'},
      {...format(['tiff','pdf']),key:'ga-format'}],['cellGaVersioned'],'recommendation'),ga), policy:elsevierPolicy}),
  book({id:'pnas', name:'PNAS', kind:'journal', publisher:'National Academy of Sciences', subjects:['综合科学','跨学科研究'],
    summary:'优先提交可缩放矢量图。区分照片、带字位图与纯线稿，版心及文件大小按稿型复核。', guide:pnas, widthMm:87, inheritance:[],
    main:[width([87,114,178]), height(225), font({families:sans,minPt:6,maxPt:12},'Arial / Helvetica，终稿 6–12 pt。'),
      {field:'panels',value:{case:'upper'},text:'各面板用大写字母 A、B、C 标示。'},
      {...dpi({byKind:{color:300,grayscale:300,lineart:1000},combinationMin:600},'无字照片 300 dpi，带字位图 600–900 dpi，纯线稿 1000–1200 dpi。'),requirement:'recommendation'},
      fileLimit('按每幅图 10 MB 以内准备，核对当期系统上限。'),format(['tiff','eps','pdf'])]}),
  book({id:'lancet', name:'The Lancet', kind:'journal', publisher:'The Lancet', publisherGroup:'Elsevier', subjects:['医学','临床研究'], guide:lancet,
    summary:'正文图暂按 Elsevier 基线准备。另核本刊编辑重绘、病患隐私和授权要求。', widthMm:90,
    inheritance:[inherit(elsevierSizing,'集团图件基线，适用性须核对。'),inherit('elsevier','Elsevier 集团图像政策。')],
    main:elsevierFigures(true), policy:elsevierPolicy}),
  book({id:'nejm', name:'NEJM', kind:'journal', publisher:'Massachusetts Medical Society', subjects:['临床医学','循证医学'], guide:nejmSubmission,
    summary:'New England Journal of Medicine。原著通常合计不超过 5 幅图表，其他稿型另核。版宽和照片分辨率为工作预设。', widthMm:85,
    inheritance:[inherit(nejm,'另一作者入口，正文以 New Manuscripts 页为准。'),inherit(icmje,'NEJM 采用 ICMJE 作者披露政策。','verified')],
    main:[medicalWidth,{...format(['ai','eps','pdf','svg','jpeg','png','tiff'],'数据图用可编辑 AI、EPS 或 SVG。旧指南也列可编辑 PDF，照片以 JPG 或 TIFF 准备，PNG 另核。'),
        sourceIds:[nejmSubmission,nejmArt]},dpi({min:300},'照片按最终尺寸至少 300 ppi 准备，核实终稿通知。')],
    other:[{...layout('原著通常限 5 幅图表合计。医学插图优先提交草图和清晰图注，由期刊插画师协作定稿。'),
      applicability:{purposes:['main']},requirement:'recommendation'}],
    policy:[
      ...ai('不得用生成式 AI 创建或更改科研与医学影像的视觉内容。保留未处理原件，注明所有调整和所用工具。',
        [nejmSubmission,nejmPolicy],'prohibited',{contentTypes:['primary']},'original'),
      ...ai('不得以生成式 AI 创建或篡改科研与医学影像。投稿信与稿件均应披露所用 AI 工具和生成内容。按 ICMJE 要求核对来源、患者同意及匿名化。',
        [nejmSubmission,nejmPolicy,icmje],'conditional',{...article,contentTypes:['data','schematic','illustration']}),
    ]}),
  book({id:'jama', name:'JAMA', kind:'journal', publisher:'American Medical Association', subjects:['医学','临床研究'], guide:jama, widthMm:85,
    summary:'按图像类别提交出版质量文件，临床影像与临床插图另有 AI 限制。', inheritance:[],
    main:[medicalWidth,{...dpi({byKind:{color:350,grayscale:350,lineart:600}},'照片与插图至少 350 ppi，线稿至少 600 ppi。'),requirement:'hard'},
      format(['ai','eps','pdf','tiff','jpeg'])],
    policy:[...ai('禁止生成或修改临床影像和临床插图。正式研究设计或方法中的例外须完整披露，并说明图注与许可，当前流程不处理该例外。',
      [jama],'prohibited',{contentTypes:['primary','illustration']},'clinical'),
      ...ai('临床插图不得通过通用 AI 创建或修改。其他类型须核对研究设计，在方法、图注及致谢中说明用途和使用权。',[jama],'conditional',{...article,contentTypes:['schematic','data']})]}),
  book({id:'bmj', name:'The BMJ', kind:'journal', publisher:'BMJ', subjects:['医学','临床实践','公共卫生'], guide:bmj, widthMm:85,
    summary:'按图件类别准备，核对临床资料匿名化、授权及编辑要求。', inheritance:[inherit(bmjAi,'本刊 AI 透明度要求。','verified')],
    main:[medicalWidth,{...dpi({byKind:{color:300,grayscale:300,lineart:1200}},'照片最低 300 dpi，线稿最低 1200 dpi。'),requirement:'hard'},
      format(['tiff','eps','jpeg','pdf'],'TIFF 平铺成单层、单页。也可用 EPS、JPEG 或 PDF，按类型核对字体。')],
    policy:ai('声明 AI 工具名称、使用原因与具体方式，编辑评估是否适用。影像增强须保留记录并在图注说明。',[bmjAi,bmj])}),
  natureJournal('nature-communications','Nature Communications','https://www.nature.com/ncomms/submit/submission-guidelines',['综合科学','跨学科研究']),
  natureJournal('nature-medicine','Nature Medicine','https://www.nature.com/nm/submission-guidelines',['医学','转化医学']),
  natureJournal('nature-methods','Nature Methods','https://www.nature.com/nmeth/submission-guidelines',['生命科学','实验方法']),
  acsJournal('jacs','JACS','jacsat',jacsArt,['化学','分子科学']),
  wileyJournal(true), wileyJournal(false),
  book({id:'prl', name:'Physical Review Letters (PRL)', kind:'journal', publisher:'American Physical Society', publisherGroup:'APS',
    subjects:['物理学','物理快报'], guide:prl, summary:'参考 APS 排印指南，按 PRL 篇幅和当期版面核对实际字高。', widthMm:86,
    inheritance:[inherit(apsStyle,'Physical Review 通用排版参考。'),inherit(apsAi,'APS 期刊 AI 政策。','verified')],
    main:apsFigures, policy:apsPolicy}),
  acsJournal('est','Environmental Science & Technology (ES&T)','esthag',estArt,['环境科学','环境化学']),
];

// D. Venue/year references, not a rule inferred for a future conference.
const cvpr = source('cvpr', 'CVPR 2025 · Author guidelines', 'https://cvpr.thecvf.com/Conferences/2025/AuthorGuidelines', 'CVPR 2025 投稿模板。ICCV 和其他届次需另核。');
const neurips = source('neurips', 'NeurIPS 2025 · Call for papers', 'https://neurips.cc/Conferences/2025/CallForPapers', '当届征稿与格式入口。');
const neuripsAi = source('neuripsAi', 'NeurIPS 2025 · LLM policy', 'https://neurips.cc/Conferences/2025/LLM', '方法披露和作者责任。', 'official-search-index');
const icml = source('icml', 'ICML 2025 · Author instructions', 'https://icml.cc/Conferences/2025/AuthorInstructions', '矢量图建议与当届 Type 3 检查说明。');
const icmlStyle = source('icmlStyle', 'ICML 2025 · Example paper', 'https://media.icml.cc/Conferences/ICML2025/Styles/example_paper.pdf', '插图、标题和图注的排版。', 'official-search-index');
const iclr = source('iclr', 'ICLR 2025 · Author guide', 'https://iclr.cc/Conferences/2025/AuthorGuide', '2025 年会议作者指南。');
const iclrAi = source('iclrAi', 'ICLR 2026 · LLM policy', 'https://iclr.cc/FAQ/LLM', '2026 届 LLM 披露要求，不能追溯套用到其他年份。', 'official-search-index');
const acl = source('acl', 'ACLPUB · Paper formatting guidelines', 'https://acl-org.github.io/ACLPUB/formatting.html', 'ACL 出版格式与版心，另核 ARR 和会议要求。');
const arr = source('arr', 'ACL Rolling Review · Call for papers', 'https://aclrollingreview.org/cfp', 'ARR 投稿要求和生成式 AI 政策入口。', 'official-search-index');
const aaai = source('aaai', 'AAAI-25', 'https://aaai.org/conference/aaai/aaai-25/', 'AAAI 2025 会议入口。');
const aaaiSubmission = source('aaaiSubmission', 'AAAI-25 · Submission instructions', 'https://aaai.org/conference/aaai/aaai-25/submission-instructions/', '当届稿件模板与提交要求。', 'official-search-index');
const acm = portal('acm', 'ACM · Author submissions', 'https://www.acm.org/publications/authors/submissions');
const acmAi = portal('acmAi', 'ACM · Policy on authorship', 'https://www.acm.org/publications/policies/new-acm-policy-on-authorship');
const chiPapers = source('chiPapers','CHI 2026 · Papers','https://chi2026.acm.org/authors/papers/',
  '论文送审稿单栏，超出文字编辑范围的 LLM 生成文本需标注。图像模型使用条件须另核。');
const chiFormats = source('chiFormats','CHI 2026 · Publication Formats','https://chi2026.acm.org/chi-publication-formats/',
  'TAPS 出版流程和 SIGCONF 终稿双栏。工作尺寸不代表官方数值。');
const venue = '会议版式参考。提交前请核对当届官方模板、匿名审稿和终稿要求。';
const pdf = format(['pdf'],'优先使用嵌入字体的矢量 PDF 图件。');
/** @param {Omit<Entry,'kind'|'summary'|'inheritance'> & {note:string,inheritance?:Book['inheritance']}} entry */
function conference({note,...entry}) {
  return book({...entry,kind:'conference',summary:venue + note,inheritance:entry.inheritance ?? []});
}
const conferences = [
  conference({id:'cvpr',name:'CVPR / ICCV',publisher:'CVF / IEEE',subjects:['计算机视觉','图像识别'],guide:cvpr,widthMm:82.5,
    note:'取 CVPR 2025 为示例，ICCV 独立核对。',main:[width([82.5,175]),vector,raster300,readable]}),
  conference({id:'neurips',name:'NeurIPS',publisher:'NeurIPS',subjects:['机器学习','神经信息处理'],guide:neurips,widthMm:140,
    note:'以 2025 年单栏稿为示例。',main:[width([140],['单栏版心']),pdf,raster300,readable],
    policy:ai('按当届政策披露方法中的 AI 使用。2025 届区分研究方法与文字校对，作者须对图像和结果负责。',[neuripsAi],'unspecified')}),
  conference({id:'icml',name:'ICML',publisher:'International Machine Learning Society',subjects:['机器学习','统计学习'],guide:icml,widthMm:82.5,
    note:'ICML 2025 明确不检查 Type 3 字体，勿将避用建议视为该届禁令。',
    main:[width([82.5,171.5]),{...vector,requirement:'recommendation'},readable,
      layout('嵌入字体并尽量避免 Type 3，按当届终稿检查器确认。'),
      {field:'labels',value:null,text:'图题置于图下，不在图内重复标题。标明坐标轴和曲线含义。',sourceIds:[icmlStyle],requirement:'recommendation'}]}),
  conference({id:'iclr',name:'ICLR',publisher:'ICLR',subjects:['表征学习','深度学习'],guide:iclr,widthMm:140,
    note:'版式举例来自 2025，LLM 披露条款另引 2026 届。',main:[width([140],['单栏版心']),pdf,raster300,readable],
    policy:ai('ICLR 2026 要求披露 LLM 使用。图像模型的适用范围及当届要求须另核。',[iclrAi],'unspecified')}),
  conference({id:'acl',name:'ACL / EMNLP (ARR)',publisher:'Association for Computational Linguistics',subjects:['自然语言处理','计算语言学'],guide:acl,widthMm:77,
    note:'A4 双栏，另核 ARR 评审与目标会议规定。',main:[width([77,160]),pdf,readable],
    policy:ai('遵循 ACL 出版伦理和 ARR 规则，核对 AI 辅助的披露、原创性与责任声明。',[arr],'unspecified')}),
  conference({id:'aaai',name:'AAAI',publisher:'AAAI',subjects:['人工智能','推理与规划'],guide:aaai,widthMm:83.8,
    note:'按 AAAI-25 模板举例。',inheritance:[inherit(aaaiSubmission,'当届会议作者说明。','verified')],
    main:from([width([83.8,177]),pdf,readable,layout('避免 Type 3 字体和过度缩字，核对当届 PDF 检查器的禁用项。')],[aaaiSubmission])}),
  conference({id:'acm-chi',name:'ACM CHI / SIGCONF',publisher:'ACM',subjects:['人机交互','计算机科学'],guide:chiFormats,widthMm:84.5,
    note:'CHI 2026 论文送审用单栏，TAPS 终稿为双栏。下列宽度仅供 SIGCONF 终稿排版。',
    inheritance:[inherit(acm,'ACM 通用投稿入口，按所属会议核对。'),inherit(acmAi,'ACM 署名与 AI 披露政策需对照当届会议。')],
    main:[width([84.5,177.8]),dpi({byKind:{color:300,grayscale:300,lineart:600}},'照片参考 300 dpi，线稿参考 600 dpi。'),
      stroke(0.5),font({embedOrOutline:true},'嵌入图内字体，核对生成的出版版本。'),accessible],
    policy:ai('按 ACM 及会议要求披露工具与用途。CHI 2026 要求在送审稿中标注超出文字编辑范畴的 LLM 生成文本，图像使用条件需另核。',[chiPapers,acmAi],'unspecified')}),
];

// E. An official landing page alone is not evidence for numeric requirements.
const bulletin = portal('csb', '科学通报 · 作者入口', 'https://www.sciengine.com/CSB/guideForAuthors');
const bulletinGuide = source('csbGuide', '《科学通报》2025 投稿指南', 'https://files.sciengine.com/gridfs/1913125004271157248/2025-%E7%A7%91%E5%AD%A6%E9%80%9A%E6%8A%A5-%E6%8A%95%E7%A8%BF%E6%8C%87%E5%8D%97.pdf', '图表、分图标记与图件格式，2025 版。', 'official-pdf');
const sinica = portal('sinica', '中国科学 · 分刊入口', 'https://www.sciengine.com/');
const sinicaPhysics = source('sinicaPhysics','中国科学 · 物理学 力学 天文学投稿须知','https://files.sciengine.com/gridfs/5dd355836b529d6823f12207/%E4%BD%9C%E8%80%85%E9%A1%BB%E7%9F%A5.pdf',
  '分刊版面示例。该刊半栏 65 mm、通栏不超过 140 mm、图件至少 600 dpi，不能套用为全系列统一规格。','official-search-index');
const cjc = source('cjc', '计算机学报 · 投稿与模板', 'http://cjc.ict.ac.cn/', '稿件模板下载入口。');
const cjcWord = source('cjcWord', '计算机学报 · 官方 Word 模板', 'http://cjc.ict.ac.cn/wltg/new/submit/CJC-Templet_Word2003.doc',
  '正文第 7、8、11、12 条及图例。图内字级和栏宽为另行设置的工作预设。','official-document');
const jos = source('jos', '软件学报', 'https://www.jos.org.cn/', '编辑部网站。');
const josGuide = source('josGuide', '软件学报 · 投稿指南', 'https://www.jos.org.cn/jos/site/menu/20210909102616001?id=20210909102616001',
  '投稿要求第 2 条，强调清晰度、图序、图题和图注。未指定本条目中的栏宽与分辨率。');
const nationalMedical = portal('nationalMedical', '中华医学会系列期刊 · 医学期刊平台', 'https://www.yiigle.com/');
const nmjc = source('nmjc','中华医学杂志 · 作者中心','https://www.nmjc.net.cn/Author/',
  '本刊稿约和在线投稿入口，详细稿约需登录核对。','official-entry');
const cmaAi = source('cmaAi','中华医学会杂志社 · 论文写作和评审中使用生成式人工智能的规定','https://cs.medjournals.cn/cn/zhzlzz/notice/181449',
  '第一部分第 4 条及第三部分，区分辅助制图、研究数据及图像和作者披露责任。系列期刊共用规定。');
const cmaFigures = source('cmaFigures','中华核医学与分子影像杂志 · 图表要求示例','https://chinanm.cma.org.cn/attach/0/ac82fc1ac4e34d7181b8817f1b3ab508.pdf',
  '同系列期刊的标本标记与病理照片示例，不能代替中华医学杂志当期稿约。','official-search-index');
const cmaTables = source('cmaTables','中国小儿急救医学 · 杂志稿约示例','https://cs.medjournals.cn/cn/news/178180',
  '同系列期刊第 2.5、2.10 节，统计学符号与三横线表。','official-page');
const erj = source('erj', '经济研究 · 原入口', 'http://www.erj.cn/', '核查时连接被拒绝。','unverified-connection','请改用在线投审稿系统确认现行稿约。');
const erjSubmission = source('erjSubmission','经济研究 · 在线投审稿系统','https://erj.ajcass.com/','投稿入口，排版细则未获完整核实。','official-entry');
const management = source('management', '管理世界 · HTTPS 入口', 'https://www.mwm.net.cn/', '核查时证书与域名不匹配。','unverified-connection','本条规范取自杂志社公开格式页。');
const managementFormat = source('managementFormat','管理世界 · 投稿格式与要求','http://www.mwm.net.cn/Web/Format',
  '投稿格式第（二）、（五）、（六）节，分别说明匿名范围、图形与表格格式。公开页面仅用于查阅。');
const cnPending = '工作预设供排版参考。尚未核实完整图件条款，投稿前按编辑部当期稿约和样稿复核。';
const cnWidth = width([80,165],['单栏','通栏']);
const economicsWidth = width([135,75],['单栏','半栏']);
/** @type {Draft} */
const monochrome = {field:'color',value:{achromatic:true},text:'图片使用黑白图。用不同线型和标记区分系列，确保打印可辨。',requirement:'hard'};
const domestic = [
  book({id:'chinese-science-bulletin',name:'科学通报',publisher:'中国科学杂志社',kind:'journal',subjects:['综合科学','自然科学'],
    guide:bulletinGuide,summary:'按 2025 投稿指南整理，提交前核对最新版本。串文图和通栏图各有宽度范围。',widthMm:70,
    inheritance:[inherit(bulletin,'在线作者入口的最新版本待复核。')],
    main:[{field:'width',value:{ranges:[[30,70],[100,170]],presets:[{label:'半栏',widthMm:70},{label:'通栏',widthMm:140},{label:'最大通栏',widthMm:170}]},
      text:'一般串文图宽 30–70 mm，通栏 100–170 mm。常用 70 mm 或 140–170 mm。',requirement:'recommendation'},
      {...font({families:['幼圆','Arial'],minPt:7,maxPt:7},'汉字幼圆，英文 Arial，统一用黑色 7 pt。'),requirement:'hard'},
      {...dpi({min:500,max:600},'图件按 500–600 dpi 准备。'),requirement:'recommendation'},
      {...format(['tiff','png','jpeg'],'可用 TIFF、PNG、JPG 等，每幅图单独保存为一个文件。'),requirement:'recommendation'},
      {field:'panels',value:{case:'lower',format:'parens'},text:'分图用小写 (a)、(b) 依次标记。',requirement:'recommendation'},
      layout('图题、表题中英文对照，图表内用中文。表格采用三线表。')]}),
  book({id:'scientia-sinica',name:'中国科学（系列）',publisher:'中国科学杂志社',kind:'journal',subjects:['自然科学','跨学科研究'],
    guide:sinica,summary:'系列工作预设须按分刊调整。例如物理学、力学、天文学分刊采用半栏 65 mm、通栏不超过 140 mm、分辨率至少 600 dpi。',widthMm:75,status:'pending',
    inheritance:[inherit(sinicaPhysics,'仅用于说明系列内不同刊物存在版式差异。')],
    main:[width([75,150,170],['半栏','通栏','宽通栏']),format(['ai','eps','pdf'],'矢量图优先 AI、EPS 或 PDF。'),
      dpi({byKind:{color:300,grayscale:300,lineart:600}},'位图工作预设 300–600 dpi，线稿取高值，分刊另核。'),
      {...font({minPt:7,maxPt:7},'以物理学、力学、天文学分刊的 7 pt 为示例。'),sourceIds:[sinicaPhysics]}]}),
  book({id:'chinese-journal-of-computers',name:'计算机学报',publisher:'计算机学报编辑部',kind:'journal',subjects:['计算机科学','算法'],
    guide:cjcWord,summary:'模板要求黑白矢量图。图注用小五号，图内 8 pt、栏宽及位图分辨率仅作工作参考。',widthMm:80,
    inheritance:[inherit(cjc,'编辑部公开稿件模板。','verified')],
    main:[cnWidth,vector,raster300,font({minPt:8,embedOrOutline:true},'嵌入字体，图中文字建议不小于 8 pt。'),monochrome,
      {field:'vector',value:null,text:'使用矢量图，正文中先引用后放图。',requirement:'hard'},
      {field:'labels',value:null,text:'图例和坐标说明用中文或量符号，坐标轴标出名称与刻度。变量斜体，各子图需有说明。',requirement:'hard'}]}),
  book({id:'journal-of-software',name:'软件学报',publisher:'软件学报编辑部',kind:'journal',subjects:['软件工程','计算机科学'],
    guide:josGuide,summary:'投稿指南要求插图清晰并附图序、图题和图注。版面和字形细节按当期模板核实。',widthMm:80,
    inheritance:[inherit(jos,'编辑部投稿指南。','verified')],
    main:[cnWidth,raster300,format(['pdf','eps'],'优先保留图中文字可编辑的矢量源文件。'),
      {field:'labels',value:null,text:'插图与图中文字须清晰，并列出图序、图题及图注。',requirement:'hard'},
      layout('使用中文图题和图注。变量斜体，矩阵用黑斜体。')]}),
  book({id:'national-medical-journal-of-china',name:'中华医学杂志（中华医学会系列）',publisher:'中华医学会杂志社',kind:'journal',subjects:['临床医学','病理学'],
    guide:nmjc,summary:'AI 条款取自中华医学会杂志社。图表细节参考同系列期刊，栏宽、分辨率和稿型按本刊当期稿约复核。',widthMm:80,
    inheritance:[inherit(nationalMedical,'医学期刊平台入口。'),inherit(cmaAi,'杂志社有关生成式人工智能的规定。','verified'),
      inherit(cmaFigures,'系列刊图件示例。'),inherit(cmaTables,'系列刊表格与符号示例。')],
    main:[cnWidth,dpi({byKind:{color:300,grayscale:300,lineart:600}},'照片至少 300 dpi，线稿至少 600 dpi 作为工作参考。'),
      {...layout('病理图注明染色方法与放大倍数，标本图带标尺。三线表与斜体统计学符号按目标刊核对。'),sourceIds:[cmaFigures,cmaTables]}],
    policy:[
      ...ai('禁止用生成式 AI 创建、改变或操纵研究数据、过程与结果，包括数据图、病理照片、影像图及森林图。',
        [cmaAi],'prohibited',{contentTypes:['primary','data']},'results'),
      ...ai('可辅助选择图表类型，不得代造研究过程或结果。在方法部分或正文后、参考文献前披露 AI 工具名称、版本、使用时间、过程与人工审查情况。',
        [cmaAi],'conditional',{...article,contentTypes:['schematic','illustration']}),
    ]}),
  book({id:'economic-research-journal',name:'经济研究',publisher:'经济研究编辑部',kind:'journal',subjects:['经济学','计量经济学'],
    guide:erjSubmission,summary:cnPending,widthMm:135,status:'pending',inheritance:[inherit(erj,'原入口未能连通，改用在线投审稿系统。')],
    main:[economicsWidth,font({families:['宋体','Times New Roman']},'中文宋体，西文 Times New Roman。'),
      layout('用不同线型和标记区分系列，确保黑白印刷可辨。'),{field:'labels',value:null,text:'图题置下，表题置上。三线表不加竖线或阴影。'}]}),
  book({id:'management-world',name:'管理世界',publisher:'管理世界杂志社',kind:'journal',subjects:['管理学','经济学'],
    guide:managementFormat,summary:'正文匿名，稿件首页按编辑部要求提供署名。图用黑白，栏宽为工作预设。',widthMm:135,
    inheritance:[inherit(management,'HTTPS 入口核验失败，另据公开投稿格式页核对。')],
    main:[economicsWidth,monochrome,{...dpi({min:600},'黑白图片应达到 600 dpi。'),requirement:'hard'},
      {...font({families:['书宋']},'图形区用书宋，字号建议按原文“8–10 号字”核对，不换算成 pt。'),requirement:'hard'},
      {field:'labels',value:null,text:'图题居中置下，图注及来源左对齐。表题置上，按刊方简明型表格示例排版，变量斜体。',requirement:'hard'},
      {...layout('图外不加边框，图区不用阴影和底色，标识用空心白底。'),requirement:'hard'},
      {field:'packaging',value:null,text:'排版可从三线表、宋体与 Times New Roman 起步，图形区以刊方书宋要求为准。'}],
    other:[{field:'integrity',value:null,requirement:'hard',applicability:{stages:['initial','revision'],purposes:['main','supplementary']},
      text:'稿件首页按要求填写作者信息，正文、图表和附录须匿名。'}]}),
];

/** @type {Book[]} */
export const JOURNALS = [
  ...previous.map(j => ({...j,version:JOURNAL_VERSION,rules:j.rules.map(r => ({...r,version:JOURNAL_VERSION}))})),
  ...templates, ...publishers, ...journals, ...conferences, ...domestic,
];
