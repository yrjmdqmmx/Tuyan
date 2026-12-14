const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {createRequire} = require('node:module')
const {loadComponent} = require('./helpers/component.cjs')
const {STATIC_MODEL_REGISTRY} = require('../miniprogram/utils/static-model-catalog.js')
const {removedModel, removedModelHint, auditedModelSpecs, auditedModelLifecycle} = require('../miniprogram/utils/model-audit.js')
const {buildAspectRatioOptions} = require('../miniprogram/utils/aspect-ratios.js')
const {normalizeModelRegistry} = require('../miniprogram/utils/model-registry.js')
const fixture = require('../../../test-support/fixtures/catalog-20261214.json')

const noon = Date.parse('2026-12-14T12:00:00+08:00')
const pickerFile = path.join(__dirname, '../miniprogram/components/model-picker/model-picker.js')
const split = key => [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)]
const find = (provider, id) => STATIC_MODEL_REGISTRY[provider].models.find(model => model.id === id)

function presenter() {
  const context = {Component() {}, exports: {}, require: createRequire(pickerFile)}
  vm.runInNewContext(fs.readFileSync(pickerFile, 'utf8') + '\nthis.present = presentModel', context, {filename: pickerFile})
  return context.present
}
// presentModel runs in its own vm realm, so compare plain JSON values.
const plain = value => JSON.parse(JSON.stringify(value))

function useStaticRegistry(t) {
  const store = require('../miniprogram/utils/model-registry-store.js').getModelRegistryState()
  const previous = store.registry
  store.registry = {providers: STATIC_MODEL_REGISTRY}
  t.after(() => { store.registry = previous })
}

const modality = {text: '文本', image: '图像', video: '视频', audio: '音频', file: '文件'}
// Mini lists modalities in canonical order whatever order the source used.
const words = list => Object.keys(modality).filter(item => list.includes(item)).map(item => modality[item]).join('、')
const limitText = new Map([[1050000, '≈ 1.1M tokens'], [128000, '128K tokens'], [1048576, '≈ 1M tokens'], [262144, '≈ 262K tokens'],
  ['1M', '1M tokens'], [1000000, '1M tokens'], [393216, '≈ 393K tokens'], [65536, '≈ 66K tokens']])
const iflytek = ['https://www.xfyun.cn/doc/spark/HTTP调用文档.html', '官方文档 · 讯飞星火 · HTTP调用文档']
const together = ['https://docs.together.ai/docs/serverless/models', '渠道资料 · Together · 模型列表']
const ark = ['https://www.volcengine.com/docs/82379/1330310', '渠道资料 · 火山方舟 · 模型列表（产品文档）']
// [developer, channel, source]
const cards = {
  'openai/gpt-6.3-astra': ['OpenAI', 'OpenAI', ['https://developers.openai.com/api/docs/models/gpt-6.3-astra', '官方文档 · OpenAI · GPT-6.3 Astra']],
  'runware/openai:gpt@6.3-astra': ['OpenAI', 'Runware', ['https://runware.ai/docs/models/openai-gpt-6-3-astra', '渠道资料 · Runware · GPT-6.3 Astra']],
  'bailian/antdigital/ling-3.2-air': ['蚂蚁集团', '阿里云百炼', ['https://help.aliyun.com/zh/model-studio/ling-3-2-air-by-antdigital', '渠道资料 · 百炼 · Ling 3.2 Air']],
  'tokenhub/deepseek-v4.1-flash-economy': ['深度求索', '腾讯 TokenHub', ['https://cloud.tencent.com/document/product/1823/130051', '渠道资料 · 腾讯云 · 文档 130051']],
  'iflytek/xopdeepseek41flash1017': ['深度求索', '讯飞星辰 MaaS', iflytek],
  'iflytek/xopglm54': ['智谱', '讯飞星辰 MaaS', iflytek],
  'iflytek/xopminimaxm4': ['MiniMax', '讯飞星辰 MaaS', iflytek],
  'iflytek/xopkimik31pro': ['月之暗面', '讯飞星辰 MaaS', iflytek],
  'together/thinkingmachines/Inkling-2-Small': ['Thinking Machines', 'Together AI', together],
  'together/deepseek-ai/DeepSeek-V4.1-Flash-1017-spot': ['深度求索', 'Together AI', together],
  'gemini/gemini-nano-banana-3': ['谷歌', 'Google', ['https://aistudio.google.com/docs/models/gemini-nano-banana-3', '官方文档 · Aistudio · Gemini Nano Banana 3']],
  'runware/google:gemini-nano-banana@3': ['谷歌', 'Runware', ['https://runware.ai/docs/models/google-gemini-nano-banana-3', '渠道资料 · Runware · Gemini Nano Banana 3']],
  'fal/google/nano-banana-3': ['谷歌', 'fal', ['https://fal.ai/models/google/nano-banana-3/api', '渠道资料 · fal · Nano Banana 3 API 文档']],
  'replicate/google/nano-banana-3': ['谷歌', 'Replicate', ['https://replicate.com/google/nano-banana-3', '渠道资料 · Replicate · Nano Banana 3']],
  'ark/doubao-seed-evolving': ['字节跳动', '火山方舟', ark],
  'ark/deepseek-v4-1-flash-261017': ['深度求索', '火山方舟', ark],
  'ark/deepseek-v4-1-flash-economy-261017': ['深度求索', '火山方舟', ark],
  'ark/deepseek-v4-1-flash-260910': ['深度求索', '火山方舟', ark],
}

