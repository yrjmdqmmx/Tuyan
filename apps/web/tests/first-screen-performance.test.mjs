import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIGURE_TYPES } from '../../../packages/figure-taxonomy/src/catalog.js'
import { JOURNALS, journalFigureContent as journalRulesFigureContent } from '../../../packages/api/src/journal-rules.js'
import { cleanWorkspace } from '../../../packages/api/src/workspace-sync.mjs'
import { journalFigureContent } from '../src/lib/journalFigureContent.js'
import { loadJournalNames } from '../src/lib/journalNames.js'
import { clearSharedBackendHealth, HEALTH_SHARE_MS, sharedBackendHealth } from '../src/lib/sharedBackendHealth.js'
import { FOCUS_REFRESH_COOLDOWN_MS, focusRefreshGate } from '../src/lib/focusRefresh.js'
import { thumbnailFallback, thumbnailSrc } from '../src/lib/thumbnailSource.js'
import { readAccountResult, resetSignedDelivery } from '../src/workspace/resultTransfer.js'
import { workspaceAccountResultBlob, workspaceAccountResultDataUrl } from '../src/workspace/workspaceResultAsset.js'
import { createWorkspaceClient, HYDRATE_CONCURRENCY, runLimited, versionsOf } from '../src/workspace/workspaceSync.js'
import { newWorkspace, workspaceReducer } from '../src/workspace/workspaceState.js'
import { BRAND_DERIVATIVES } from '../scripts/optimize-brand-images.mjs'

const src = fileURLToPath(new URL('../src/', import.meta.url))
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
function deferred() { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }

afterEach(() => { clearSharedBackendHealth(); resetSignedDelivery() })

// --- First-screen module graph ----------------------------------------------

const STATIC_IMPORT = /(?:^|[;\n])\s*(?:import|export)\s+(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g
// Walks only static `import … from` / `export … from` edges; `import()` stays a lazy boundary.
function staticGraph(entry) {
  const seen = new Set(), packages = new Set()
  const queue = [path.join(src, entry)]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    if (!/\.(jsx?|mjs)$/.test(file)) continue
    for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(STATIC_IMPORT)) {
      if (!spec.startsWith('.')) { packages.add(spec); continue }
      const resolved = path.resolve(path.dirname(file), spec)
      if (fs.existsSync(resolved)) queue.push(resolved)
    }
  }
  return { files: [...seen].map(file => path.relative(src, file).split(path.sep).join('/')), packages }
}

