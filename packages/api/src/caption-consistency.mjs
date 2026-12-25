// Offline evidence only. Keep the spelling as well as the canonical unit so
// that a change in notation is distinguishable from a change in magnitude.
const unique = values => [...new Set(values.filter(Boolean))];
const unitNames = 'nm μm µm um mm cm m mV V kV Hz kHz MHz GHz eV meV keV K °C mol/L M mM μM µM nM pM mg/mL μg/mL µg/mL s ms μs µs ns min h % dB Å Da kDa ppm ppb ppi dpi'.split(' ');
const unitPattern = unitNames.sort((a,b) => b.length-a.length).join('|');
const canonical = unit => unit === 'um' ? 'μm' : unit.replace('µ','μ');
const number = '[+−-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const numeric = value => Number(value.replace('−','-'));
const stats = new RegExp('(?<![a-zA-Z])([np])\\s*(=|<|>|≤|≥)\\s*('+number+')(?![\\dA-Za-z])','gi');
const quantities = new RegExp('(?<![a-zA-Z\\d.])('+number+')\\s*('+unitPattern+')(?![a-zA-Z⁺²])','g');
const unitTokens = new RegExp('(?<![a-zA-Zµμ])('+unitPattern+')(?![a-zA-Z⁺²])','g');
const symbolTokens = /Ca²⁺|Mg²⁺|CO₂|H₂O|O₂|Na⁺|K⁺|H⁺|R²|r²|±|[Α-Ωα-ω](?![mMgs])|(?<![a-zA-Z])(?:SD|SEM|CI|IQR|pH|ATP)(?![a-zA-Z])/gu;
const placeholders = /\[(?:TODO\s*:|待补充\s*：)[^\]]*\]/gi;

function panels(text) {
  const labels = [];
  const add = list => labels.push(...list.match(/[a-z]/gi));
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^[A-Za-z]$/.test(trimmed)) add(trimmed);
    for (const [,label] of line.matchAll(/[（(]\s*([A-Za-z])\s*[)）]/g)) add(label);
    for (const [,list] of line.matchAll(/(?:\bpanels?\s+|\bfig(?:ure)?s?\.?\s*\d+\s*|图\s*\d*\s*)([A-Za-z](?:\s*[,，、/]\s*[A-Za-z])*)(?![A-Za-z])/gi)) add(list);
    for (const [,list] of line.matchAll(/(?<![\w])([A-Za-z](?:\s*[,，、/]\s*[A-Za-z])+)(?![\w])/g)) add(list);
  }
  return unique(labels);
}

export function extractTokensFromText(text = '') {
  const content = String(text).replace(placeholders,' ');
  const panelLabels = panels(content);
  const measurements = [];
  const claims = [];
  for (const [raw, key, operator, value] of content.matchAll(stats)) {
    const name = key.toLowerCase();
    measurements.push({raw, value:numeric(value), unit:'', key:name});
    claims.push(name+' '+operator+' '+value);
  }
  for (const [raw,value,unit] of content.matchAll(quantities)) {
    measurements.push({raw, value:numeric(value), unit:canonical(unit)});
  }
  const measured = new Set(measurements.map(m=>m.unit));
  const unitNotations = unique((content.match(unitTokens) || []).filter(unit =>
    unit.length > 1 || !panelLabels.includes(unit) || measured.has(unit)));
  const symbols = unique([...(content.match(symbolTokens) || []), ...claims]);
  const abbreviations = unique(content.match(/(?<![A-Za-z])[A-Z]{2,8}(?![A-Za-z₀-₉])/g) || [])
    .filter(s => !symbols.includes(s) && !['FIG','TODO'].includes(s) && !unitNames.includes(s));
  const quantitative = !!measurements.length || /±|\b(?:bar chart|bar plot|scatter|error bars?|SEM|SD|CI|IQR)\b|柱状|条形图|散点|误差棒|定量/i.test(content);
  return {panelLabels, symbols, units:unique(unitNotations.map(canonical)), unitNotations, measurements, abbreviations, quantitative};
}

function convention(journalId) {
  if (['nature','nature-methods','nature-communications','nature-medicine'].includes(journalId))
    return {prefix:'Fig.', separator:' | ', recommended:250, max:300};
  return {prefix:['prl','aps-general'].includes(journalId) ? 'FIG.' : 'Figure', separator:'. ', recommended:null, max:null};
}
const counts = (zh,en) => ({
  enWordCount: en.trim().match(/\S+/g)?.length || 0,
  zhCharCount: Array.from(zh.replace(/\s/g,'')).length,
});
const clean = value => String(value || '').trim().replace(/[。.]$/,'');
const han = value => /[\u3400-\u9fff]/.test(value);

