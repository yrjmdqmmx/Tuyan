// Read-only baseline generation: git show 8c456709:<path>, bundled/evaluated in
// memory with a fixed clock, empty environment and mocked metadata transport.
import fs from 'node:fs'
import vm from 'node:vm'
import { gzipSync, gunzipSync } from 'node:zlib'
import path from 'node:path'
import assert from 'node:assert/strict'
import { gitText, requireHistory } from './lib/git-history.mjs'
import { root, baselineCommit, frozenTime, fixturePath, inputPath, executionInputs, coreProducts, coreDecisions, catalogDecisions,
  executionRegistry, webProducts, webDecisions, FrozenDate, modelRows } from '../test-support/execution-capability.mjs'

requireHistory(root, [baselineCommit])
const inputs = await executionInputs(gitText)
const { core, registry } = await coreProducts(baselineCommit, gitText)
const web = await webProducts(baselineCommit, gitText), mini = historicalProducts()
const staticMini = staticMiniRegistry(mini, registry.providers.openrouter)
const fixture = {
  commit: baselineCommit, frozenTime,
  method: 'git show of baseline product sources; in-memory esbuild/CommonJS; empty environment; offline TokenDance snapshot and synthetic OpenRouter metadata; no inference, storage or sockets',
  counts: { providers: Object.keys(registry.providers).length, coreModels: modelRows(registry).length, staticModels: modelRows(web.STATIC_MODEL_REGISTRY).length },
  core: executionRegistry(registry), coreReferenceModes: await coreDecisions(core, registry),
  normalizedCatalog: catalogDecisions(core, web.STATIC_MODEL_REGISTRY),
  web: executionRegistry(web.STATIC_MODEL_REGISTRY),
  webStaticDecisions: webDecisions(web, web.STATIC_MODEL_REGISTRY), webLiveDecisions: webDecisions(web, registry),
  mini: executionRegistry(mini.catalog), miniNormalizedStatic: executionRegistry(staticMini),
  miniNormalizedLive: executionRegistry(mini.normalize(registry)), miniInputPolicy: mini.inputPolicy,
  miniStaticDecisions: await miniDecisions(mini, staticMini), miniLiveDecisions: await miniDecisions(mini, registry),
}
// Minification is lossless; --check still regenerates every field and decision.
for (const [file, value] of [[inputPath, inputs], [fixturePath, fixture]]) {
  const text = JSON.stringify(value) + '\n'
  if (process.argv.includes('--check')) assert.equal((file.endsWith('.gz') ? gunzipSync(fs.readFileSync(file)).toString('utf8') : fs.readFileSync(file, 'utf8')), text, 'Frozen main execution fixture drift: ' + file)
  else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, file.endsWith('.gz') ? gzipSync(text, { level: 9 }) : text) }
}
console.log(JSON.stringify({ ...fixture.counts, check: process.argv.includes('--check'), fixture: path.relative(process.cwd(), fixturePath) }))

// Reproduce only the archived baseline at 8c456709. Never read an installed client.
// Only session, transport, uploads and the final payload boundary are stubbed.
function historicalProducts() {
  const base = 'apps/miniprogram/miniprogram/'
  const cache = new Map(), definitions = {}, state = { registry: null }, captured = []
  const overrides = {
    'utils/model-registry-store.js': { getModelRegistryState: () => state, loadModelRegistry: async () => state },
    'utils/session.js': { getCurrentUser: () => ({ id: 'offline-fixture' }), subscribeSession: () => () => {} },
    'utils/api-keys.js': { getApiKeys: () => ({}) },
    'utils/api.js': { requestJson: async () => ({ jobId: 'offline-fixture' }), formatError: e => e.message },
    'utils/payload.js': { buildCreateJobPayload: input => { captured.push(input.referenceImageMode); return {} } },
  }
  function load(relative) {
    if (!path.extname(relative)) relative += '.js'
    if (overrides[relative]) return overrides[relative]
    if (cache.has(relative)) return cache.get(relative).exports
    const module = { exports: {} }; cache.set(relative, module)
    vm.runInNewContext(gitText(root, baselineCommit, base + relative), {
      module, exports: module.exports, Date: FrozenDate, console,
      Component(value) { definitions[relative] = value },
      require(name) { assert.ok(name.startsWith('.'), name); return load(path.posix.normalize(path.posix.join(path.posix.dirname(relative), name))) },
      wx: { showLoading() {}, hideLoading() {}, showToast() {}, getStorageSync() {} },
      setTimeout, clearTimeout, setInterval, clearInterval,
    }, { filename: relative })
    return module.exports
  }
  const catalog = load('utils/static-model-catalog.js').STATIC_MODEL_REGISTRY
  const normalize = load('utils/model-registry.js').normalizeModelRegistry
  const constants = load('utils/constants.js')
  const inputPolicy = load('utils/audited-input-policy.js')
  function instance(file) {
    load(file)
    const def = definitions[file]
    return { ...def.methods, data: structuredClone(def.data),
      properties: Object.fromEntries(Object.entries(def.properties || {}).map(([k, v]) => [k, structuredClone(v.value)])),
      setData(patch) { Object.assign(this.data, patch) },
    }
  }
  return { catalog, normalize, constants, inputPolicy, state, captured, instance }
}
function staticMiniRegistry(mini, openrouter) {
  return mini.normalize({ registryVersion: 'r22-fixture', routeContractVersion: 1, providerRegionContractVersion: 1, supportsModelRoutes: true, providers: { ...mini.catalog, openrouter } })
}
async function miniDecisions(mini, rawRegistry) {
  const registry = mini.normalize(rawRegistry)
  mini.state.registry = registry
  const sheet = mini.instance('components/generation-settings-sheet/generation-settings-sheet.js')
  const page = mini.instance('pages/index/index.js')
  sheet.properties.purpose = 'create'; sheet.properties.referenceCount = 1
  page.refreshCanSubmit = () => {}; page.stopPolling = () => {}; page.startPolling = () => {}
  page.uploadReferencesForJob = async () => []
  const results = {}
  for (const { provider, model, key } of modelRows(registry)) {
    const route = { accessProvider: provider, modelId: model.id }
    const settings = { configurationMode: 'simple', simpleProvider: provider, modelRoutes: { main: route, image: route, vision: route },
      outputFormat: 'svg', pipelineMode: 'vanilla', maxCriticRounds: 0, retrievalSetting: 'none', providerRegions: {} }
    sheet.data.draft = settings
    Object.assign(page.data, { settings, registryReady: true, referenceImages: [{ filename: 'fixture.png', size: 1, mimeType: 'image/png' }],
      isAdvancedMode: false, referenceImageMode: 'vision_model', canSubmit: true, isSubmitting: false })
    page.refreshReferenceModeState()
    const count = mini.captured.length
    await page.submitJob()
    assert.equal(mini.captured.length, count + 1, key + ': actual index.submitJob must reach payload boundary: ' + page.data.error)
    results[key] = { staticCanRead: mini.constants.mainModelCanReadImages(provider, model.id),
      settingsRoles: sheet.effectiveRoles(), canSelectMainModelDirect: page.data.canSelectMainModelDirect,
      needsVisionModel: page.data.referenceNeedsVisionModel, submitMode: mini.captured.at(-1) }
  }
  return JSON.parse(JSON.stringify(results))
}