test('Mini cards show the exact December 14 facts, public sources and developers without conflict notes', t => {
  t.mock.method(Date, 'now', () => noon)
  const present = presenter()
  const rows = [...fixture.models, ...fixture.updated]
  assert.deepEqual(rows.map(row => row.provider + '/' + row.id).sort(), Object.keys(cards).sort())
  for (const row of rows) {
    const key = row.provider + '/' + row.id, [vendor, channel, source] = cards[key], image = row.output.includes('image')
    const model = find(row.provider, row.id)
    assert.equal(model.selectable, true, key)
    const card = present(model, '', '', row.provider)
    assert.equal(card.label, row.label, key)
    assert.equal(card.vendorLabel, vendor, key)
    assert.notEqual(card.vendorLabel, '开发方待确认', key)
    assert.equal(card.channelLabel, channel, key)
    // Image channels publish no token limits; Gemini publishes an output limit but no total window.
    const context = limitText.get(row.context) ?? (image && row.provider !== 'gemini' ? '不适用' : '未公布')
    const maxOutput = limitText.get(row.maxOutput) ?? (image ? '不适用' : '未公布')
    assert.deepEqual(plain(card.specRows.map(item => [item.label, item.value])),
      [['输入', words(row.input)], ['输出', words(row.output)], ['上下文窗口', context], ['最大输出', maxOutput]], key)
    assert.deepEqual(plain(card.specSources.map(item => [item.url, item.label])), [source], key)
    assert.equal(card.capabilityText, image ? '生图 · 编辑 · 1K / 2K / 4K / 8K' : row.input.includes('image') ? '文本 · 视觉理解' : '文本', key)
    if (fixture.models.includes(row)) assert.equal(card.availabilityNotes, '2026-12-14 官方目录核对；账户权限与真实调用未验证。', key)
    assert.equal(card.scheduled, false, key)
    assert.equal(card.retirementMessage, '', key)
    assert.doesNotMatch(card.availabilityNotes + auditedModelSpecs(row.provider, row.id).note, /不一致|待确认/, key)
  }
})

test('Mini names every December 14 retirement and its same-channel replacement', t => {
  t.mock.method(Date, 'now', () => noon)
  assert.equal(fixture.removed.length, 19)
  for (const {key, replacement} of fixture.removed) {
    const [provider, id] = split(key)
    assert.equal(find(provider, id), undefined, key)
    const tombstone = removedModel(provider, id)
    assert.equal(tombstone.replacementApiId, replacement, key)
    assert.equal(auditedModelLifecycle(provider, id), null, key)
    const recommended = replacement ? '推荐：' + find(provider, replacement).label : ''
    assert.equal(removedModelHint(provider, id), tombstone.displayName + '：原型号已不可用，请重新选择。' + recommended, key)
  }
})