export function buildBilingualCaptionDraft({
  figureNumber=1, title='', subtitle='', figureEvidence:figure={}, methodContent='', existingCaption='',
  journalId='', entityBindings=[],
} = {}) {
  const journalConvention = convention(journalId);
  const {prefix,separator} = journalConvention;
  const missingEvidence = [];
  const heading = clean(figure.title || title);
  const titleZh = heading || '[待补充：图题]';
  const titleEn = heading && !han(heading) ? heading : '[TODO: English title]';
  if (!heading) missingEvidence.push('title');
  else if (han(heading)) missingEvidence.push('titleEn');
  const zh = ['图 '+figureNumber+' '+titleZh+'。'];
  const en = [prefix+' '+figureNumber+separator+titleEn+'.'];
  for (const line of unique([clean(subtitle || figure.subtitle),clean(existingCaption)])) {
    if (han(line)) zh.push(line+'。');
    else en.push(line+'.');
  }
  for (const label of unique(figure.panelLabels || [])) {
    zh.push('('+label+') [待补充：分图说明]。');
    en.push('('+label+') [TODO: describe panel].');
    missingEvidence.push('panel:'+label);
  }
  const entities = unique([...(figure.entityLabels || []), ...entityBindings.map(e => typeof e === 'string' ? e : e?.label || e?.name || e?.entity)]);
  const append = (values,zhLabel,enLabel) => {
    if (!values?.length) return;
    zh.push(zhLabel+'：'+values.join('、')+'。');
    en.push(enLabel+': '+values.join(', ')+'.');
  };
  append(entities,'图中标记','Labels');
  append(figure.units,'单位','Units');
  append(figure.symbols,'符号','Symbols');
  const source = [figure.text,methodContent].filter(Boolean).join('\n');
  const methods = extractTokensFromText(methodContent);
  const samples = unique([...(figure.measurements || []),...methods.measurements].filter(m=>m.key==='n' && /=/.test(m.raw)).map(m=>m.raw));
  const gaps = [];
  if (figure.quantitative || figure.measurements?.length || figure.symbols?.includes('±') || methods.quantitative ||
      /柱状|散点|定量|误差棒|\b(?:scatter|bar plot|bar chart|error bars?)\b/i.test(heading+' '+source)) {
    if (!samples.length) gaps.push(['sampleSize','样本量 n','sample size n']);
    else if (!figure.symbols?.some(s=>/^n\s*=/.test(s))) append(samples,'样本量','Sample size');
    if (!/(?:误差棒|error bars?|±)[^。.\n]{0,40}(?:标准差|标准误|置信区间|\b(?:SD|SEM|CI|standard deviation|standard error|confidence interval)\b)/i.test(source))
      gaps.push(['errorBars','误差棒含义','error-bar definition']);
    if (!/秩和检验|卡方检验|方差分析|t\s*检验|\b(?:ANOVA|t[- ]test|Mann[-– ]Whitney|Wilcoxon|chi[- ]square)\b/i.test(source))
      gaps.push(['statisticalTest','统计检验方法','statistical test']);
  }
  if (gaps.length) {
    missingEvidence.push(...gaps.map(g=>g[0]));
    const zhGaps = gaps.map(g=>g[1]), enGaps = gaps.map(g=>g[2]);
    zh.push('[待补充：'+zhGaps.join('、').replace(/、统计检验方法$/, '及统计检验方法')+']');
    en.push('[TODO: specify '+new Intl.ListFormat('en').format(enGaps)+']');
  }
  const draft = {zh:zh.join(' '),en:en.join(' '),journalConvention,missingEvidence};
  return {...draft,...counts(draft.zh,draft.en)};
}

const messages = {
  panel_missing_in_caption:['图注缺少分图','Panel missing from caption'],
  panel_missing_in_figure:['图中未找到该分图','Panel missing from figure'],
  panel_case_mismatch:['分图字母大小写不一致','Panel label case differs'],
  unit_mismatch:['单位不一致或缺失','Unit mismatch or omission'],
  unit_notation_drift:['单位写法不统一','Unit notation differs'],
  symbol_missing_in_caption:['图注缺少图中符号','Symbol missing from caption'],
  bilingual_symbol_drift:['两版图注的符号不一致','Symbols differ between captions'],
  abbreviation_undefined:['缩写尚未释义','Abbreviation not defined'],
  number_conflict:['数值与其他来源冲突','Conflicting numerical values'],
  unverified_stat_claim:['图和方法中未找到该统计值','Statistic absent from figure and methods'],
  journal_caption_word_limit:['英文图注超出期刊字数建议','Journal caption word limit exceeded'],
  unresolved_placeholder:['仍有待补充内容','Unresolved placeholder'],
};
const measurementKey = m => m.key || canonical(m.unit);
const sameStatistic = (a,b) => a.key===b.key && a.value===b.value && a.raw.match(/[=<>≤≥]/)?.[0]===b.raw.match(/[=<>≤≥]/)?.[0];

