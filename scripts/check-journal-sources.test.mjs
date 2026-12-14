import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {auditJournalSources,probeJournalSources} from './check-journal-sources.mjs';

function fixture() {
  const record = (id, name) => ({
    id,name,sourceIds:['guide'],inheritance:[],rules:[{
      id:id + '-width', field:'width',value:{presets:[{widthMm:85}]},requirement:'manual',sourceIds:['guide'],
    }],
  });
  return {
    journals:[record('aps','Physical Review'),record('psych','心理学报')],
    names:{aps:'Physical Review',psych:'心理学报'},
    books:{aps:{name:'Physical Review',aliases:['APS']},psych:{name:'心理学报',aliases:['心理']}},
    sources:{guide:{id:'guide',url:'https://example.org/guide',verifiedOn:'2026-06-17'}},
    today:'2026-12-14',
  };
}

test('the live index, shelf and catalogue agree, including the historical pending entries', () => {
  const result = auditJournalSources({today:'2026-12-14'});
  assert.deepEqual(result.errors,[]);
  assert.equal(result.journalCount,60);
  assert.deepEqual(result.pending.sort(),['jingjixuejia','population-research','social-sciences-in-china']);
  assert.equal(result.stale.length,0);
  assert.ok(result.aliasCount > 60 && result.sourceCount > result.urls.length);
  const cmd = fileURLToPath(new URL('./check-journal-sources.mjs',import.meta.url));
  const output = args => execFileSync(process.execPath,[cmd,...args],{encoding:'utf8'});
  assert.equal(output([]),output(['--offline']));
  assert.doesNotMatch(output([]),/Reachability/);
});

test('missing, duplicate and extra books and title drift are all errors', () => {
  const data = fixture();
  assert.deepEqual(auditJournalSources(data).errors,[]);
  data.names.aps = 'Wrong'; delete data.books.psych;
  data.books.extra = data.books.aps; data.names.extra = 'Another';
  data.journals.push(data.journals[0]);
  const errors = auditJournalSources(data).errors.join('\n');
  for (const pattern of [/aps: name mismatch/,/psych: name mismatch/,/books: unknown journal/,/names: unknown journal/,/duplicate journal/])
    assert.match(errors,pattern);
});

test('broken lists and version drift produce actionable diagnostics without aborting the audit', () => {
  const data=fixture();
  data.journals[0].version='old';
  delete data.journals[0].rules;
  data.journals[1].rules.push(null);
  data.journals[1].inheritance={};
  const errors=auditJournalSources(data).errors.join('\n');
  for (const pattern of [/aps: missing rules/,/aps: unexpected catalogue version/,/psych: malformed rule/,/psych: invalid inheritance/])
    assert.match(errors,pattern);
});

test('the same normalizer as global search catches alias-to-alias and alias-to-name conflicts', () => {
  const data = fixture();
  data.books.psych.aliases.push('Ａ.Ｐ—Ｓ','Physical   review');
  const errors = auditJournalSources(data).errors;
  assert.equal(errors.length,2);
  assert.ok(errors.every(e => e.includes('alias collision') && e.endsWith('with aps')));
});

test('all references resolve within the book and the registry, with explicit product exceptions', () => {
  const data = fixture(), j = data.journals[0];
  j.inheritance.push({sourceId:'absent'});
  j.rules[0].sourceIds = ['missing'];
  j.rules.push({...j.rules[0],id:'internal',sourceIds:[],origin:'product-capability'});
  data.journals[1].sourceIds.push('unknown');
  const errors = auditJournalSources(data).errors.join('\n');
  assert.match(errors,/inheritance.*absent/);
  assert.match(errors,/aps-width.*missing/);
  assert.match(errors,/unknown source unknown/);
  assert.doesNotMatch(errors,/internal/);
  delete j.rules[1].origin;
  assert.match(auditJournalSources(data).errors.join('\n'),/internal missing sourceIds/);
});

