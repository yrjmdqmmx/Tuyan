import test from 'node:test';
import assert from 'node:assert/strict';
import {extractTokensFromText as extract, buildBilingualCaptionDraft as draft, checkFigureCaptionConsistency as check} from './caption-consistency.mjs';

test('recognizes panel labels, statistical, chemical and SI tokens without treating a sentence as a panel', () => {
  const tokens = extract('A sample. (a) Panel b Fig. 1c 图 2d\nA/B/C\n120 nm 3 µm 2 um 37 °C 94.2% 4 μg/mL 5 ms\nCa²⁺ Mg²⁺ CO₂ H₂O O₂ Na⁺ K⁺ H⁺ pH ATP α β R² r² ± SD SEM CI IQR TEM PCR');
  assert.deepEqual(tokens.panelLabels,['a','b','c','d','A','B','C']);
  assert.deepEqual(tokens.units,['nm','μm','°C','%','μg/mL','ms']);
  assert.deepEqual(tokens.measurements[4],{value:94.2,raw:'94.2%',unit:'%'});
  assert.deepEqual(tokens.abbreviations,['TEM','PCR']);
  assert.deepEqual(tokens.symbols,'Ca²⁺ Mg²⁺ CO₂ H₂O O₂ Na⁺ K⁺ H⁺ pH ATP α β R² r² ± SD SEM CI IQR'.split(' '));
});

test('compares each caption separately and identifies missing panels, units, spelling and symbols', () => {
  const figureEvidence = extract('A, B, C\nα Ca²⁺ R² 10 μm TEM');
  const result = check({figureEvidence, captionZh:'(A) (B) α Ca²⁺ R² 10 nm', captionEn:'(a) (B) (C) (D) 10 um'});
  const codes = result.findings.map(f=>f.code);
  for (const code of ['panel_missing_in_caption','panel_missing_in_figure','panel_case_mismatch','unit_mismatch','unit_notation_drift','symbol_missing_in_caption','bilingual_symbol_drift','abbreviation_undefined'])
    assert.ok(codes.includes(code),code);
  assert.equal(result.status,'fail');
  assert.deepEqual(result.findings.filter(f=>f.code==='symbol_missing_in_caption').map(f=>f.expected),['α','Ca²⁺','R²']);
  assert.equal(check({figureEvidence:extract('TEM'),captionEn:'Transmission electron microscopy (TEM).'}).status,'pass');
});

test('cross-checks numerical claims against evidence and optionally the manuscript without requiring the whole caption there', () => {
  const figureEvidence = extract('A, B\nn = 12, 300 K, 80%, 2 μm');
  const result = check({figureEvidence,captionEn:'(A) (B) n = 10, 300 K, 80%, 2 μm',manuscriptText:'298 K 90% p < 0.001'});
  assert.deepEqual(result.findings.filter(f=>f.code==='number_conflict').map(f=>f.actual),['n = 10','298 K','90%']);
  assert.deepEqual(result.findings.filter(f=>f.code==='unverified_stat_claim').map(f=>f.actual),['n = 10','p < 0.001']);
  assert.equal(check({captionZh:'p < 0.001，n=8',methodContent:'P<0.001, n = 8'}).status,'pass');
  assert.equal(check({captionZh:'p = 0.001',methodContent:'p < 0.001'}).status,'warn');
  assert.equal(check({captionZh:'37 °C',manuscriptText:'38 °C'}).status,'fail');
});

test('journal prefixes, panel scaffold and placeholders never infer statistics from a quantitative label', () => {
  const figureEvidence = {...extract('(a) 25%'),entityLabels:['Control']};
  const input = {figureEvidence,figureNumber:2,title:'Signal',entityBindings:[{label:'Sample'}]};
  const result = draft({...input,journalId:'nature-methods'});
  assert.match(result.zh,/^图 2 Signal。/);
  assert.match(result.en,/^Fig\. 2 \| Signal\./);
  assert.match(result.en,/\(a\).*Control, Sample/);
  assert.doesNotMatch(result.zh+result.en,/\(b\)|\b[np]\s*[<=]|\b(?:SD|SEM|ANOVA)\b/i);
  assert.match(result.zh,/\[待补充：样本量 n、误差棒含义及统计检验方法\]/);
  assert.match(result.en,/\[TODO: specify sample size n, error-bar definition, and statistical test\]/);
  for (const key of ['sampleSize','errorBars','statisticalTest']) assert.ok(result.missingEvidence.includes(key));
  assert.ok(check({figureEvidence,captionEn:result.en}).findings.some(f=>f.code==='unresolved_placeholder'));
  assert.match(draft({...input,journalId:'prl'}).en,/^FIG\. 2\. Signal\./);
  assert.match(draft(input).en,/^Figure 2\. Signal\./);
  const verified = draft({title:'Assay',figureEvidence:extract('n=5'),methodContent:'Error bars represent SEM. One-way ANOVA.'});
  assert.deepEqual(verified.missingEvidence,[]);
  assert.match(verified.en,/n = 5/);
});

test('Nature recommendation and maximum are distinct, no limit invented for other journals', () => {
  for (const [size,status] of [[250,'pass'],[251,'warn'],[300,'warn'],[301,'fail']]) {
    const captionEn = 'word '.repeat(size);
    const report = check({journalId:'nature',captionEn});
    assert.equal(report.metrics.enWordCount,size);
    assert.equal(report.metrics.journalWordLimit,300);
    assert.equal(report.status,status);
    assert.equal(check({journalId:'science',captionEn}).status,'pass');
  }
});
