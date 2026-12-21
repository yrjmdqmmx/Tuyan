import december21 from '../../../test-support/fixtures/catalog-20261221.json' with {type:'json'}
import assert from 'node:assert/strict'
import test, {afterEach} from 'node:test'
import React, {useState} from 'react'
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react'
import fixture from '../../../test-support/fixtures/catalog-20261214.json' with {type:'json'}
import sizeContracts from '../../../config/image-size-contracts.json' with {type:'json'}
import {resolveImageSize} from '../../../packages/types/src/image-size-contract.ts'
import {STATIC_MODEL_REGISTRY as catalog} from '../src/lib/staticModelCatalog.js'
import {modelCardSpecifications} from '../src/lib/modelCardSpecifications.js'
import {auditedModelLifecycle, removedModel} from '../src/lib/modelAudit.js'
import {modelRetiredFromCatalog} from '../src/lib/modelRegistry.js'
import {modelDeveloper} from '../src/lib/modelPresentation.js'
import {compileThinkingSelection} from '../src/lib/thinking.js'
import {buildThinkingSubmission, reconcileThinkingSettings, roleThinkingProfile} from '../src/lib/thinkingSettings.js'
import ThinkingSettings from '../src/components/ThinkingSettings.jsx'
import {catalogRows} from '../src/workspace/WorkspaceModelCatalog.jsx'
import {WorkspaceModelConfig, WorkspaceModelManager} from '../src/workspace/WorkspaceModelPanels.jsx'
import WorkspaceDrawingSettings from '../src/workspace/WorkspaceDrawingSettings.jsx'
import {modelOption} from '../src/workspace/workspaceModels.js'
import {newDraft} from '../src/workspace/workspaceState.js'
import {chooseMenuOption, menuOptions} from './menu-helpers.mjs'

afterEach(cleanup)
const h = React.createElement
const noon = Date.parse('2026-12-14T12:00:00+08:00')
const registry = {providers: catalog}
const find = (provider, id) => catalog[provider].models.find(model => model.id === id)
const split = key => [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)]
const textModels = fixture.models.filter(row => !row.output.includes('image'))
const imageModels = fixture.models.filter(row => row.output.includes('image'))
// Rendered limits keep each channel's published number; TokenHub and iFlytek publish a verbatim "1M".
const limitText = new Map([[1050000, '≈ 1.1M tokens'], [128000, '128K tokens'], [1048576, '≈ 1M tokens'], [262144, '≈ 262K tokens'],
  ['1M', '1M tokens'], [1000000, '1M tokens'], [393216, '≈ 393K tokens'], [65536, '≈ 66K tokens']])