test('workspace host keeps journal rules, executor, model catalog and recovery panels off the first screen', () => {
  for (const entry of ['workspace/WorkspaceRoot.jsx', 'workspace/WorkspaceHost.jsx']) {
    const { files, packages } = staticGraph(entry)
    for (const lazy of [/packages\/api\/src\/journal-(rules|catalog)/, /^workspace\/workspaceExecution\.js$/, /^lib\/staticModelCatalog\.js$/,
      /^lib\/modelAudit\.js$/, /^lib\/thinking\.js$/, /^lib\/referenceUploadPolicy\.js$/, /^lib\/referenceUpload\.js$/, /^components\/TokenDancePanel\.jsx$/])
      assert.ok(!files.some(file => lazy.test(file)), `${entry} must not statically load ${lazy}`)
    for (const part of ['MultiPanelComposerDialog', 'TabularColumnMapper', 'DslRecompilePanel', 'AiPatchPreviewCard', 'WorkspacePanelComposer', 'WorkspaceTablePlot', 'figureP2Request',
      'workspaceSourceSync', 'workspaceVectorDsl', 'WorkspaceSearch', 'workspaceSearch'])
      assert.ok(!files.some(file => path.parse(file).name === part), entry + ' must lazy-load ' + part)
    assert.ok(!packages.has('@paperbanana/api/figure-p2'), entry + ' must not statically load the P2 SDK')
    assert.ok(!files.some(file => file.endsWith('/figure-p2.js')))
    assert.ok(!packages.has('qrcode'), `${entry} must not statically load qrcode`)
  }
  const host = fs.readFileSync(path.join(src, 'workspace/WorkspaceHost.jsx'), 'utf8')
  assert.match(host, /lazyWithRetry\(\(\) => import\('\.\.\/components\/TokenDancePanel\.jsx'\)/)
  assert.match(host, /preloadWorkspaceExecutionWhenIdle\(\)/)
})

test('lightweight journal helpers match the full journal rules', async () => {
  for (const id of [...FIGURE_TYPES.map(type => type.id), 'unknown-figure-type', undefined, null, ''])
    assert.equal(journalFigureContent(id), journalRulesFigureContent(id), `figure type ${id}`)
  const names = await loadJournalNames()
  assert.equal(names.size, new Set(JOURNALS.map(journal => journal.id)).size)
  for (const journal of JOURNALS) assert.equal(names.get(journal.id), JOURNALS.find(item => item.id === journal.id).name)
})

// --- Brand images -------------------------------------------------------------

test('brand display copies are small WebP files used by the first screen', () => {
  const brand = new URL('../public/brand/', import.meta.url)
  let firstScreen = 0
  for (const { source, output } of BRAND_DERIVATIVES) {
    const bytes = fs.readFileSync(new URL(output, brand))
    assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF')
    assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP')
    assert.ok(fs.existsSync(new URL(source, brand)), `${source} stays as the documented original`)
    if (!output.startsWith('watcha')) firstScreen += bytes.length
  }
  assert.ok(firstScreen < 50 * 1024, `first-screen brand images ${firstScreen} B`)
  const config = fs.readFileSync(path.join(src, 'config.js'), 'utf8')
  assert.match(config, /\/brand\/tuyan-logo-192\.webp/)
  assert.match(config, /\/brand\/tuyan-avatar-round-v1-208\.webp/)
  const links = fs.readFileSync(path.join(src, 'workspace/ResourceLinks.jsx'), 'utf8')
  assert.match(links, /watcha-invite-light-500\.webp'\)\}[^>]*loading="lazy"[^>]*decoding="async"/)
})

// --- Shared health read ---------------------------------------------------------

test('health reads are shared in flight and reused briefly after success', async () => {
  let reads = 0, time = 1000
  const read = async () => { reads++; await tick(); return { ok: true, read: reads } }
  const options = { read, now: () => time }
  const [a, b] = await Promise.all([sharedBackendHealth('https://api.test', {}, options), sharedBackendHealth('https://api.test', {}, options)])
  assert.equal(reads, 1)
  assert.equal(a, b)
  time += HEALTH_SHARE_MS
  assert.equal(await sharedBackendHealth('https://api.test', {}, options), a)
  assert.equal(reads, 1, 'a success is reused within the share window')
  await sharedBackendHealth('https://other.test', {}, options)
  assert.equal(reads, 2, 'each API base has its own read')
  time += 1
  assert.notEqual(await sharedBackendHealth('https://api.test', {}, options), a)
  assert.equal(reads, 3, 'an expired success reads again')
})

test('failed health reads are never reused', async () => {
  let reads = 0
  const read = async () => { reads++; if (reads === 1) throw new Error('offline'); return { ok: true } }
  await assert.rejects(sharedBackendHealth('https://api.test', {}, { read }), /offline/)
  assert.deepEqual(await sharedBackendHealth('https://api.test', {}, { read }), { ok: true })
  assert.equal(reads, 2)
})

test('a caller leaving does not abort a read others still wait for; the last one does', async () => {
  const transports = []
  const read = (_base, { signal }) => { const pending = deferred(); transports.push({ signal, pending }); return pending.promise }
  const first = new AbortController(), second = new AbortController()
  const a = sharedBackendHealth('https://api.test', { signal: first.signal }, { read })
  const b = sharedBackendHealth('https://api.test', { signal: second.signal }, { read })
  await tick()
  assert.equal(transports.length, 1)
  first.abort(new Error('first left'))
  await assert.rejects(a, /first left/)
  assert.equal(transports[0].signal.aborted, false)
  second.abort(new Error('second left'))
  await assert.rejects(b, /second left/)
  assert.equal(transports[0].signal.aborted, true, 'nobody is waiting: the transport is aborted')
  const c = sharedBackendHealth('https://api.test', {}, { read })
  await tick()
  assert.equal(transports.length, 2, 'the next caller starts a fresh read')
  transports[1].pending.resolve({ ok: true })
  assert.deepEqual(await c, { ok: true })
})

test('a replaced fetch transport never receives a previous health answer', async t => {
  let reads = 0
  const read = async () => ({ read: ++reads })
  await sharedBackendHealth('https://api.test', {}, { read })
  t.mock.method(globalThis, 'fetch', async () => Response.json({}))
  assert.deepEqual(await sharedBackendHealth('https://api.test', {}, { read }), { read: 2 })
})

// --- Focus cooldown ---------------------------------------------------------------

test('focus refresh is limited to one read per cooldown unless urgent', () => {
  assert.ok(FOCUS_REFRESH_COOLDOWN_MS >= 15_000)
  let time = 0
  const gate = focusRefreshGate({ now: () => time })
  assert.equal(gate(), true, 'the first focus reads')
  time += 1000
  assert.equal(gate(), false)
  assert.equal(gate(true), true, 'an unsettled authorization reads at once')
  time += FOCUS_REFRESH_COOLDOWN_MS - 1
  assert.equal(gate(), false)
  time += 1
  assert.equal(gate(), true)
})

// --- Thumbnails -------------------------------------------------------------------

test('thumbnails prefer thumbUrl and fall back to the original once', () => {
  const resolve = url => `https://cdn.test/${url}`
  assert.equal(thumbnailSrc({ url: 'a.png' }), 'a.png')
  assert.equal(thumbnailSrc({ url: 'a.png', thumbUrl: 'a.webp' }, resolve), 'https://cdn.test/a.webp')
  assert.equal(thumbnailSrc(null), '')
  const img = document.createElement('img')
  img.src = 'https://cdn.test/a.webp'
  thumbnailFallback({ url: 'a.png', thumbUrl: 'a.webp' }, resolve)({ currentTarget: img })
  assert.equal(img.getAttribute('src'), 'https://cdn.test/a.png')
  img.src = 'https://cdn.test/a.png'
  thumbnailFallback({ url: 'a.png', thumbUrl: 'a.webp' }, resolve)({ currentTarget: img })
  assert.equal(img.getAttribute('src'), 'https://cdn.test/a.png', 'a failing original is not retried')
  const plain = document.createElement('img')
  plain.src = 'x.png'
  thumbnailFallback({ url: 'x.png' })({ currentTarget: plain })
  assert.equal(plain.getAttribute('src'), 'x.png')
})

// --- Bounded concurrency ------------------------------------------------------------

test('runLimited keeps at most the limit in flight and stops after a failure', async () => {
  let active = 0, peak = 0
  const done = []
  await runLimited([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, async item => { active++; peak = Math.max(peak, active); await tick(item % 3); active--; done.push(item) })
  assert.equal(peak, 4)
  assert.deepEqual(done.sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
  const started = []
  await assert.rejects(runLimited([1, 2, 3, 4, 5, 6], 2, async item => { started.push(item); await tick(); if (item === 2) throw new Error('failed 2') }), /failed 2/)
  assert.ok(started.length <= 3, `no new work after the failure: ${started}`)
  assert.equal(active, 0)
})

// --- Signed result delivery -----------------------------------------------------------

const body = bytes => new Response(bytes, { headers: { 'content-length': String(bytes.length) } })
const signed = (format = 'png', extra = {}) => ({ delivery: 'url', format, url: `https://oss.example.test/result.${format}?signature=s`, thumbUrl: 'https://oss.example.test/result.webp?signature=t', expiresAt: '2026-12-09T00:10:00Z', size: 12, ...extra })

test('a signed URL answer reads raw bytes without credentials or redirects', async () => {
  const queries = [], storage = []
  const result = await readAccountResult(async query => { queries.push(query); return signed() }, { fetcher: async (url, init) => { storage.push({ url, init }); return body(PNG) } })
  assert.deepEqual(queries, ['?delivery=url'])
  assert.equal(storage.length, 1)
  assert.equal(storage[0].url, 'https://oss.example.test/result.png?signature=s')
  assert.equal(storage[0].init.credentials, 'omit')
  assert.equal(storage[0].init.redirect, 'error')
  assert.ok(storage[0].init.signal instanceof AbortSignal)
  assert.deepEqual([...result.bytes], [...PNG])
  assert.equal(result.format, 'png')
})

test('inline and legacy answers are returned unchanged', async () => {
  const fetcher = async () => { throw new Error('storage must not be read') }
  for (const answer of [{ delivery: 'inline', format: 'png', base64: 'iVBORw0KGgo=' }, { format: 'svg', base64: 'PHN2Zy8+' }])
    assert.deepEqual(await readAccountResult(async () => answer, { fetcher }), answer)
})

test('integrity failures are reported and never retried inline', async () => {
  const cases = [
    [signed('png'), SVG, /不是 PNG/],
    [signed('svg'), PNG, /不是 SVG/],
    [signed('png', { size: 99 }), PNG, /10 MB/],
    [signed('png', { url: 'javascript:alert(1)' }), PNG, /地址格式无效/],
    [signed('png', { url: 'https://user:secret@oss.example.test/a.png' }), PNG, /地址格式无效/],
    [signed('png', { url: 'not a url' }), PNG, /地址格式无效/],
  ]
  for (const [answer, bytes, message] of cases) {
    const queries = []
    await assert.rejects(readAccountResult(async query => { queries.push(query); return answer }, { fetcher: async () => body(bytes), maxBytes: 50 }), error => message.test(error.message) && error.integrity === true)
    assert.deepEqual(queries, ['?delivery=url'])
  }
  // A body larger than the cap is stopped while streaming, even without a length header.
  const stream = new Response(new ReadableStream({ start(controller) { controller.enqueue(PNG); controller.enqueue(new Uint8Array(64)); controller.close() } }))
  await assert.rejects(readAccountResult(async () => signed('png', { size: undefined }), { fetcher: async () => stream, maxBytes: 50 }), /10 MB/)
})

test('unreachable storage falls back to inline delivery for the rest of the session', async () => {
  const queries = []
  const readJson = async query => { queries.push(query); return query ? signed() : { format: 'png', base64: 'iVBORw0KGgo=' } }
  const unreachable = async () => { throw new TypeError('Failed to fetch') }
  assert.deepEqual(await readAccountResult(readJson, { fetcher: unreachable }), { format: 'png', base64: 'iVBORw0KGgo=' })
  assert.deepEqual(await readAccountResult(readJson, { fetcher: unreachable }), { format: 'png', base64: 'iVBORw0KGgo=' })
  assert.deepEqual(queries, ['?delivery=url', '', ''])
  resetSignedDelivery()
  const expired = async () => new Response('expired', { status: 403 })
  await readAccountResult(readJson, { fetcher: expired })
  assert.deepEqual(queries.slice(3), ['?delivery=url', ''], 'an expired signature also falls back')
})

test('account result downloads read signed storage with the account headers only on the API request', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url: String(url), init })
    if (String(url).startsWith('https://api.example.test/')) return Response.json(signed())
    return body(PNG)
  })
  const id = 'a'.repeat(64)
  const dataUrl = await workspaceAccountResultDataUrl(id, 'png', 'https://api.example.test/', 'owner')
  assert.equal(dataUrl, `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`)
  assert.equal(calls[0].url, `https://api.example.test/api/workspace/results/${id}?delivery=url`)
  assert.equal(calls[0].init.credentials, 'include')
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(calls[0].init.headers['X-Workspace-Account'], 'owner')
  assert.equal(calls[1].url, 'https://oss.example.test/result.png?signature=s')
  assert.equal(calls[1].init.credentials, 'omit')
  assert.equal(calls[1].init.headers, undefined, 'storage never sees the account header')
  const blob = await workspaceAccountResultBlob(id, 'png', 'https://api.example.test', 'owner')
  assert.equal(blob.type, 'image/png')
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [...PNG])
})

