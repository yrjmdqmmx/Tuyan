import { replayDecember28Notices } from '../../../test-support/catalog-history-20261231.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, {afterEach} from 'node:test'
import React, {useState} from 'react'
import {cleanup, render, screen, within} from '@testing-library/react'
import fixture from '../../../test-support/fixtures/catalog-20261208.json' with {type:'json'}
import sizeContracts from '../../../config/image-size-contracts.json' with {type:'json'}
import {resolveImageSize} from '../../../packages/types/src/image-size-contract.ts'
import {STATIC_MODEL_REGISTRY as catalog} from '../src/lib/staticModelCatalog.js'
import {modelCardSpecifications} from '../src/lib/modelCardSpecifications.js'
import {auditedModelLifecycle, removedModel} from '../src/lib/modelAudit.js'
import {modelRetiredFromCatalog} from '../src/lib/modelRegistry.js'
import {modelDeveloper} from '../src/lib/modelPresentation.js'
import {compileThinkingSelection, validateThinkingOptions} from '../src/lib/thinking.js'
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
const noon = Date.parse('2026-12-08T12:00:00+08:00')
const registry = {providers: catalog}
const find = (provider, id) => catalog[provider].models.find(model => model.id === id)
const textModels = fixture.models.filter(row => !row.output.includes('image'))
const imageModels = fixture.models.filter(row => row.output.includes('image'))
// Rendered limits keep each channel's published number; Ant Ling's "1M" stays a verbatim label.
const limitText = new Map([[1000000, '1M tokens'], ['1M', '1M tokens'], [1048576, '≈ 1M tokens'], [262144, '≈ 262K tokens'], [131072, '≈ 131K tokens'], [65536, '≈ 66K tokens']])
const sourceTitles = {
  'antling/Ling-3.2-air': '官方文档 · 蚂蚁百灵 · Ling',
  'qianfan/glm-5.4': '渠道资料 · 百度千帆 · 模型列表',
  'qianfan/minimax-m4': '渠道资料 · 百度千帆 · 模型列表',
  'bailian/glm-5.4': '渠道资料 · 百炼 · GLM-5.4',
  'bailian/ZHIPU/GLM-5.4': '渠道资料 · 百炼 · GLM-5.4（智谱直供）',
  'bailian/MiniMax/MiniMax-M4': '渠道资料 · 百炼 · MiniMax M4',
  'bailian/stepfun/step-5': '渠道资料 · 百炼 · Step 5',
  'bailian/kimi-k3.1-pro': '渠道资料 · 百炼 · Kimi-K3.1-Pro',
  'bailian/antdigital/Ling-3.1-flash': '渠道资料 · 百炼 · Ling 3.1 Flash（蚂蚁数科）',
  'bailian/vidu/vidu-i2.5-fos_reference2image': '渠道资料 · 百炼 · Vidu i2.5 Fos 参考生图',
  'bailian/vidu/vidu-i2.5-solis_reference2image': '渠道资料 · 百炼 · Vidu i2.5 Solis 参考生图',
  'bailian/kling/kling-v4-image-generation': '渠道资料 · 百炼 · 可灵图像生成 API 参考',
  'bailian/kling/kling-v4-long-image-generation': '渠道资料 · 百炼 · 可灵长图生成 API 参考',
  'bailian/qwen4-35b-a3b': '官方文档 · 百炼 · Qwen4-35B-A3B',
}
const developers = {
  'antling/Ling-3.2-air': '蚂蚁集团', 'qianfan/glm-5.4': '智谱', 'qianfan/minimax-m4': 'MiniMax',
  'bailian/glm-5.4': '智谱', 'bailian/ZHIPU/GLM-5.4': '智谱', 'bailian/MiniMax/MiniMax-M4': 'MiniMax',
  'bailian/stepfun/step-5': '阶跃星辰', 'bailian/kimi-k3.1-pro': '月之暗面', 'bailian/antdigital/Ling-3.1-flash': '蚂蚁集团',
  'bailian/vidu/vidu-i2.5-fos_reference2image': 'Vidu', 'bailian/vidu/vidu-i2.5-solis_reference2image': 'Vidu',
  'bailian/kling/kling-v4-image-generation': 'Kling AI', 'bailian/kling/kling-v4-long-image-generation': 'Kling AI',
  'bailian/qwen4-35b-a3b': '阿里巴巴',
}
const manager = model => ({registry: {providers: {[model.provider]: {...catalog[model.provider], models: [model.entry]}}},
  library: {connections: [], models: []}, ready: true, registryStatus: 'ready'})