const iflytek = ['官方文档 · 讯飞星火 · HTTP调用文档', 'https://www.xfyun.cn/doc/spark/HTTP调用文档.html']
const together = ['渠道资料 · Together · 模型列表', 'https://docs.together.ai/docs/serverless/models']
const ark = ['渠道资料 · 火山方舟 · 模型列表（产品文档）', 'https://www.volcengine.com/docs/82379/1330310']
// Machine catalogs (iFlytek's JSON list, Together's Markdown) are evidence only; cards link the public page.
const sourceLinks = {
  'openai/gpt-6.3-astra': ['官方文档 · OpenAI · GPT-6.3 Astra', 'https://developers.openai.com/api/docs/models/gpt-6.3-astra'],
  'runware/openai:gpt@6.3-astra': ['渠道资料 · Runware · GPT-6.3 Astra', 'https://runware.ai/docs/models/openai-gpt-6-3-astra'],
  'bailian/antdigital/ling-3.2-air': ['渠道资料 · 百炼 · Ling 3.2 Air', 'https://help.aliyun.com/zh/model-studio/ling-3-2-air-by-antdigital'],
  'tokenhub/deepseek-v4.1-flash-economy': ['渠道资料 · 腾讯云 · 文档 130051', 'https://cloud.tencent.com/document/product/1823/130051'],
  'iflytek/xopdeepseek41flash1017': iflytek, 'iflytek/xopglm54': iflytek, 'iflytek/xopminimaxm4': iflytek, 'iflytek/xopkimik31pro': iflytek,
  'together/thinkingmachines/Inkling-2-Small': together, 'together/deepseek-ai/DeepSeek-V4.1-Flash-1017-spot': together,
  'gemini/gemini-nano-banana-3': ['官方文档 · Aistudio · Gemini Nano Banana 3', 'https://aistudio.google.com/docs/models/gemini-nano-banana-3'],
  'runware/google:gemini-nano-banana@3': ['渠道资料 · Runware · Gemini Nano Banana 3', 'https://runware.ai/docs/models/google-gemini-nano-banana-3'],
  'fal/google/nano-banana-3': ['渠道资料 · fal · Nano Banana 3 API 文档', 'https://fal.ai/models/google/nano-banana-3/api'],
  'replicate/google/nano-banana-3': ['渠道资料 · Replicate · Nano Banana 3', 'https://replicate.com/google/nano-banana-3'],
  'ark/doubao-seed-evolving': ark, 'ark/deepseek-v4-1-flash-261017': ark, 'ark/deepseek-v4-1-flash-economy-261017': ark, 'ark/deepseek-v4-1-flash-260910': ark,
}
const developers = {
  'openai/gpt-6.3-astra': 'OpenAI', 'runware/openai:gpt@6.3-astra': 'OpenAI', 'bailian/antdigital/ling-3.2-air': '蚂蚁集团',
  'tokenhub/deepseek-v4.1-flash-economy': '深度求索', 'iflytek/xopdeepseek41flash1017': '深度求索', 'iflytek/xopglm54': '智谱',
  'iflytek/xopminimaxm4': 'MiniMax', 'iflytek/xopkimik31pro': '月之暗面', 'together/thinkingmachines/Inkling-2-Small': 'Thinking Machines',
  'together/deepseek-ai/DeepSeek-V4.1-Flash-1017-spot': '深度求索', 'gemini/gemini-nano-banana-3': '谷歌', 'runware/google:gemini-nano-banana@3': '谷歌',
  'fal/google/nano-banana-3': '谷歌', 'replicate/google/nano-banana-3': '谷歌', 'ark/doubao-seed-evolving': '字节跳动',
  'ark/deepseek-v4-1-flash-261017': '深度求索', 'ark/deepseek-v4-1-flash-economy-261017': '深度求索', 'ark/deepseek-v4-1-flash-260910': '深度求索',
}
const manager = (provider, entry) => ({registry: {providers: {[provider]: {...catalog[provider], models: [entry]}}},
  library: {connections: [], models: []}, ready: true, registryStatus: 'ready'})
const configModels = library => ({registry, library, ready: true, busy: false, registryStatus: 'ready', save: async () => assert.fail('no library write without confirmation')})

test('December 14 retires 19 routes as tombstones whose replacements stay on the same channel', t => {
  t.mock.method(Date, 'now', () => noon)
  assert.equal(fixture.removed.length, 19)
  for (const {key, date, source, replacement} of fixture.removed) {
    const [provider, id] = split(key)
    assert.equal(find(provider, id), undefined, key)
    const tombstone = removedModel(provider, id)
    assert.equal(tombstone.stopDate, date, key)
    assert.equal(tombstone.sourceUrl, source, key)
    assert.equal(tombstone.replacementApiId, replacement, key)
    assert.equal(auditedModelLifecycle(provider, id), null, key)
    if (replacement) {
      assert.equal(find(provider, replacement).selectable, true, key)
      assert.equal(tombstone.replacementDisplayName, find(provider, replacement).label, key)
    } else assert.equal(tombstone.replacementDisplayName, null, key)
    for (const query of [id, tombstone.displayName]) {
      assert.deepEqual(catalogRows(registry, {provider, query}).filter(row => row.model.id === id), [], key + ' ' + query)
    }
  }
  // Together tombstones cite the human notice page like every earlier Together retirement.
  for (const key of ['together/deepseek-ai/DeepSeek-V4-Pro-0813', 'together/openai/gpt-oss-120b', 'together/thinkingmachines/Inkling']) {
    assert.equal(removedModel(...split(key)).sourceUrl, 'https://docs.together.ai/docs/deprecations', key)
  }
})

