import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { gzipSync } from 'node:zlib'
import { __unpackModelCatalog } from './lib/unpack-web-model-catalog.mjs'
import { runtimeThinkingProfile } from './lib/runtime-thinking-profile.mjs'
import { THINKING_PROFILES as apiProfiles } from '../packages/api/src/thinking-data.ts'
import { THINKING_PROFILES as webProfiles, thinkingProfile, selectionThinkingProfile } from '../apps/web/src/lib/thinking.js'
import * as universal from '../apps/web/src/lib/universalContract.js'
import { miniModelCatalog } from './lib/mini-model-catalog.mjs'
import { packModelCatalog } from './lib/pack-model-catalog.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const require = createRequire(import.meta.url)
const { unpackModelCatalog } = require('../apps/miniprogram/miniprogram/utils/unpack-model-catalog.js')

function assertIndependentContainers(value) {
  const containers = new Set()
  function walk(value) {
    if (!value || typeof value !== 'object') return
    assert.ok(!containers.has(value), 'shared wire references must expand into independent mutable containers')
    containers.add(value)
    Object.values(value).forEach(walk)
  }
  walk(value)
}

function verify(value) {
  const packed = packModelCatalog(value)
  const restored = unpackModelCatalog(JSON.parse(JSON.stringify(packed)))
  assert.equal(JSON.stringify(restored), JSON.stringify(value), 'field values and insertion order must round-trip exactly')
  assert.equal(createHash('sha256').update(JSON.stringify(restored)).digest('hex'), packed.sourceDigest)
  assertIndependentContainers(restored)
  const web = __unpackModelCatalog(packed)
  assert.equal(JSON.stringify(web), JSON.stringify(value))
  assertIndependentContainers(web)
  assert.deepEqual(packModelCatalog(value), packed, 'packing must be deterministic')
  return { packed, restored }
}

test('packing preserves Unicode, primitive values, object order and independent arrays', () => {
  const shared = { roles:['main','vision'], limits:{images:1, maxTokens:2048}, nullable:null, enabled:false }
  const value = {
    modelB:{...shared,label:'科学图研模型🌏版本 B',url:'https://example.org/models/science/B'},
    modelA:{...shared,label:'科学图研模型🌏版本 A',url:'https://example.org/models/science/A'},
    empty:'', numericReferenceLookalikes:['~1.a.0','~','~~模型','@f:suffix','@','^literal','~:1:text','~:f:后缀'], literalNumbers:[0,-1,1.25], numericKeys:{10:'ten',2:'two'},
  }
  const {restored} = verify(value)
  restored.modelA.roles.push('fixture-change')
  restored.modelA.limits.images = 999
  assert.deepEqual(restored.modelB.roles, ['main','vision'])
  assert.equal(restored.modelB.limits.images, 1)
  for (const primitive of [null,true,false,0,-12,1.25,'']) verify(primitive)
})

test('similar nested records round-trip without cyclic bases or shared mutable fields', () => {
  let child = null
  const records = []
  for (let i = 0; i < 30; i++) {
    child = { name: `模型 ${i}`, child, enabled: true }
    records.push({ name: `模型 ${i}`, child, enabled: true, roles: ['main', 'vision'], limits: { images: 3, tokens: 8192 } })
  }
  const { restored } = verify(records)
  restored[1].child.name = 'changed'
  assert.equal(restored[2].child.child.name, '模型 1')
})

test('the decoder still accepts the previous packed format', () => {
  assert.equal(unpackModelCatalog({root:0, nodes:['@0:legacy']}), '@0:legacy')
  const legacy = { root: 0, nodes: [[2, 1, 2, 3], [1, 4, 5], 'legacy', [4, '1.6.6'], 'id', 'roles', 'vision'] }
  assert.deepEqual(unpackModelCatalog(legacy), { id: 'legacy', roles: ['vision', 'vision'] })
})

test('positional array deltas round-trip nested arrays with independent ownership', () => {
  const rows = Array.from({length: 24}, (_, i) => [null, false, {name:'相同🌏'}, ...Array.from({length:30}, (_, j) => j === 15 ? i : j)])
  const {packed, restored} = verify(rows)
  assert.ok(packed.nodes.some(node => typeof node === 'string' && node.startsWith('^')))
  restored[0][2].name = 'changed'
  assert.equal(restored[1][2].name, '相同🌏')
})