test('December 8 retires SiliconFlow Hy4 preview while saved presets keep the original identity', t => {
  t.mock.method(Date, 'now', () => noon)
  assert.deepEqual(fixture.removed, [{key: 'siliconflow/tencent/Hy4-preview', date: '2026-12-07', source: 'https://docs.siliconflow.cn/cn/release-notes/overview', replacement: null}])
  const id = 'tencent/Hy4-preview'
  assert.equal(find('siliconflow', id), undefined)
  // Picker search keeps other channels' Hy4 routes but never offers the retired SiliconFlow identity.
  for (const query of ['Hy4', id, 'Hy4-preview', 'tencent']) {
    assert.deepEqual(catalogRows(registry, {query}).filter(row => row.provider === 'siliconflow' && row.model.id === id), [], query)
    assert.deepEqual(catalogRows(registry, {provider: 'siliconflow', query: 'Hy4-preview'}), [], query)
  }
  assert.deepEqual(removedModel('siliconflow', id), {stopDate: '2026-12-07', sourceUrl: 'https://docs.siliconflow.cn/cn/release-notes/overview',
    displayName: 'Hy4-preview', replacementApiId: null, replacementDisplayName: null})
  assert.equal(auditedModelLifecycle('siliconflow', id), null)
  const library = {connections: [{provider: 'siliconflow', id: 'connection', label: '硅基流动', hasCredential: true}], models: [{id: 'saved', connectionId: 'connection', modelId: id}]}
  const original = structuredClone(library)
  for (const role of ['main', 'vision']) assert.equal(modelOption(library.models[0], library, registry, role, 'svg').reason, 'Hy4-preview：原型号已不可用，请重新选择。', role)
  const models = {registry, library, ready: true, busy: false, registryStatus: 'ready', save: async () => true}
  for (const reopen of [1, 2]) {
    const draft = newDraft()
    draft.settings.simple.models = {main: {libraryModelId: 'saved', connectionId: 'connection', accessProvider: 'siliconflow', modelId: id}}
    const before = structuredClone(draft)
    const view = render(h(WorkspaceModelConfig, {models, draft, path: 'svg', onChange: () => assert.fail('a retired preset is never rewritten')}))
    const notice = screen.getByRole('status')
    assert.equal(notice.textContent, 'Hy4-preview：原型号已不可用，请重新选择。', 'reopen ' + reopen)
    assert.doesNotMatch(notice.textContent, /推荐/)
    assert.deepEqual(draft, before)
    view.unmount()
  }
  assert.deepEqual(library, original)
})

test('December 8 cards show each channel’s exact facts, source, developer and an enabled add action', t => {
  t.mock.method(Date, 'now', () => noon)
  assert.equal(fixture.models.length, 13)
  assert.equal(textModels.length, 9)
  assert.equal(imageModels.length, 4)
  assert.equal(fixture.updated.length, 1)
  for (const row of [...fixture.models, ...fixture.updated]) {
    const key = row.provider + '/' + row.id, entry = find(row.provider, row.id), image = row.output.includes('image')
    assert.equal(entry.label, row.label, key)
    assert.equal(entry.selectable, true, key)
    assert.equal(modelDeveloper(row.provider, entry).label, developers[key], key)
    const card = modelCardSpecifications(row.provider, entry)
    assert.deepEqual(card.conflicts, [], key + ' carries no inconsistency warning')
    assert.doesNotMatch(card.note, /不一致/, key)
    assert.equal(card.checkedAt, '2026-12-08', key)
    assert.deepEqual(card.fields.inputModalities.value, row.input, key)
    assert.deepEqual(card.fields.outputModalities.value, row.output, key)
    const context = row.provider === 'antling' ? '1M' : row.context
    assert.equal(card.fields.totalContextTokens.value, context, key)
    assert.equal(card.fields.maxOutputTokens.value, row.maxOutput, key)
    assert.equal(card.sources[0], row.source, key)
    const view = render(h(WorkspaceModelManager, {models: manager({provider: row.provider, entry})}))
    const article = within(view.getByRole('article'))
    const missing = image ? '不适用' : '未公布'
    assert.equal(article.getByText('上下文窗口').nextElementSibling.textContent, limitText.get(context) ?? missing, key)
    assert.equal(article.getByText('最大输出').nextElementSibling.textContent, limitText.get(row.maxOutput) ?? missing, key)
    const link = article.getByRole('link', {name: sourceTitles[key]})
    assert.equal(link.getAttribute('href'), row.source, key)
    assert.equal(article.getByRole('button', {name: /^添加 /}).disabled, false, key)
    view.unmount()
  }
})