test('saved presets on retired December 14 routes keep their identity and show the reselect hint across reopenings', t => {
  t.mock.method(Date, 'now', () => noon)
  const presets = [
    ['openai', 'gpt-5', 'main', 'svg', 'GPT-5 · 2025-08-07：原型号已不可用，请重新选择。推荐：GPT-6.2 Sol', true],
    ['openai', 'gpt-5-mini', 'vision', 'svg', 'GPT-5-mini · 2025-08-07：原型号已不可用，请重新选择。推荐：GPT-6.1 Terra', true],
    ['together', 'thinkingmachines/Inkling', 'main', 'svg', 'Inkling：原型号已不可用，请重新选择。推荐：Inkling 2 Small', true],
    ['runware', 'openai:gpt@5-mini', 'main', 'svg', 'GPT-5 Mini：原型号已不可用，请重新选择。推荐：GPT-5.4 Mini', true],
    ['tokenhub', 'hy4-preview', 'main', 'svg', 'Hy4 preview：原型号已不可用，请重新选择。', false],
    // TokenDance authorization is unconfirmed here, so Pro is recommended but no switch is offered.
    ['tokendance', 'seedream-5.0-lite', 'image', 'png', 'Seedream 5.0 lite：原型号已不可用，请重新选择。推荐：Seedream 5.0 Pro', false],
  ]
  for (const [provider, id, role, path, hint, switchable] of presets) {
    const library = {connections: [{provider, id: 'connection', label: provider, hasCredential: true}], models: [{id: 'saved', connectionId: 'connection', modelId: id}]}
    const original = structuredClone(library)
    assert.equal(modelOption(library.models[0], library, registry, role, path).reason, hint, id)
    for (const reopen of [1, 2]) {
      const draft = newDraft()
      draft.settings.simple.models = {[role]: {libraryModelId: 'saved', connectionId: 'connection', accessProvider: provider, modelId: id}}
      const before = structuredClone(draft)
      const view = render(h(WorkspaceModelConfig, {models: configModels(library), draft, path, onChange: () => assert.fail('a retired preset is never rewritten')}))
      const notice = screen.getByRole('status')
      assert.ok(notice.textContent.startsWith(hint), id + ' reopen ' + reopen)
      const reselect = within(notice).queryByRole('button', {name: '改选'})
      assert.equal(Boolean(reselect), switchable, id)
      if (reselect) {
        // Choosing a replacement only opens the confirmation; nothing changes until the user confirms.
        fireEvent.click(reselect)
        assert.ok(screen.getByRole('dialog', {name: '确认切换模型'}), id)
        fireEvent.click(screen.getByRole('button', {name: '取消'}))
      }
      assert.deepEqual(draft, before, id)
      view.unmount()
    }
    assert.deepEqual(library, original, id)
  }
})