test('account result downloads keep the inline contract and reject a mismatched format', async t => {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ delivery: 'inline', format: 'png', base64: 'iVBORw0KGgo=' }))
  assert.equal(await workspaceAccountResultDataUrl('b'.repeat(64), 'png', 'https://api.example.test', 'owner'), 'data:image/png;base64,iVBORw0KGgo=')
  await assert.rejects(workspaceAccountResultDataUrl('b'.repeat(64), 'svg', 'https://api.example.test', 'owner'), /格式或大小无效/)
})

// --- Hydration -----------------------------------------------------------------------

function savedResults(ids) {
  let state = newWorkspace('t')
  const reduce = (type, rest = {}) => { state = workspaceReducer(state, { type, ...rest }) }
  // A run holds at most six candidates: four per run here.
  for (let start = 0; start < ids.length; start += 4) {
    const runId = `run${start}`
    reduce('EDIT_DRAFT', { patch: { text: `figure ${start}` } }); reduce('BEGIN', { runId }); reduce('ACCEPT', { runId })
    ids.slice(start, start + 4).forEach((id, offset) => reduce('RESULT', { runId, candidateId: `c${start + offset}`, label: String(start + offset), version: { id: `v${start + offset}`, format: 'png', url: `data:image/png;base64,${id}` } }))
    reduce('FINISH', { runId })
  }
  const versions = versionsOf(state)
  assert.equal(versions.length, ids.length)
  versions.sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
  for (const [index, version] of versions.entries()) { version.resultId = ids[index]; delete version.url }
  return cleanWorkspace(state)
}