test('December 8 Qwen4-35B-A3B replaces its release-summary unknowns with the dedicated page', t => {
  t.mock.method(Date, 'now', () => noon)
  const card = modelCardSpecifications('bailian', find('bailian', 'qwen4-35b-a3b'))
  assert.deepEqual(Object.fromEntries(Object.entries(card.fields).map(([field, fact]) => [field, [fact.value, fact.state, fact.sourceUrl]])), {
    inputModalities: [['text', 'image', 'video'], 'known', 'https://help.aliyun.com/zh/model-studio/qwen4-35b-a3b'],
    outputModalities: [['text'], 'known', 'https://help.aliyun.com/zh/model-studio/qwen4-35b-a3b'],
    totalContextTokens: [1000000, 'known', 'https://help.aliyun.com/zh/model-studio/qwen4-35b-a3b'],
    maxOutputTokens: [131072, 'known', 'https://help.aliyun.com/zh/model-studio/qwen4-35b-a3b'],
  })
  assert.equal(card.input, '文本、图像、视频')
  assert.equal(card.output, '文本')
  assert.equal(card.maxOutput, '≈ 131K tokens')
})

test('December 8 Qianfan GLM-5.1 and GLM-5.2 keep the December 31 cutoff and suggest same-channel GLM-5.4', t => {
  replayDecember28Notices(t, 'qianfan')
  const cutoff = Date.parse('2026-12-31')
  const clock = t.mock.method(Date, 'now', () => noon)
  assert.equal(find('qianfan', 'glm-5.4').selectable, true)
  for (const id of ['glm-5.1', 'glm-5.2']) {
    const model = find('qianfan', id)
    assert.equal(model.expirationDate, '2026-12-31', id)
    assert.equal(model.lifecycleSourceUrl, 'https://cloud.baidu.com/doc/qianfan/s/zmh4stou3', id)
    assert.equal(model.replacementModelId, 'glm-5.4', id)
    const lifecycle = auditedModelLifecycle('qianfan', id)
    assert.equal(lifecycle.stopDate, '2026-12-31', id)
    assert.equal(lifecycle.message, '将于2026-12-31下线；可改选 GLM-5.4', id)
    assert.equal(lifecycle.replacement, 'glm-5.4', id)
    assert.equal(lifecycle.replacementDisplayName, 'GLM-5.4', id)
    assert.equal(modelRetiredFromCatalog(model, cutoff - 1), false, id)
    assert.equal(modelRetiredFromCatalog(model, cutoff), true, id)
    const view = render(h(WorkspaceModelManager, {models: manager({provider: 'qianfan', entry: model})}))
    const badge = within(view.getByRole('article')).getByText('将下线 2026-12-31')
    assert.match(badge.title, /2026年12月31日.*GLM-5\.4/, id)
    assert.equal(badge.closest('.tw-catalog-title').querySelector('h3').textContent, id === 'glm-5.1' ? 'GLM-5.1' : 'GLM-5.2', id)
    view.unmount()
    const library = {connections: [{provider: 'qianfan', id: 'connection', label: '千帆', hasCredential: true}], models: [{id: 'saved', connectionId: 'connection', modelId: id}]}
    const draft = newDraft()
    draft.settings.simple.models = {main: {libraryModelId: 'saved', connectionId: 'connection', accessProvider: 'qianfan', modelId: id}}
    const before = structuredClone(draft)
    const config = render(h(WorkspaceModelConfig, {models: {registry, library, ready: true, busy: false, registryStatus: 'ready', save: async () => true}, draft, path: 'svg', onChange: () => assert.fail('no automatic replacement')}))
    assert.match(config.getByText(/^将下线 /).title, /2026年12月31日.*GLM-5\.4/, id)
    assert.deepEqual(draft, before)
    config.unmount()
  }
  const retiring = () => catalogRows(registry, {provider: 'qianfan', query: 'glm-5.'}).map(row => row.model.id).filter(id => ['glm-5.1', 'glm-5.2'].includes(id)).sort()
  clock.mock.mockImplementation(() => cutoff - 1)
  assert.deepEqual(retiring(), ['glm-5.1', 'glm-5.2'])
  clock.mock.mockImplementation(() => cutoff)
  assert.deepEqual(retiring(), [])
  assert.deepEqual(catalogRows(registry, {provider: 'qianfan', query: 'glm-5.'}).map(row => row.model.id).filter(id => ['glm-5.1', 'glm-5.2'].includes(id)), [])
})