test('December 14 cards show each channel’s exact facts, public source, developer and an enabled add action', t => {
  t.mock.method(Date, 'now', () => noon)
  assert.equal(fixture.models.length, 14)
  assert.equal(textModels.length, 10)
  assert.equal(imageModels.length, 4)
  assert.equal(fixture.updated.length, 4)
  const rows = [...fixture.models, ...fixture.updated.map(row => december21.updated.find(next => next.provider===row.provider && next.id===row.id) || row)]
  assert.deepEqual(rows.map(row => row.provider + '/' + row.id).sort(), Object.keys(sourceLinks).sort())
  for (const row of rows) {
    const key = row.provider + '/' + row.id, entry = find(row.provider, row.id), image = row.output.includes('image')
    assert.equal(entry.label, row.label, key)
    assert.equal(entry.selectable, true, key)
    assert.equal(modelDeveloper(row.provider, entry).label, developers[key], key)
    const card = modelCardSpecifications(row.provider, entry)
    assert.deepEqual(card.conflicts, [], key + ' carries no inconsistency warning')
    assert.doesNotMatch(card.note, /不一致/, key)
    assert.deepEqual(card.fields.inputModalities.value, row.input, key)
    assert.deepEqual(card.fields.outputModalities.value, row.output, key)
    assert.equal(card.fields.totalContextTokens.value, row.context, key)
    assert.equal(card.fields.maxOutputTokens.value, row.maxOutput, key)
    const [title, href] = sourceLinks[key]
    assert.equal(card.sources[0], href, key)
    const view = render(h(WorkspaceModelManager, {models: manager(row.provider, entry)}))
    const article = within(view.getByRole('article'))
    assert.equal(view.container.querySelector('h3').textContent, row.label, key)
    // Image channels publish no token limits; Gemini publishes an output limit but no total window.
    const context = image && row.provider !== 'gemini' ? '不适用' : '未公布'
    assert.equal(article.getByText('上下文窗口').nextElementSibling.textContent, limitText.get(row.context) ?? context, key)
    assert.equal(article.getByText('最大输出').nextElementSibling.textContent, limitText.get(row.maxOutput) ?? (image ? '不适用' : '未公布'), key)
    assert.equal(article.getByRole('link', {name: title}).getAttribute('href'), href, key)
    assert.equal(article.getByRole('button', {name: /^添加 /}).disabled, false, key)
    assert.doesNotMatch(view.container.textContent, /开发方待确认/, key)
    view.unmount()
  }
  assert.equal(modelCardSpecifications('gemini', find('gemini', 'gemini-nano-banana-3')).fields.totalContextTokens.state, 'unknown')
  for (const row of imageModels.filter(row => row.provider !== 'gemini')) {
    assert.equal(modelCardSpecifications(row.provider, find(row.provider, row.id)).fields.totalContextTokens.state, 'not-applicable', row.provider)
  }
})

test('OpenAI GPT-4o and GPT-4.1 carry the January 14 cutoff with GPT-6 Luna and are never rewritten automatically', t => {
  const cutoff = Date.parse('2027-01-14')
  const clock = t.mock.method(Date, 'now', () => noon)
  assert.deepEqual(fixture.lifecycle.map(row => row.key), ['openai/gpt-4o', 'openai/gpt-4o-mini', 'openai/gpt-4.1', 'openai/gpt-4.1-mini'])
  assert.equal(find('openai', 'gpt-6-luna').selectable, true)
  for (const {key} of fixture.lifecycle) {
    const id = split(key)[1], model = find('openai', id)
    assert.equal(model.expirationDate, '2027-01-14', id)
    const lifecycle = auditedModelLifecycle('openai', id)
    assert.equal(lifecycle.stopDate, '2027-01-14', id)
    assert.equal(lifecycle.message, '将于2027-01-14下线；可改选 GPT-6 Luna', id)
    assert.equal(lifecycle.replacement, 'gpt-6-luna', id)
    assert.deepEqual(modelCardSpecifications('openai', model).lifecycleSources, ['https://developers.openai.com/api/docs/deprecations'], id)
    assert.equal(modelRetiredFromCatalog(model, cutoff - 1), false, id)
    assert.equal(modelRetiredFromCatalog(model, cutoff), true, id)
    const view = render(h(WorkspaceModelManager, {models: manager('openai', model)}))
    const badge = within(view.getByRole('article')).getByText('将下线 2027-01-14')
    assert.match(badge.title, /2027年0?1月14日.*GPT-6 Luna/, id)
    view.unmount()
  }
  const library = {connections: [{provider: 'openai', id: 'connection', label: 'OpenAI', hasCredential: true}], models: [{id: 'saved', connectionId: 'connection', modelId: 'gpt-4o'}]}
  const draft = newDraft()
  draft.settings.simple.models = {main: {libraryModelId: 'saved', connectionId: 'connection', accessProvider: 'openai', modelId: 'gpt-4o'}}
  const before = structuredClone(draft)
  const config = render(h(WorkspaceModelConfig, {models: configModels(library), draft, path: 'svg', onChange: () => assert.fail('no automatic replacement')}))
  assert.match(config.getByText(/^将下线 /).title, /2027年0?1月14日.*GPT-6 Luna/)
  assert.deepEqual(draft, before)
  config.unmount()
  const retiring = () => catalogRows(registry, {provider: 'openai', query: 'gpt-4'}).map(row => row.model.id).filter(id => ['gpt-4o', 'gpt-4.1'].includes(id)).sort()
  clock.mock.mockImplementation(() => cutoff - 1)
  assert.deepEqual(retiring(), ['gpt-4.1', 'gpt-4o'])
  clock.mock.mockImplementation(() => cutoff)
  assert.deepEqual(retiring(), [])
})