test('Mini keeps saved retired December 14 presets with the reselect hint and never offers them in the picker', t => {
  t.mock.method(Date, 'now', () => noon)
  useStaticRegistry(t)
  const normalized = normalizeModelRegistry({registryVersion: 'catalog-20261214', supportsModelRoutes: true, routeContractVersion: 1, providers: {...STATIC_MODEL_REGISTRY, openrouter: STATIC_MODEL_REGISTRY.openai}})
  const presets = [
    ['openai', 'gpt-5', 'main', 'GPT-5 · 2025-08-07：原型号已不可用，请重新选择。推荐：GPT-6.2 Sol'],
    ['together', 'thinkingmachines/Inkling', 'main', 'Inkling：原型号已不可用，请重新选择。推荐：Inkling 2 Small'],
    ['runware', 'openai:gpt@5-mini', 'main', 'GPT-5 Mini：原型号已不可用，请重新选择。推荐：GPT-5.4 Mini'],
    ['tokenhub', 'hy4-preview', 'main', 'Hy4 preview：原型号已不可用，请重新选择。'],
  ]
  for (const [provider, modelId, role, hint] of presets) {
    const settings = {
      configurationMode: 'advanced', simpleProvider: provider, outputFormat: 'svg', imageSize: '2K', aspectRatio: '1:1', providerRegions: {},
      modelRoutes: {
        main: {accessProvider: 'bailian', modelId: 'qwen3.5-plus'},
        image: {accessProvider: 'bailian', modelId: 'wan2.7-image-pro'},
        vision: {accessProvider: '', modelId: ''},
        [role]: {accessProvider: provider, modelId},
      },
    }
    const saved = JSON.stringify(settings)
    for (let reopen = 0; reopen < 2; reopen++) {
      const original = JSON.parse(saved)
      const sheet = loadComponent('components/generation-settings-sheet/generation-settings-sheet.js')
      Object.assign(sheet.instance.properties, {settings: original, purpose: 'create', executionRoles: [], apiKeys: {}, manualReferenceIds: []})
      sheet.instance.resetDraft()
      const row = sheet.instance.data.routeRows.find(item => item.role === role)
      assert.equal(row.removedHint, hint, modelId)
      assert.equal(row.modelLabel, '请选择', modelId)
      assert.equal(JSON.stringify(sheet.instance.data.draft.modelRoutes), JSON.stringify(original.modelRoutes), modelId)
      assert.equal(JSON.stringify(original), saved, modelId)
      assert.deepEqual(sheet.events, [], modelId)

      const picker = loadComponent('components/model-picker/model-picker.js')
      picker.instance.getRegistry = () => normalized
      Object.assign(picker.instance.properties, {selectedProvider: provider, selectedModel: modelId, role, outputFormat: 'svg'})
      picker.instance.resetFlow()
      assert.equal(picker.instance.data.removedHint, hint, modelId)
      picker.instance.selectProvider({currentTarget: {dataset: {provider}}})
      const vendors = picker.instance.data.vendorCards.map(card => card.vendor)
      assert.ok(vendors.length > 0, modelId)
      for (const vendor of vendors) {
        picker.instance.selectVendor({currentTarget: {dataset: {vendor}}})
        picker.instance.setCatalogMode({currentTarget: {dataset: {mode: 'all'}}})
        for (const query of [modelId, removedModel(provider, modelId).displayName]) {
          picker.instance.onSearch({detail: {value: query}})
          assert.equal(picker.instance.data.visibleCompatibleModels.some(item => item.id === modelId), false, `${modelId} ${vendor} ${query}`)
        }
      }
      assert.equal(picker.instance.data.removedHint, hint, modelId)
      assert.equal(picker.instance.properties.selectedModel, modelId)
      assert.deepEqual(picker.events, [], modelId)
    }
  }
})