test('the full catalog round-trips through the shipped decoder and stays below the unchanged package budget', () => {
  const source = fs.readFileSync(path.join(root,'apps/web/src/lib/staticModelCatalog.js'),'utf8').replace(/export const /g,'const ')
  const value = vm.runInNewContext(source + ';({channels:EXTENDED_MODEL_CHANNELS,registry:STATIC_MODEL_REGISTRY})')
  const {packed} = verify(miniModelCatalog(value))
  const packageRoot = path.join(root,'apps/miniprogram/miniprogram')
  const dataFile = path.join(packageRoot,'utils/static-model-catalog-data.js')
  function bytes(dir) {
    return fs.readdirSync(dir,{withFileTypes:true}).reduce((sum, entry) => {
      const file = path.join(dir,entry.name)
      return sum + (entry.isDirectory() ? bytes(file) : file === dataFile ? 0 : fs.statSync(file).size)
    },0)
  }
  const generated = '// Generated by scripts/sync-model-catalog.mjs. Do not edit by hand.\nmodule.exports = ' + JSON.stringify(packed) + '\n'
  const projected = bytes(packageRoot) + Buffer.byteLength(generated)
  assert.ok(projected < 1.5 * 1024 * 1024, `projected source package ${projected} bytes exceeds existing 1.5 MiB budget`)
})


test('shared presentation metadata remains lossless with the existing shipped codec', () => {
  const original = JSON.parse(fs.readFileSync(path.join(root, 'config/model-presentation.json'), 'utf8'))
  const {restored} = verify(original)
  assert.deepEqual(restored, original)
  assert.deepEqual(require('../apps/miniprogram/miniprogram/utils/model-presentation-data.js'), original)
})

test('Mini evidence projection preserves every execution and selection constraint',()=>{
  const source = fs.readFileSync(path.join(root,'apps/web/src/lib/staticModelCatalog.js'),'utf8').replace(/export const /g,'const ')
  const full = JSON.parse(JSON.stringify(vm.runInNewContext(source+';({channels:EXTENDED_MODEL_CHANNELS,registry:STATIC_MODEL_REGISTRY})')))
  const mini = miniModelCatalog(full)
  assert.deepEqual(mini.channels,full.channels)
  for(const [channel,provider] of Object.entries(full.registry)) {
    assert.deepEqual(mini.registry[channel].defaults,provider.defaults)
    assert.equal(mini.registry[channel].models.length,provider.models.length)
    provider.models.forEach((model,index)=>{
      const result=mini.registry[channel].models[index]
      for(const key of ['id','roles','selectable','disabledReason','requiresEntitlement','entitlement','regions','roleReasons','protocol','expirationDate','expirationAt','releaseOrder']) assert.deepEqual(result[key],model[key],channel+'/'+model.id+'/'+key)
      const caps={...model.capabilities};delete caps.sizeSourceUrls;delete caps.sizeReviewedAt
      assert.deepEqual(result.capabilities,caps,channel+'/'+model.id+'/capabilities')
    })
  }
})

test('standalone Web catalog restores the full source digest and owns every container', () => {
  const source = fs.readFileSync(path.join(root, 'apps/web/src/lib/staticModelCatalog.js'), 'utf8')
  assert.deepEqual([...source.matchAll(/^export const (\w+)/gm)].map(match => match[1]).sort(),
    ['EXTENDED_MODEL_CHANNELS', 'STATIC_MODEL_REGISTRY', 'STATIC_MODEL_REGISTRY_VERSION'])
  const catalog = vm.runInNewContext(source.replace(/export const /g, 'const ') +
    ';({channels: EXTENDED_MODEL_CHANNELS, registry: STATIC_MODEL_REGISTRY})')
  // The packer hashes the complete source JSON before encoding any references.
  const digest = createHash('sha256').update(JSON.stringify(catalog)).digest('hex')
  assert.equal(digest, source.match(/"sourceDigest":"([a-f0-9]{64})"/)[1])
  assertIndependentContainers(catalog)
  assert.ok(Buffer.byteLength(source) <= 320_000)
  assert.ok(gzipSync(source).length < 135_000)
})

test('a public Web array can have the same packed index as private object keys', () => {
  const value = [{ a: 1, b: 2 }, ['a', 'b'], ['a', 'b'], { a: 3, b: 4 }, JSON.parse('{"__proto__":{"data":true}}')]
  const restored = __unpackModelCatalog(packModelCatalog(value))
  assert.deepEqual(restored, value)
  restored[1].push('changed')
  assert.deepEqual(restored[2], ['a', 'b'])
  assertIndependentContainers(restored)
})

test('channel audit manifest lists existing contract and refine sources exactly once', () => {
  const dir = path.join(root, 'config/channel-audit')
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const names = [...manifest.contracts, ...manifest.refineControls]
  assert.equal(new Set(names).size, names.length)
  for (const name of names) assert.ok(fs.statSync(path.join(dir, name)).isFile(), name)
})