const byId = state => Object.fromEntries(versionsOf(state).map(version => [version.id, version]))

test('hydration reads each missing saved result once, at most four at a time', async () => {
  assert.equal(HYDRATE_CONCURRENCY, 4)
  const ids = ['1', '2', '3', '4', '5', '6', '7', '3'].map(c => c.repeat(64))
  let active = 0, peak = 0
  const api = [], storage = []
  const fetcher = async (url, init) => {
    url = String(url)
    if (url.startsWith('https://oss.example.test/')) { storage.push({ url, init }); return body(PNG) }
    api.push(url); active++; peak = Math.max(peak, active)
    await tick(5); active--
    const id = url.split('/results/')[1].split('?')[0]
    if (id === '5'.repeat(64)) return Response.json({ error: '图片已过期' }, { status: 410 })
    if (id === '6'.repeat(64)) return Response.json({ format: 'png', base64: 'iVBORw0KGgo=' })
    return Response.json({ ...signed(), url: `https://oss.example.test/${id}.png?signature=s` })
  }
  const client = createWorkspaceClient({ baseUrl: 'https://api.example.test', userId: 'owner', fetcher })
  const known = savedResults(ids)
  byId(known).v0.url = 'data:image/png;base64,KNOWN'
  const restored = await client.hydrate(savedResults(ids), known)
  assert.equal(peak, HYDRATE_CONCURRENCY)
  assert.equal(api.length, 6, 'the known result is reused and the duplicate is read once')
  assert.ok(api.every(url => url.endsWith('?delivery=url')))
  assert.ok(storage.every(({ init }) => init.credentials === 'omit' && init.redirect === 'error'))
  const versions = Object.values(byId(restored)).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
  const png = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`
  assert.equal(versions[0].url, 'data:image/png;base64,KNOWN')
  assert.equal(versions[1].url, png)
  assert.equal(versions[2].url, png)
  assert.equal(versions[7].url, png, 'the duplicate shares the single read')
  assert.equal(versions[4].url, '')
  assert.equal(versions[4].loadError, '图片已过期')
  assert.equal(versions[5].url, 'data:image/png;base64,iVBORw0KGgo=', 'inline answers keep working')
  assert.equal(versions.some(version => 'thumbUrl' in version), false, 'signed thumbnails are never persisted')
})

test('hydration stops at the first non-expiry failure', async () => {
  let reads = 0
  const fetcher = async () => {
    // The first read fails at once; the other lanes are still busy.
    if (++reads === 1) return Response.json({ error: 'ACCOUNT_CHANGED' }, { status: 409 })
    await tick(5)
    return Response.json({ format: 'png', base64: 'iVBORw0KGgo=' })
  }
  const client = createWorkspaceClient({ baseUrl: 'https://api.example.test', userId: 'owner', fetcher })
  await assert.rejects(client.hydrate(savedResults(['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(c => c.repeat(64)))), error => error.status === 409)
  assert.equal(reads, HYDRATE_CONCURRENCY, 'no new reads start after the failure')
})
