#!/usr/bin/env node
// Offline by default. --online probes only public source records. Neither mode
// updates verification dates: a reachable URL proves nothing about its content.
import {setTimeout as delay} from 'node:timers/promises';
import {JOURNALS, JOURNAL_SOURCES, JOURNAL_VERSION} from '../packages/api/src/journal-catalog.js';
import {JOURNAL_NAMES} from '../packages/api/src/journal-constants.js';
import BOOKS from '../apps/web/src/data/journal-books.json' with {type:'json'};
import {normalize} from '../apps/web/src/lib/normalizeSearch.js';

const day = 86_400_000;
const positive = n => Number.isFinite(n) && n > 0;
const text = value => typeof value === 'string' && !!value.trim();
function dateMs(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0,10) === value ? ms : NaN;
}
function validUrl(value) {
  if (!text(value) || !/^https?:\/\/[^\s/]+/i.test(value) || /[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}
function visual({field, value:v}) {
  if (!v || typeof v !== 'object') return false;
  switch (field) {
    case 'width': return positive(v.min) || positive(v.max) || v.presets?.some?.(p => positive(p?.widthMm)) ||
      [v.oneOf,v.rasterOneOf,v.vectorOneOf].some(list => list?.some?.(positive)) ||
      v.ranges?.some?.(r => Number.isFinite(r?.[0]) && r[0] >= 0 && positive(r[1]) && r[0] <= r[1]);
    case 'height': return positive(v.max);
    case 'pixelDimensions': return positive(v.width) && positive(v.height);
    case 'dimensions': return v.pairs?.some?.(r => positive(r?.[0]) && positive(r?.[1]));
    case 'font': return positive(v.minPt) || positive(v.maxPt) || v.families?.some?.(text) || v.preferSansSerif === true || v.embedOrOutline === true;
    case 'stroke': return positive(v.minPt) || positive(v.maxPt);
    case 'panels': return ['lower','upper','either'].includes(v.case) || ['parens','plain'].includes(v.format) || positive(v.labelPt);
    case 'dpi': return [v.min,v.max,v.extendedDataMax,v.combinationMin,v.binaryMin].some(positive) ||
      ['color','grayscale','lineart'].some(kind => positive(v.byKind?.[kind]));
    case 'color': return v.achromatic === true || v.spaces?.some?.(text) || Object.values(v.spacesByKind ?? {}).some(list => list?.some?.(text));
    case 'background': return typeof v.whiteRequired === 'boolean';
    default: return false;
  }
}

export function auditJournalSources({
  journals = JOURNALS, names = JOURNAL_NAMES, books = BOOKS, sources = JOURNAL_SOURCES,
  today = new Date().toISOString().slice(0,10), staleDays = 180,
} = {}) {
  const now = dateMs(today);
  if (!Number.isFinite(now)) throw new TypeError('Invalid audit date');
  const errors = [], stale = [], pending = [], ids = new Set(), aliases = new Map(), urls = new Set();
  for (const [id, s] of Object.entries(sources)) {
    if (s?.id !== id) errors.push('source id mismatch: ' + id);
    if (!validUrl(s?.url)) errors.push('invalid source URL: ' + id);
    else urls.add(s.url);
    const verified = dateMs(s?.verifiedOn);
    if (!Number.isFinite(verified)) errors.push('invalid verifiedOn: ' + id);
    else if (now - verified > staleDays * day) stale.push(id);
  }
  if (!journals.length) errors.push('empty journal catalogue');
  for (const j of journals) {
    const {id, name, sourceIds} = j ?? {}, b = books[id];
    const fail = message => errors.push(id + ': ' + message);
    if (!text(id) || ids.has(id)) { fail('invalid or duplicate journal id'); continue; }
    ids.add(id);
    if (j.version !== undefined && j.version !== JOURNAL_VERSION) fail('unexpected catalogue version ' + j.version);
    if (!text(name) || names[id] !== name || b?.name !== name) fail('name mismatch across catalogue, names and books');
    if (!Array.isArray(b?.aliases) || !b.aliases.length) fail('missing aliases');
    // Routing is one-to-one even within a publisher family. Longer queries
    // such as "APS PRL" remain independently addressable.
    for (const alias of [name,...(Array.isArray(b?.aliases) ? b.aliases : [])]) {
      const key = text(alias) && normalize(alias);
      if (!key) { fail('empty normalized alias'); continue; }
      if (aliases.has(key) && aliases.get(key) !== id) fail('alias collision "' + alias + '" with ' + aliases.get(key));
      else aliases.set(key,id);
    }
    const references = new Set(Array.isArray(sourceIds) ? sourceIds : []);
    if (!references.size) fail('missing sourceIds');
    for (const key of references) if (!text(key) || !Object.hasOwn(sources,key)) fail('unknown source ' + key);
    const checkRef = (key, scope) => {
      if (!references.has(key) || !Object.hasOwn(sources,key)) fail(scope + ' references undeclared source ' + key);
    };
    if (j.inheritance != null && !Array.isArray(j.inheritance)) fail('invalid inheritance list');
    else for (const item of j.inheritance ?? []) checkRef(item?.sourceId,'inheritance');
    if (!Array.isArray(j.rules)) { fail('missing rules'); continue; }
    const rules = j.rules.filter(rule => rule && typeof rule === 'object');
    if (rules.length !== j.rules.length) fail('malformed rule');
    const ruleIds = new Set();
    for (const rule of rules) {
      if (!text(rule.id) || ruleIds.has(rule.id)) fail('invalid or duplicate rule id ' + rule.id);
      ruleIds.add(rule.id);
      if (!Array.isArray(rule.sourceIds) || (!rule.sourceIds.length && rule.origin !== 'product-capability')) fail(rule.id + ' missing sourceIds');
      else for (const key of rule.sourceIds) checkRef(key,rule.id);
    }
    if (!rules.some(visual)) {
      if (rules.some(r => r.field === 'scope' && r.requirement === 'pending' && text(r.text))) pending.push(id);
      else fail('no structured visual specification or pending scope reason');
    }
  }
  for (const [label,index] of [['names',names],['books',books]]) {
    for (const id of Object.keys(index)) if (!ids.has(id)) errors.push(label + ': unknown journal ' + id);
  }
  return {errors, stale, pending, journalCount:ids.size, aliasCount:aliases.size, sourceCount:Object.keys(sources).length, urls:[...urls]};
}

async function probe(url, request, timeoutMs) {
  const signal = AbortSignal.timeout(timeoutMs);
  let headStatus;
  for (const method of ['HEAD','GET']) {
    try {
      const response = await request(url,{method,signal,redirect:'manual',credentials:'omit'});
      const {status} = response;
      // Read headers only. A range request would reject some otherwise valid PDFs.
      await response.body?.cancel();
      if (method === 'HEAD' && status >= 400 && status !== 429) { headStatus = status; continue; }
      return {url,method,status,headStatus};
    } catch (error) {
      const timeout = signal.aborted || error.name === 'TimeoutError' || error.name === 'AbortError';
      if (method === 'HEAD' && !timeout) continue;
      const code = error.cause?.code;
      // Distinguish DNS, TLS and refused connections without logging error messages or request details.
      return {url,method,status:timeout ? 'timeout' : 'network-error',headStatus,
        ...(!timeout && typeof code === 'string' && /^[A-Z][A-Z_0-9]{1,63}$/.test(code) && {code})};
    }
  }
}

export async function probeJournalSources(urls,{request=fetch, concurrency=4, timeoutMs=8000, intervalMs=180} = {}) {
  const unique = [...new Set(urls)];
  if (unique.some(url => !validUrl(url))) throw new TypeError('Invalid source URL');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 12) throw new RangeError('Invalid concurrency');
  const results = new Array(unique.length);
  let cursor = 0, nextStart = 0;
  // Reserve a global start slot for every request, including GET fallbacks.
  async function limited(url, init) {
    const wait = Math.max(0,nextStart - Date.now());
    nextStart = Date.now() + wait + intervalMs;
    if (wait) await delay(wait,undefined,{signal:init.signal});
    return request(url,init);
  }
  async function worker() {
    while (cursor < unique.length) {
      const index = cursor++;
      results[index] = await probe(unique[index],limited,timeoutMs);
    }
  }
  await Promise.all(Array.from({length:Math.min(concurrency,unique.length)},worker));
  return results;
}

async function main(args) {
  if (args.length > 1 || (args.length && !['--offline','--online'].includes(args[0]))) {
    console.error('Usage: node scripts/check-journal-sources.mjs [--offline|--online]');
    process.exitCode = 2;
    return;
  }
  const result = auditJournalSources();
  const {errors,stale,pending,urls} = result;
  console.log(JOURNAL_VERSION, 'entries=' + result.journalCount, 'aliases=' + result.aliasCount,
    'sources=' + result.sourceCount, 'urls=' + urls.length, 'structured=' + (result.journalCount - pending.length),
    'pending=' + pending.length, 'olderThan180d=' + stale.length, 'errors=' + errors.length);
  if (pending.length) console.log('Pending visual specifications:',pending.join(', '));
  if (stale.length) console.warn('Review due:',stale.join(', '));
  if (errors.length) { errors.forEach(error => console.error(error)); process.exitCode = 1; return; }
  if (args[0] !== '--online') return;
  const results = await probeJournalSources(urls);
  const counts = {};
  for (const {url,method,status,headStatus,code} of results) {
    const group = status >= 200 && status < 400 ? Math.floor(status/100) + 'xx' : status;
    counts[group] = (counts[group] ?? 0) + 1;
    console.log(status,method,url,...(headStatus ? ['(HEAD ' + headStatus + ')'] : []),...(code ? [code] : []));
  }
  console.log('Reachability only',JSON.stringify(counts));
}
if (import.meta.main) await main(process.argv.slice(2));
