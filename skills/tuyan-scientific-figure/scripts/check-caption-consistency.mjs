#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import {
  TUYAN_MANIFEST, JOURNAL_INDEX, extractTokensFromText, buildBilingualCaptionDraft, checkFigureCaptionConsistency,
} from './knowledge-runtime.mjs';

const { values: args } = parseArgs({ options: {
  svg: { type: 'string' }, 'caption-zh': { type: 'string' }, 'caption-en': { type: 'string' },
  manuscript: { type: 'string' }, journal: { type: 'string' }, out: { type: 'string' },
  draft: { type: 'boolean' }, strict: { type: 'boolean' },
} });
if (!args.svg) throw Error('Use --svg FILE with --draft or --caption-zh / --caption-en.');
const journalId = args.journal ?? '';
if (journalId && !JOURNAL_INDEX.journals.some(j => j.id === journalId)) throw Error('UNKNOWN_JOURNAL');

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(text) {
  return text.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (_, name) =>
    entities[name] ?? String.fromCodePoint(Number(name.slice(1).replace(/^x/i, '0x'))));
}

// A restricted, non-rendering XML reader. Join adjacent tspans within a label,
// keep separate labels on separate lines, and never resolve external entities.
function extractSvg(svg) {
  const token = /<!--[^]*?-->|<\?[^]*?\?>|<!\[CDATA\[[^]*?\]\]>|<\/?[\w:.-]+(?:[^"'<>]|"[^"]*"|'[^']*')*>|[^<]+/y;
  const stack = [], lines = [];
  let title = '', root = false, offset = 0;
  while (offset < svg.length) {
    const part = token.exec(svg)?.[0];
    if (!part) throw Error('Unsupported SVG markup or document type');
    offset = token.lastIndex;
    if (part.startsWith('<!--') || part.startsWith('<?')) continue;
    const parent = stack.at(-1);
    if (!part.startsWith('<') || part.startsWith('<![CDATA[')) {
      if (!parent && part.trim()) throw Error('Text outside SVG');
      if (parent?.label && !parent.hidden) parent.label.text += part.startsWith('<') ? part.slice(9, -3) : decode(part);
      continue;
    }
    const name = /^<\/?([\w:.-]+)/.exec(part)[1];
    const tag = name.split(':').at(-1);
    if (part.startsWith('</')) {
      if (stack.pop()?.name !== name) throw Error('Mismatched SVG tags');
      if (parent.label && !parent.hidden) {
        const text = parent.label.text.trim();
        if (tag === 'text' && text) lines.push(text);
        if (tag === 'title' && stack.length === 1) title = text;
      }
      continue;
    }
    if (!parent) {
      if (root || tag !== 'svg') throw Error('Expected one SVG root');
      root = true;
    }
    if (part.endsWith('/>')) continue;
    const hidden = parent?.hidden || /^(defs|marker|pattern|clipPath|mask|symbol|metadata|script|style|foreignObject|desc)$/.test(tag)
      || /\s(?:display\s*=\s*["']none|visibility\s*=\s*["']hidden|opacity\s*=\s*["']0(?:\.0+)?["'])/i.test(part)
      || /\sstyle\s*=\s*["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden|(?:^|[;"'\s])opacity\s*:\s*0(?:\.0+)?\s*[;"'])/i.test(part);
    const label = tag === 'text' || tag === 'title' ? { text: '' } : parent?.label;
    stack.push({ name, hidden, label });
  }
  if (stack.length || !lines.length) throw Error('A complete SVG with readable text labels is required');
  const text = lines.join('\n');
  return { ...extractTokensFromText(text), title, text };
}

function caption(value = '') {
  if (existsSync(value)) return readFileSync(value, 'utf8');
  if (/^(?:\.{0,2}\/)|\.(?:txt|md|json)$/i.test(value)) throw Error('Caption file not found');
  return value;
}
const svg = readFileSync(args.svg, 'utf8');
const figureEvidence = extractSvg(svg);
const manuscriptText = args.manuscript ? readFileSync(args.manuscript, 'utf8') : '';
let captionZh = caption(args['caption-zh']), captionEn = caption(args['caption-en']);
let draft;
if (args.draft) {
  draft = buildBilingualCaptionDraft({ figureEvidence, journalId });
  if (figureEvidence.quantitative && !figureEvidence.measurements.some(m => m.key === 'p')) {
    draft.zh += ' [待补充：如适用，核实 p 值]';
    draft.en += ' [TODO: verify p-value if applicable]';
    draft.missingEvidence.push('pValue');
    draft.zhCharCount = Array.from(draft.zh.replace(/\s/g, '')).length;
    draft.enWordCount = draft.en.trim().split(/\s+/).length;
  }
  if (!captionZh && !captionEn) ({ zh: captionZh, en: captionEn } = draft);
}
if (!captionZh.trim() && !captionEn.trim()) throw Error('Supply a caption or request --draft');
const result = checkFigureCaptionConsistency({ figureEvidence, captionZh, captionEn, manuscriptText, journalId });
const inputs = { svg, captionZh, captionEn, manuscriptText };
const inputHashes = Object.fromEntries(Object.entries(inputs).filter(([, text]) => text).map(([name, text]) =>
  [name, createHash('sha256').update(text).digest('hex')]));
const { text, ...evidence } = figureEvidence;
const report = { ...result, journalId, knowledgeVersion: TUYAN_MANIFEST.knowledgeVersion, inputHashes, evidence, draft };
const json = JSON.stringify(report, null, 2) + '\n';
if (args.out) {
  mkdirSync(dirname(args.out), { recursive: true });
  writeFileSync(args.out, json, { flag: 'wx', mode: 0o600 });
}
process.stdout.write(json);
if (args.strict && result.status === 'fail') process.exitCode = 1;