function ThinkingHarness({identity, capture}) {
  const [settings, setSettings] = useState(() => reconcileThinkingSettings(null, identity))
  capture(settings)
  return h(ThinkingSettings, {role: 'main', settings, registry: {thinkingContractVersion: 1}, operation: 'generation',
    onChange: (role, selection) => setSettings(current => ({...current, roles: {...current.roles, [role]: selection}}))})
}
const identity = modelId => ({main: {provider: 'bailian', modelId, protocol: 'bailian-openai-chat'}, vision: {provider: '', modelId: ''}, image: {provider: '', modelId: ''}})

test('Bailian MiniMax M4 always thinks: effort levels only, no off switch, and an untouched default omits the field', () => {
  const profile = roleThinkingProfile('main', identity('MiniMax/MiniMax-M4').main)
  assert.equal(profile.status, 'supported')
  assert.equal(profile.thinkingCannotDisable, true)
  assert.deepEqual(profile.disabledEffortValues, ['none', 'off'])
  let settings
  render(h(ThinkingHarness, {identity: identity('MiniMax/MiniMax-M4'), capture: value => { settings = value }}))
  const control = screen.getByLabelText('主模型 / 规划思考强度')
  assert.equal(screen.getAllByRole('combobox').length, 1)
  assert.deepEqual(menuOptions(control).map(({value, textContent}) => [value, textContent]),
    [['', '默认（最高）'], ['"low"', '低'], ['"medium"', '中'], ['"high"', '高'], ['"xhigh"', '更高'], ['"max"', '最高']])
  assert.equal(screen.queryByText('关闭'), null)
  assert.equal(screen.queryByLabelText(/思考模式$/), null)
  assert.deepEqual(buildThinkingSubmission(settings, {thinkingContractVersion: 1}, ['main'], 'generation').thinkingConfig?.roles?.main?.options ?? {}, {})
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
    chooseMenuOption(control, JSON.stringify(effort))
    const submitted = buildThinkingSubmission(settings, {thinkingContractVersion: 1}, ['main'], 'generation')
    assert.deepEqual(compileThinkingSelection(submitted.thinkingConfig.roles.main, 'main').wire, {reasoning_effort: effort})
  }
  for (const effort of ['none', 'off']) assert.throws(() => validateThinkingOptions(profile, {effort}), effort)
})

test('other December 8 text models expose no unreviewed thinking controls', () => {
  for (const row of textModels.filter(row => row.id !== 'MiniMax/MiniMax-M4')) {
    const view = render(h(ThinkingHarness, {identity: {main: {provider: row.provider, modelId: row.id, protocol: find(row.provider, row.id).protocol}, vision: {provider: '', modelId: ''}, image: {provider: '', modelId: ''}}, capture: () => {}}))
    assert.equal(view.container.querySelector('.model-thinking-controls'), null, row.id)
    view.unmount()
  }
})