function ThinkingHarness({identity, capture}) {
  const [settings, setSettings] = useState(() => reconcileThinkingSettings(null, identity))
  capture(settings)
  return h(ThinkingSettings, {role: 'main', settings, registry: {thinkingContractVersion: 1}, operation: 'generation',
    onChange: (role, selection) => setSettings(current => ({...current, roles: {...current.roles, [role]: selection}}))})
}
const roleIdentity = (provider, modelId) => ({main: {provider, modelId, protocol: find(provider, modelId).protocol}, vision: {provider: '', modelId: ''}, image: {provider: '', modelId: ''}})

test('GPT-6.3 Astra offers five reviewed effort levels on OpenAI and Runware, and an untouched default omits the field', () => {
  const wires = {
    'openai/gpt-6.3-astra': effort => ({reasoning: {effort}}),
    'runware/openai:gpt@6.3-astra': effort => ({reasoning_effort: effort}),
  }
  for (const [key, wire] of Object.entries(wires)) {
    const [provider, id] = split(key)
    const profile = roleThinkingProfile('main', roleIdentity(provider, id).main)
    assert.equal(profile.status, 'supported', key)
    let settings
    const view = render(h(ThinkingHarness, {identity: roleIdentity(provider, id), capture: value => { settings = value }}))
    const control = screen.getByLabelText('主模型 / 规划思考强度')
    assert.deepEqual(menuOptions(control).map(({value, textContent}) => [value, textContent]),
      [['', '默认（未确认）'], ['"low"', '低'], ['"medium"', '中'], ['"high"', '高'], ['"xhigh"', '更高'], ['"max"', '最高']], key)
    assert.deepEqual(buildThinkingSubmission(settings, {thinkingContractVersion: 1}, ['main'], 'generation').thinkingConfig?.roles?.main?.options ?? {}, {}, key)
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
      chooseMenuOption(control, JSON.stringify(effort))
      const submitted = buildThinkingSubmission(settings, {thinkingContractVersion: 1}, ['main'], 'generation')
      assert.deepEqual(compileThinkingSelection(submitted.thinkingConfig.roles.main, 'main').wire, wire(effort), key + ' ' + effort)
    }
    view.unmount()
  }
})

test('other December 14 text models expose no unreviewed thinking controls', () => {
  const others = textModels.filter(row => row.id !== 'gpt-6.3-astra' && row.id !== 'openai:gpt@6.3-astra')
  assert.equal(others.length, 8)
  for (const row of others) {
    assert.equal(roleThinkingProfile('main', roleIdentity(row.provider, row.id).main).status, 'unconfirmed', row.id)
    const view = render(h(ThinkingHarness, {identity: roleIdentity(row.provider, row.id), capture: () => {}}))
    assert.equal(view.container.querySelector('.model-thinking-controls'), null, row.id)
    view.unmount()
  }
})