test('Mini OpenAI GPT-4o and GPT-4.1 carry the January 14 deadline and GPT-6 Luna replacement', t => {
  const clock = t.mock.method(Date, 'now', () => noon)
  const present = presenter()
  const notice = '将于2027年01月14日下线；可改选 GPT-6 Luna'
  const source = {url: 'https://developers.openai.com/api/docs/deprecations', label: '下线公告 · OpenAI · 模型下线公告'}
  for (const {key} of fixture.lifecycle) {
    const id = split(key)[1]
    const card = present(find('openai', id), '', '', 'openai')
    assert.equal(card.retirementDate, '2027-01-14', id)
    assert.equal(card.scheduled, true, id)
    assert.equal(card.retirementMessage, notice, id)
    assert.deepEqual(plain(card.retirementSource), source, id)
    assert.match(card.availabilityNotes, /官方到期日：2027-01-14 · 迁移目标：gpt-6-luna$/, id)
    assert.deepEqual(auditedModelSpecs('openai', id).retirementSources, [source.url], id)
    assert.equal(auditedModelLifecycle('openai', id).label, '将下线', id)
  }
  const picker = loadComponent('components/model-picker/model-picker.js')
  picker.instance.getRegistry = () => ({providers: STATIC_MODEL_REGISTRY})
  Object.assign(picker.instance.properties, {selectedProvider: 'openai', selectedModel: 'gpt-4o', role: 'main', outputFormat: 'svg'})
  picker.instance.resetFlow()
  picker.instance.showModels()
  assert.equal(picker.instance.data.removedHint, '')
  const listed = new Map(picker.instance.data.visibleCompatibleModels.map(row => [row.id, row]))
  assert.equal(listed.get('gpt-4o').scheduled, true)
  assert.equal(listed.get('gpt-4o').retirementMessage, notice)
  assert.equal(listed.get('gpt-6-luna').scheduled, false)
  assert.equal(listed.get('gpt-6-luna').disabled, false)
  assert.deepEqual(picker.events, [])

  const cutoff = Date.parse('2027-01-14')
  clock.mock.mockImplementation(() => cutoff - 1)
  assert.equal(removedModel('openai', 'gpt-4o'), null)
  clock.mock.mockImplementation(() => cutoff)
  for (const {key} of fixture.lifecycle) assert.equal(auditedModelLifecycle('openai', split(key)[1]), null, key)
})

test('Mini generation settings expose 1K–8K and each Nano Banana 3 channel’s ratios from the contract', t => {
  t.mock.method(Date, 'now', () => noon)
  useStaticRegistry(t)
  const tiers = [['1K', '1K（标准）'], ['2K', '2K（高清）'], ['4K', '4K（超清）'], ['8K', '8K']]
  const wide = ['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9']
  const replicate = ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9']
  let checked = 0
  for (const {provider, id} of fixture.models.filter(row => row.output.includes('image'))) {
    const model = find(provider, id), key = provider + '/' + id
    assert.ok(model.roles.includes('image'), key)
    for (const purpose of ['create', 'refine']) {
      const sheet = loadComponent('components/generation-settings-sheet/generation-settings-sheet.js')
      Object.assign(sheet.instance.properties, {
        settings: {
          configurationMode: 'advanced', simpleProvider: provider, outputFormat: 'png', imageSize: '2K', aspectRatio: 'auto', providerRegions: {},
          modelRoutes: {main: {accessProvider: 'bailian', modelId: 'qwen3.5-plus'}, image: {accessProvider: provider, modelId: id}, vision: {accessProvider: '', modelId: ''}},
        },
        purpose, executionRoles: [], apiKeys: {}, manualReferenceIds: [],
      })
      sheet.instance.resetDraft()
      const row = sheet.instance.data.routeRows.find(item => item.role === 'image')
      assert.equal(row.removedHint, '', key)
      assert.equal(row.modelLabel, model.label, key)
      assert.deepEqual(sheet.instance.data.resolutionOptions.map(({value, label}) => [value, label]), tiers, `${purpose} ${key}`)
      for (let index = 0; index < tiers.length; index++) {
        sheet.instance.onResolutionChange({detail: {value: String(index)}})
        const {draft, ratioOptions} = sheet.instance.data
        assert.equal(draft.imageSize, tiers[index][0], key)
        const values = ratioOptions.map(option => option.value)
        assert.equal(values[0], 'auto', key)
        assert.deepEqual(values.slice(1).sort(), [...(provider === 'replicate' ? replicate : wide)].sort(), `${purpose} ${key} ${draft.imageSize}`)
        const field = purpose === 'refine' ? 'refineAspectRatios' : 'aspectRatios'
        const expected = buildAspectRatioOptions({capabilities: model.capabilities, capabilityField: field, resolution: draft.imageSize}).filter(option => !option.disabled).map(({value, label}) => ({value, label}))
        assert.deepEqual(ratioOptions, expected, `${purpose} ${key} ${draft.imageSize}`)
        sheet.instance.selectRatio({detail: {value: values[values.length - 1]}})
        assert.equal(sheet.instance.data.draft.aspectRatio, values[values.length - 1], key)
        assert.equal(sheet.instance.data.draft.imageSize, tiers[index][0], key)
        checked += values.length
      }
      assert.deepEqual(sheet.events, [])
    }
  }
  assert.equal(checked, 2 * 4 * (15 * 3 + 11))
})