test('December 8 Bailian image models offer only their official resolutions and ratios, each resolving to a legal wire size', () => {
  const expected = {
    'vidu/vidu-i2.5-fos_reference2image': {tiers: ['1K', '2K', '4K'], contract: 'vidu-i25'},
    'vidu/vidu-i2.5-solis_reference2image': {tiers: ['1K', '2K', '4K'], contract: 'vidu-i25'},
    'kling/kling-v4-image-generation': {tiers: ['2K', '4K', '8K'], contract: 'kling-v4', ratios: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9']},
    'kling/kling-v4-long-image-generation': {tiers: ['1K', '2K'], contract: 'kling-v4-long', ratios: ['auto']},
  }
  assert.deepEqual(imageModels.map(row => row.id).sort(), Object.keys(expected).sort())
  let checked = 0
  for (const [id, {tiers, contract, ratios}] of Object.entries(expected)) {
    const route = sizeContracts.routes['bailian/' + id]
    assert.equal(route.generation, contract, id)
    assert.equal(route.editing, contract, id)
    const profile = sizeContracts.profiles[contract]
    for (const editing of [false, true]) {
      for (const tier of tiers) {
        const draft = newDraft()
        draft.mode = 'advanced'
        draft.settings.advanced.models = {image: {accessProvider: 'bailian', modelId: id}}
        draft.settings.advanced.imageSize = tier
        const view = render(h(WorkspaceDrawingSettings, {draft, path: 'png', editing, models: {registry}, onChange: next => { draft.settings.advanced = next }}))
        assert.deepEqual(menuOptions(screen.getByRole('combobox', {name: '清晰度'})).map(option => option.value), ['', ...tiers], id)
        const offered = menuOptions(screen.getByRole('combobox', {name: '比例'})).map(option => option.value)
        if (ratios) assert.deepEqual(offered, ratios, id + ' ' + tier)
        else assert.ok(offered.length > 30 && offered[0] === 'auto', id + ' ' + tier)
        for (const ratio of offered) {
          const size = resolveImageSize(profile, ratio, tier)
          assert.equal(size.resolution, tier)
          if (ratio === 'auto') { assert.equal(size.size, undefined, id); assert.equal(size.aspectRatio, undefined, id) }
          else if (profile.mode === 'pixels') {
            const {width, height} = size
            assert.equal(size.size, width + '*' + height, id)
            assert.equal(width % 16 + height % 16, 0, id + ' ' + ratio)
            assert.ok(Math.max(width, height) <= 3840, id + ' ' + ratio)
            assert.ok(Math.max(width, height) / Math.min(width, height) <= 3, id + ' ' + ratio)
            assert.ok(width * height >= 655360 && width * height <= 8294400, id + ' ' + ratio)
          } else assert.equal(size.aspectRatio, ratio, id)
          checked++
        }
        view.unmount()
      }
    }
  }
  // Long images never send aspect_ratio; Vidu i2.5 never sends the Q3.1-only resolution/aspect_ratio pair.
  assert.throws(() => resolveImageSize(sizeContracts.profiles['kling-v4-long'], '16:9', '1K'))
  assert.throws(() => resolveImageSize(sizeContracts.profiles['kling-v4'], '2:1', '2K'))
  assert.throws(() => resolveImageSize(sizeContracts.profiles['vidu-i25'], '4:1', '1K'))
  assert.ok(checked > 200)
})

test('a lifecycle badge moves under a short hyphenated card name instead of splitting it at the hyphen', () => {
  // jsdom has no layout; the 2026-12-08 screenshots verified GLM-5.2 stays on one line at 1440px.
  const css = fs.readFileSync(new URL('../src/workspace/workspaceModels.css', import.meta.url), 'utf8')
  assert.match(css, /\.tw-catalog-title \{ flex-wrap:wrap; \}/)
  assert.match(css, /\.tw-catalog-title h3 \{ flex:1 1 auto; \}/)
})