test('calendar dates, age boundary, and public HTTP(S) URLs are validated offline', () => {
  const data = fixture(), source = data.sources.guide;
  assert.deepEqual(auditJournalSources(data).stale,[]); // exactly 180 days
  source.verifiedOn = '2026-06-16';
  assert.deepEqual(auditJournalSources(data).stale,['guide']);
  for (const date of ['2026-02-29','2026-02-31','2026-9-20','2026-10-19T01:00Z',null]) {
    source.verifiedOn = date;
    assert.match(auditJournalSources(data).errors.join(''),/invalid verifiedOn/);
  }
  source.verifiedOn = '2024-02-29';
  for (const url of ['file:///etc/hosts','https:missing','https:///no-host','http://','http://a b/','https://user@example.org','javascript:void(0)']) {
    source.url = url;
    assert.match(auditJournalSources(data).errors.join(''),/invalid source URL/);
  }
  source.url = 'http://example.org/';
  assert.deepEqual(auditJournalSources(data).errors,[]);
});

test('an empty or invalid visual value requires a genuine pending scope explanation', () => {
  const data = fixture(), j = data.journals[0];
  j.rules[0].value = {presets:[{widthMm:0}]};
  j.rules.push({id:'ai',field:'ai',requirement:'pending',text:'AI 条款待核',sourceIds:['guide']});
  assert.match(auditJournalSources(data).errors.join(''),/no structured/);
  j.rules[1].field='scope'; j.rules[1].text=' ';
  assert.match(auditJournalSources(data).errors.join(''),/no structured/);
  j.rules[1].text='编辑部未公布版心尺寸或制图参数。';
  const result = auditJournalSources(data);
  assert.deepEqual(result.pending,['aps']); assert.deepEqual(result.errors,[]);
});

test('network probes deduplicate, bound concurrency, cancel bodies and fall back from rejected HEAD', async () => {
  const statuses = [200,302,403,404,405,429,503];
  const urls = statuses.map(n => 'https://example.org/' + n);
  const calls = []; let inflight = 0, peak = 0, cancelled = 0;
  const request = async (url,{method,redirect,credentials,signal}) => {
    calls.push([url,method,redirect,credentials,signal instanceof AbortSignal]);
    peak = Math.max(peak,++inflight);
    await new Promise(resolve => setImmediate(resolve));
    inflight--;
    const n = Number(new URL(url).pathname.slice(1));
    return {status:n===405 && method==='GET'?200:n,body:{cancel(){cancelled++;}}};
  };
  const result = await probeJournalSources([...urls,urls[0]],{request,concurrency:2,intervalMs:0});
  assert.equal(peak,2);
  assert.deepEqual(result.map(r=>r.url),urls);
  assert.deepEqual(result.map(r=>r.status),[200,302,403,404,200,429,503]);
  assert.equal(result[4].headStatus,405);
  assert.equal(cancelled,calls.length);
  assert.ok(calls.every(([, ,r,c,s])=>r==='manual' && c==='omit' && s));
  assert.deepEqual(calls.filter(([,m])=>m==='GET').map(([url])=>url).sort(),[urls[2],urls[3],urls[4],urls[6]]);
});

test('network faults and timeouts are reported without conflating them with HTTP failures', async () => {
  const urls = ['https://example.org/timeout','https://example.org/error'];
  const request=async url=>{throw url===urls[0]?new DOMException('expired','TimeoutError'):new Error('offline',{cause:{code:'ECONNREFUSED'}})};
  const result = await probeJournalSources(urls,{request,intervalMs:0});
  assert.deepEqual(result.map(r=>r.status),['timeout','network-error']);
  assert.equal(result[1].code,'ECONNREFUSED');
  await assert.rejects(probeJournalSources(['file:///tmp/a'],{request}),/Invalid source/);
  await assert.rejects(probeJournalSources(urls,{request,concurrency:0}),/Invalid concurrency/);
});