// Independent transcription of Google's Nano Banana 3 table, shared by Runware's width/height pairs: 1K, 2K, 4K, 8K.
const dimensions = {
  '1:1': ['1024x1024', '2048x2048', '4096x4096', '8192x8192'], '1:4': ['512x2048', '1024x4096', '2048x8192', '4096x16384'],
  '1:8': ['352x2816', '704x5632', '1408x11264', '2816x22528'], '2:3': ['832x1248', '1664x2496', '3328x4992', '6656x9984'],
  '3:2': ['1248x832', '2496x1664', '4992x3328', '9984x6656'], '3:4': ['864x1152', '1752x2336', '3504x4672', '7008x9344'],
  '4:1': ['2048x512', '4096x1024', '8192x2048', '16384x4096'], '4:3': ['1152x864', '2336x1752', '4672x3504', '9344x7008'],
  '4:5': ['895x1120', '1817x2272', '3634x4544', '7268x9088'], '5:4': ['1120x895', '2272x1817', '4544x3634', '9088x7268'],
  '8:1': ['2816x352', '5632x704', '11264x1408', '22528x2816'], '9:16': ['756x1344', '1530x2720', '3060x5440', '6120x10880'],
  '16:9': ['1344x756', '2720x1530', '5440x3060', '10880x6120'], '21:9': ['1493x640', '3061x1312', '6122x2624', '12244x5248'],
}
const replicateRatios = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']

test('Nano Banana 3 drawing settings offer 1K–8K and each channel’s exact ratios, resolving to the published wire values', t => {
  t.mock.method(Date, 'now', () => noon)
  const tiers = ['1K', '2K', '4K', '8K']
  assert.deepEqual(imageModels.map(row => row.provider + '/' + row.id),
    ['gemini/gemini-nano-banana-3', 'runware/google:gemini-nano-banana@3', 'fal/google/nano-banana-3', 'replicate/google/nano-banana-3'])
  let checked = 0
  for (const {provider, id} of imageModels) {
    const key = provider + '/' + id, route = sizeContracts.routes[key]
    const ratios = provider === 'replicate' ? replicateRatios : Object.keys(dimensions)
    for (const editing of [false, true]) {
      const profile = sizeContracts.profiles[editing ? route.editing : route.generation]
      for (const [index, tier] of tiers.entries()) {
        const draft = newDraft()
        draft.mode = 'advanced'
        draft.settings.advanced.models = {image: {accessProvider: provider, modelId: id}}
        draft.settings.advanced.imageSize = tier
        const view = render(h(WorkspaceDrawingSettings, {draft, path: 'png', editing, models: {registry}, onChange: next => { draft.settings.advanced = next }}))
        assert.deepEqual(menuOptions(screen.getByRole('combobox', {name: '清晰度'})).map(option => option.value), ['', ...tiers], key)
        const offered = menuOptions(screen.getByRole('combobox', {name: '比例'})).map(option => option.value)
        assert.equal(offered[0], 'auto', key)
        assert.deepEqual(offered.slice(1).sort(), [...ratios].sort(), key + ' ' + tier)
        for (const ratio of offered) {
          const size = resolveImageSize(profile, ratio, tier)
          assert.equal(size.resolution, tier, key)
          if (provider === 'gemini' || provider === 'runware') {
            assert.equal(size.size, ratio === 'auto' ? undefined : dimensions[ratio][index], key + ' ' + ratio + ' ' + tier)
          } else if (ratio !== 'auto') assert.equal(size.aspectRatio, ratio, key + ' ' + ratio)
          checked++
        }
        view.unmount()
      }
    }
  }
  // Replicate never offers the extreme ratios that only Google, Runware and fal publish.
  for (const ratio of ['1:4', '4:1', '1:8', '8:1']) assert.throws(() => resolveImageSize(sizeContracts.profiles[sizeContracts.routes['replicate/google/nano-banana-3'].generation], ratio, '1K'), ratio)
  assert.equal(checked, 2 * 4 * (15 * 3 + 11))
})

test('TokenDance keeps Seedream 5.0 Pro as the image default and no longer lists Lite', t => {
  t.mock.method(Date, 'now', () => noon)
  assert.equal(catalog.tokendance.defaults.image, 'seedream-5.0-pro')
  assert.equal(find('tokendance', 'seedream-5.0-lite'), undefined)
  assert.equal(find('tokendance', 'seedream-5.0-pro').selectable, true)
  const ids = catalogRows(registry, {provider: 'tokendance', query: 'seedream-5.0'}).map(row => row.model.id)
  assert.ok(ids.includes('seedream-5.0-pro'))
  assert.equal(ids.includes('seedream-5.0-lite'), false)
})