test('Web and API thinking profiles reproduce the ordered audit projection with independent nested values', () => {
  const expected = ['domestic', 'global'].flatMap(name => {
    const audit = JSON.parse(fs.readFileSync(path.join(root, 'config/thinking-audit', name + '.json'), 'utf8'))
    return audit.profiles.map(runtimeThinkingProfile)
  })
  const json = JSON.stringify(expected)
  for (const profiles of [apiProfiles, webProfiles]) {
    assert.equal(JSON.stringify(profiles), json)
    assertIndependentContainers(profiles)
  }
  const source = fs.readFileSync(path.join(root, 'apps/web/src/lib/thinking.js'))
  assert.ok(source.length <= 280_000)
  assert.ok(gzipSync(source).length <= 38_000)
})

function linearLookup(profiles, provider, modelId, role, protocol, region) {
  return profiles.find(p => p.provider === provider && p.modelIds.includes(modelId) && p.roles.includes(role) &&
    p.protocols.includes(protocol) && (!p.regions || p.regions.includes(region || 'global')))
}

test('indexed lookup returns the same first profile as the linear scan for every audit identity', () => {
  for (const p of webProfiles) for (const model of p.modelIds) for (const protocol of p.protocols) {
    for (const role of [...new Set([...p.roles, 'main', 'vision', 'image'])]) {
      for (const region of [undefined, '', 'global', 'cn-beijing', ...(p.regions || [])]) {
        const args = [p.provider, model, role, protocol, region]
        assert.equal(thinkingProfile(...args), linearLookup(webProfiles, ...args))
      }
    }
    assert.equal(thinkingProfile(p.provider, model, 'main', 'unknown-protocol'), undefined)
  }
  assert.equal(thinkingProfile('missing-provider', 'missing-model', 'main', 'chat'), undefined)
})

// Run the shared implementation against injected fixtures or a linear lookup
// without changing the public catalog or exporting test hooks.
function isolatedRuntime(profiles, useLinear = false) {
  const source = fs.readFileSync(path.join(root, 'packages/api/src/thinking.ts'), 'utf8')
  const code = stripTypeScriptTypes(source.replace(/^import .*$/gm, '')).replace(/^export /gm, '')
  const context = { ...universal, THINKING_PROFILES: profiles, linear: linearLookup.bind(null, profiles) }
  return vm.runInNewContext(code + (useLinear ? '\nthinkingProfile = linear' : '') +
    '\n;({ thinkingProfile, selectionThinkingProfile })', context)
}

test('overlapping regional and unrestricted profiles keep audit order and the global default', () => {
  const common = { provider: 'test', modelIds: ['x', 'alias'], roles: ['main'], protocols: ['chat'] }
  const profiles = [
    { ...common, regions: ['global', 'us'] }, { ...common, regions: ['us', 'cn'] },
    { ...common, regions: [] }, common, { ...common, regions: ['uk'] },
  ]
  const runtime = isolatedRuntime(profiles)
  for (const model of common.modelIds) for (const region of [undefined, '', 'global', 'us', 'cn', 'uk']) {
    const args = ['test', model, 'main', 'chat', region]
    assert.equal(runtime.thinkingProfile(...args), linearLookup(profiles, ...args))
  }
})

test('custom, Azure and Bedrock route selection agrees with the linear implementation', () => {
  const oracle = isolatedRuntime(webProfiles, true)
  const fixtures = [
    ['openai-chat', 'gpt-5', 'https://api.openai.com/v1', 'bearer'],
    ['openai-responses', 'gpt-5', 'https://example.openai.azure.com/openai/v1', 'api-key', { azure: { deploymentModel: 'gpt-5' } }],
    ['openai-responses', 'gpt-5', 'https://api.openai.com/v1', 'bearer', { imageTool: { provider: 'openai' } }],
    ['anthropic-messages', 'claude-sonnet-4-5-20250929', 'https://api.anthropic.com/v1', 'x-api-key'],
    ['bedrock-converse', universal.BEDROCK_TEXT_MODEL, 'https://bedrock-runtime.us-east-1.amazonaws.com', 'bearer-expiring'],
  ]
  for (const [protocol, modelId, baseUrl, auth, extensions] of fixtures) {
    const connection = { baseUrl, auth, compatibility: 'standard', extensions: JSON.stringify(extensions) }
    const route = { provider: 'custom', protocol, modelId, connection }
    assert.ok(oracle.selectionThinkingProfile(route, 'main'), protocol)
    for (const role of ['main', 'vision', 'image']) for (const variant of [
      route, { ...route, region: 'cn' }, { ...route, modelId: 'missing-model' },
      { ...route, connection: { ...connection, baseUrl: 'https://example.org/v1' } },
      { ...route, connection: { ...connection, extensions: '{' } },
    ]) {
      assert.equal(JSON.stringify(selectionThinkingProfile(variant, role)), JSON.stringify(oracle.selectionThinkingProfile(variant, role)))
    }
  }
})