export function checkFigureCaptionConsistency({
  figureEvidence:figure={}, captionZh='', captionEn='', manuscriptText='', journalId='', methodContent='',
} = {}) {
  const findings = [];
  const tally = {error:0, warning:0, info:0};
  const {recommended,max} = convention(journalId);
  const metrics = {...counts(captionZh,captionEn),journalWordLimit:max};
  function add(code,location,expected,actual,severity='warning') {
    const [messageZh,messageEn] = messages[code];
    const id = code+'-'+location+'-'+findings.length;
    findings.push({id,code,severity,location,expected:String(expected),actual:String(actual),messageZh,messageEn});
    tally[severity]++;
  }
  const methods = extractTokensFromText(methodContent);
  const sources = [...(figure.measurements || []),...methods.measurements];
  const labels = figure.panelLabels || [];
  const spellings = figure.unitNotations || figure.units || [];
  const captions = {};
  const compared = [];
  for (const [location,text] of Object.entries({captionZh,captionEn,manuscriptText})) {
    const manuscript = location==='manuscriptText';
    if (!text.trim() && (manuscript || captionZh.trim() || captionEn.trim())) continue;
    const tokens = extractTokensFromText(text);
    if (!manuscript) captions[location] = tokens;
    for (const label of tokens.panelLabels) {
      const known = labels.find(l=>l.toLowerCase()===label.toLowerCase());
      if (!known && figure.panelLabels) add('panel_missing_in_figure',location,'—',label,'error');
      else if (known && known!==label) add('panel_case_mismatch',location,known,label);
    }
    if (!manuscript) {
      for (const label of labels) if (!tokens.panelLabels.some(l=>l.toLowerCase()===label.toLowerCase()))
        add('panel_missing_in_caption',location,label,'—','error');
      for (const symbol of figure.symbols || []) if (!tokens.symbols.includes(symbol))
        add('symbol_missing_in_caption',location,symbol,'—');
    }
    for (const unit of spellings) {
      const other = tokens.unitNotations.filter(u=>canonical(u)===canonical(unit));
      if (!other.length && (!manuscript || tokens.units.length))
        add('unit_mismatch',location,unit,tokens.unitNotations.join(', ') || '—',manuscript?'warning':'error');
      else for (const spelling of other) if (unit!==spelling)
        add('unit_notation_drift',location,unit,spelling);
    }
    for (const m of tokens.measurements) {
      const sameKey=p=>measurementKey(p)===measurementKey(m);
      const evidence=sources.filter(sameKey);
      const peers=evidence.length ? evidence : compared.filter(sameKey);
      if (m.key!=='p' && peers.length && !peers.some(p=>p.value===m.value))
        add('number_conflict',location,unique(peers.map(p=>p.raw)).join(', '),m.raw,'error');
      if (['n','p'].includes(m.key) && !sources.some(p=>sameStatistic(p,m)))
        add('unverified_stat_claim',location,'—',m.raw);
    }
    compared.push(...tokens.measurements);
    for (const placeholder of unique(text.match(placeholders) || []))
      add('unresolved_placeholder',location,'—',placeholder);
  }
  if (captions.captionZh && captions.captionEn) {
    const a = captions.captionZh.symbols, b = captions.captionEn.symbols;
    for (const symbol of unique([...a,...b])) if (a.includes(symbol)!==b.includes(symbol))
      add('bilingual_symbol_drift','captionEn',a.includes(symbol)?symbol:'—',b.includes(symbol)?symbol:'—');
  }
  for (const abbr of unique([...(figure.abbreviations || []),...Object.values(captions).flatMap(t=>t.abbreviations)])) {
    const definition = new RegExp('(?:[a-z\\u3400-\\u9fff]\\s*[（(]'+abbr+'[）)]|\\b'+abbr+'\\s*(?:[（(][^）)]+[）)]|[：:]\\s*\\S+))','i');
    if (!definition.test([captionZh,captionEn,manuscriptText,methodContent].join('\n')))
      add('abbreviation_undefined','caption','—',abbr);
  }
  if (recommended && metrics.enWordCount>recommended) {
    const over = metrics.enWordCount>max;
    add('journal_caption_word_limit','captionEn',over?max:recommended,metrics.enWordCount,over?'error':'warning');
  }
  return {status:tally.error?'fail':tally.warning?'warn':'pass',counts:tally,metrics,findings};
}
