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
const fixture = require('../../../test-support/fixtures/catalog-20261208.json')

const noon = Date.parse('2026-12-08T12:00:00+08:00')
const pickerFile = path.join(__dirname, '../miniprogram/components/model-picker/model-picker.js')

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

const textNote = '2026-12-08 官方目录核对；账户权限与真实调用未验证。'
const imageNote = '北京业务空间，图研每次生成一张图片，精修可传一张原图。'
const cards = {
  'antling/Ling-3.2-air': ['Ling-3.2-air', '蚂蚁集团', '蚂蚁百灵', ['文本、图像、视频', '文本', '1M tokens', '≈ 262K tokens'], 'https://developer.ant-ling.com/zh-CN/docs/models/ling/', '官方文档 · 蚂蚁百灵 · Ling', '文本', textNote],
  'qianfan/glm-5.4': ['GLM-5.4', '智谱', '百度千帆', ['文本', '文本', '1M tokens', '≈ 131K tokens'], 'https://cloud.baidu.com/doc/qianfan/s/rmh4stp0j', '渠道资料 · 百度千帆 · 模型列表', '文本', textNote],
  'qianfan/minimax-m4': ['MiniMax-M4', 'MiniMax', '百度千帆', ['文本', '文本', '1M tokens', '≈ 262K tokens'], 'https://cloud.baidu.com/doc/qianfan/s/rmh4stp0j', '渠道资料 · 百度千帆 · 模型列表', '文本', textNote],
  'bailian/glm-5.4': ['GLM-5.4', '智谱', '阿里云百炼', ['文本、图像', '文本', '≈ 1M tokens', '≈ 131K tokens'], 'https://help.aliyun.com/zh/model-studio/glm-5-4', '渠道资料 · 百炼 · GLM-5.4', '文本 · 视觉理解', textNote],
  'bailian/ZHIPU/GLM-5.4': ['GLM-5.4', '智谱', '阿里云百炼', ['文本、图像、视频、文件', '文本', '≈ 1M tokens', '≈ 131K tokens'], 'https://help.aliyun.com/zh/model-studio/glm-5-4-by-zhipu', '渠道资料 · 百炼 · GLM-5.4（智谱直供）', '文本 · 视觉理解', textNote],
  'bailian/MiniMax/MiniMax-M4': ['MiniMax M4', 'MiniMax', '阿里云百炼', ['文本、图像、视频', '文本', '≈ 1M tokens', '未公布'], 'https://help.aliyun.com/zh/model-studio/minimax-m4', '渠道资料 · 百炼 · MiniMax M4', '文本 · 视觉理解', '始终开启思考，默认 max；支持 low、medium、high、xhigh、max。'],
  'bailian/stepfun/step-5': ['Step 5', '阶跃星辰', '阿里云百炼', ['文本、图像、视频', '文本', '≈ 1M tokens', '≈ 66K tokens'], 'https://help.aliyun.com/zh/model-studio/step-5', '渠道资料 · 百炼 · Step 5', '文本 · 视觉理解', textNote],
  'bailian/kimi-k3.1-pro': ['Kimi-K3.1-Pro', '月之暗面', '阿里云百炼', ['文本、图像', '文本', '≈ 1M tokens', '≈ 1M tokens'], 'https://help.aliyun.com/zh/model-studio/kimi-k3-1-pro', '渠道资料 · 百炼 · Kimi-K3.1-Pro', '文本 · 视觉理解', textNote],
  'bailian/antdigital/Ling-3.1-flash': ['Ling-3.1-flash', '蚂蚁集团', '阿里云百炼', ['文本', '文本', '≈ 1M tokens', '≈ 262K tokens'], 'https://help.aliyun.com/zh/model-studio/ling-3-1-flash-by-antdigital', '渠道资料 · 百炼 · Ling 3.1 Flash（蚂蚁数科）', '文本', textNote],
  'bailian/vidu/vidu-i2.5-fos_reference2image': ['Vidu i2.5 Fos', 'Vidu', '阿里云百炼', ['文本、图像', '图像', '不适用', '不适用'], 'https://help.aliyun.com/zh/model-studio/vidu-i2-5-fos-reference2image', '渠道资料 · 百炼 · Vidu i2.5 Fos 参考生图', '生图 · 编辑', imageNote],
  'bailian/vidu/vidu-i2.5-solis_reference2image': ['Vidu i2.5 Solis', 'Vidu', '阿里云百炼', ['文本、图像', '图像', '不适用', '不适用'], 'https://help.aliyun.com/zh/model-studio/vidu-i2-5-solis-reference2image', '渠道资料 · 百炼 · Vidu i2.5 Solis 参考生图', '生图 · 编辑', imageNote],
  'bailian/kling/kling-v4-image-generation': ['Kling V4', 'Kling AI', '阿里云百炼', ['文本、图像', '图像', '不适用', '不适用'], 'https://help.aliyun.com/zh/model-studio/kling-image-generation-api-reference', '渠道资料 · 百炼 · 可灵图像生成 API 参考', '生图 · 编辑 · 2K / 4K / 8K', imageNote],
  'bailian/kling/kling-v4-long-image-generation': ['Kling V4 长图', 'Kling AI', '阿里云百炼', ['文本、图像', '图像', '不适用', '不适用'], 'https://help.aliyun.com/zh/model-studio/kling-long-image-generation-api-reference', '渠道资料 · 百炼 · 可灵长图生成 API 参考', '生图 · 编辑', imageNote + '使用网页设计场景，原图作为主体参考。'],
  'bailian/qwen4-35b-a3b': ['Qwen4-35B-A3B', '阿里巴巴', '阿里云百炼', ['文本、图像、视频', '文本', '1M tokens', '≈ 131K tokens'], 'https://help.aliyun.com/zh/model-studio/qwen4-35b-a3b', '官方文档 · 百炼 · Qwen4-35B-A3B', '文本 · 视觉理解', textNote],
}

test('Mini retires the saved SiliconFlow Hy4 preview without a replacement or a hidden draft change', t => {
  t.mock.method(Date, 'now', () => noon)
  useStaticRegistry(t)
  const provider = 'siliconflow', modelId = 'tencent/Hy4-preview'
  const hint = 'Hy4-preview：原型号已不可用，请重新选择。'
  assert.deepEqual(fixture.removed, [{key: provider + '/' + modelId, date: '2026-12-07', source: 'https://docs.siliconflow.cn/cn/release-notes/overview', replacement: null}])
  assert.equal(STATIC_MODEL_REGISTRY[provider].models.some(model => model.id === modelId), false)
  assert.equal(removedModelHint(provider, modelId), hint)
  const tombstone = removedModel(provider, modelId)
  assert.equal(tombstone.displayName, 'Hy4-preview')
  assert.equal(tombstone.replacementApiId, null)
  assert.equal(tombstone.replacementDisplayName, null)
  assert.equal(auditedModelLifecycle(provider, modelId), null)
  const normalized = normalizeModelRegistry({registryVersion: 'catalog-20261208', supportsModelRoutes: true, routeContractVersion: 1, providers: {...STATIC_MODEL_REGISTRY, openrouter: STATIC_MODEL_REGISTRY.openai}})
  for (const role of ['main', 'vision']) {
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
      assert.equal(row.removedHint, hint)
      assert.equal(row.replacement, '')
      assert.equal(row.modelLabel, '请选择')
      assert.equal(JSON.stringify(sheet.instance.data.draft.modelRoutes), JSON.stringify(original.modelRoutes))
      assert.equal(JSON.stringify(original), saved)
      assert.deepEqual(sheet.events, [])

      const picker = loadComponent('components/model-picker/model-picker.js')
      picker.instance.getRegistry = () => normalized
      Object.assign(picker.instance.properties, {selectedProvider: provider, selectedModel: modelId, role, outputFormat: 'svg'})
      picker.instance.resetFlow()
      assert.equal(picker.instance.data.removedHint, hint)
      assert.equal(picker.instance.data.savedReplacement, '')
      assert.equal(picker.instance.data.activeProvider, provider)
      // Hy4 was SiliconFlow's only Tencent model, so no Tencent developer remains and no developer's full list finds it.
      picker.instance.selectProvider({currentTarget: {dataset: {provider}}})
      const vendors = picker.instance.data.vendorCards.map(card => card.vendor)
      assert.ok(vendors.length > 0)
      assert.equal(vendors.includes('腾讯'), false)
      assert.equal(picker.instance.data.removedHint, hint)
      for (const vendor of vendors) {
        picker.instance.selectVendor({currentTarget: {dataset: {vendor}}})
        picker.instance.setCatalogMode({currentTarget: {dataset: {mode: 'all'}}})
        picker.instance.onSearch({detail: {value: ''}})
        assert.ok(picker.instance.data.compatibleCount > 0, vendor)
        for (const query of ['Hy4', 'Hy4-preview', modelId, 'tencent']) {
          picker.instance.onSearch({detail: {value: query}})
          assert.equal(picker.instance.data.compatibleCount, 0, `${vendor} ${query}`)
          assert.deepEqual(picker.instance.data.visibleCompatibleModels, [], `${vendor} ${query}`)
        }
      }
      picker.instance.selectVendor({currentTarget: {dataset: {vendor: '智谱'}}})
      picker.instance.onSearch({detail: {value: 'GLM'}})
      assert.ok(picker.instance.data.compatibleCount > 0)
      assert.equal(picker.instance.properties.selectedModel, modelId)
      assert.deepEqual(picker.events, [])
    }
  }
})

test('Mini cards show the exact December 8 facts, sources and developers without conflict notes', t => {
  t.mock.method(Date, 'now', () => noon)
  const present = presenter()
  const keys = [...fixture.models, ...fixture.updated].map(row => row.provider + '/' + row.id)
  assert.deepEqual(keys.sort(), Object.keys(cards).sort())
  for (const [key, [label, vendor, channel, values, url, sourceLabel, capability, notes]] of Object.entries(cards)) {
    const provider = key.slice(0, key.indexOf('/')), id = key.slice(provider.length + 1)
    const model = STATIC_MODEL_REGISTRY[provider].models.find(row => row.id === id)
    assert.ok(model, key)
    assert.equal(model.selectable, true, key)
    const card = present(model, '', '', provider)
    assert.equal(card.label, label, key)
    assert.equal(card.vendorLabel, vendor, key)
    assert.equal(card.channelLabel, channel, key)
    assert.deepEqual(plain(card.specRows.map(row => [row.label, row.value])), [['输入', values[0]], ['输出', values[1]], ['上下文窗口', values[2]], ['最大输出', values[3]]], key)
    assert.deepEqual(plain(card.specSources.map(source => [source.url, source.label])), [[url, sourceLabel]], key)
    assert.equal(card.capabilityText, capability, key)
    assert.equal(card.availabilityNotes, notes, key)
    assert.equal(card.scheduled, false, key)
    assert.equal(card.retirementMessage, '', key)
    assert.doesNotMatch(card.availabilityNotes + auditedModelSpecs(provider, id).note, /不一致|待确认/, key)
  }
})

test('Mini Qianfan GLM-5.1 and GLM-5.2 carry the December 31 deadline and GLM-5.4 replacement', t => {
  const clock = t.mock.method(Date, 'now', () => noon)
  const present = presenter()
  const notice = '将于2026年12月31日下线；可改选 GLM-5.4'
  const source = {url: 'https://cloud.baidu.com/doc/qianfan/s/zmh4stou3', label: '下线公告 · 百度千帆 · 模型版本升级及退役机制'}
  for (const id of ['glm-5.1', 'glm-5.2']) {
    const model = STATIC_MODEL_REGISTRY.qianfan.models.find(row => row.id === id)
    const card = present(model, '', '', 'qianfan')
    assert.equal(card.retirementDate, '2026-12-31', id)
    assert.equal(card.scheduled, true, id)
    assert.equal(card.retirementMessage, notice, id)
    assert.deepEqual(plain(card.retirementSource), source, id)
    assert.match(card.availabilityNotes, /官方到期日：2026-12-31 · 迁移目标：glm-5\.4$/, id)
    assert.equal(auditedModelLifecycle('qianfan', id).label, '将下线', id)
  }

  const picker = loadComponent('components/model-picker/model-picker.js')
  picker.instance.getRegistry = () => ({providers: STATIC_MODEL_REGISTRY})
  Object.assign(picker.instance.properties, {selectedProvider: 'qianfan', selectedModel: 'glm-5.2', role: 'main', outputFormat: 'svg'})
  picker.instance.resetFlow()
  picker.instance.showModels()
  assert.equal(picker.instance.data.removedHint, '')
  const listed = new Map(picker.instance.data.visibleCompatibleModels.map(row => [row.id, row]))
  for (const id of ['glm-5.1', 'glm-5.2']) {
    assert.equal(listed.get(id).scheduled, true, id)
    assert.equal(listed.get(id).retirementMessage, notice, id)
  }
  assert.equal(listed.get('glm-5.4').scheduled, false)
  assert.equal(listed.get('glm-5.4').disabled, false)
  const markup = fs.readFileSync(path.join(__dirname, '../miniprogram/components/model-picker/model-picker.wxml'), 'utf8')
  assert.match(markup, /wx:if="\{\{item\.scheduled\}\}"[^>]*>将下线 \{\{item\.retirementDate\}\}/)
  assert.deepEqual(picker.events, [])

  const cutoff = Date.parse('2026-12-31')
  clock.mock.mockImplementation(() => cutoff - 1)
  assert.equal(removedModel('qianfan', 'glm-5.2'), null)
  clock.mock.mockImplementation(() => cutoff)
  for (const id of ['glm-5.1', 'glm-5.2']) {
    assert.equal(auditedModelLifecycle('qianfan', id), null, id)
    assert.equal(removedModel('qianfan', id).replacementApiId, 'glm-5.4', id)
  }
})

test('Mini generation settings expose each December 8 Bailian image tier and ratio from the contract', t => {
  t.mock.method(Date, 'now', () => noon)
  useStaticRegistry(t)
  const tiers = {
    'vidu/vidu-i2.5-fos_reference2image': [['1K', '1K（标准）'], ['2K', '2K（高清）'], ['4K', '4K（超清）']],
    'vidu/vidu-i2.5-solis_reference2image': [['1K', '1K（标准）'], ['2K', '2K（高清）'], ['4K', '4K（超清）']],
    'kling/kling-v4-image-generation': [['2K', '2K（高清）'], ['4K', '4K（超清）'], ['8K', '8K']],
    'kling/kling-v4-long-image-generation': [['1K', '1K（标准）'], ['2K', '2K（高清）']],
  }
  const klingRatios = ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9']
  let checked = 0
  for (const [id, expectedTiers] of Object.entries(tiers)) {
    const model = STATIC_MODEL_REGISTRY.bailian.models.find(row => row.id === id)
    assert.deepEqual(model.roles, ['image'], id)
    assert.equal(model.capabilities.imageEditMode, 'direct-edit', id)
    for (const purpose of ['create', 'refine']) {
      const sheet = loadComponent('components/generation-settings-sheet/generation-settings-sheet.js')
      Object.assign(sheet.instance.properties, {
        settings: {
          configurationMode: 'advanced', simpleProvider: 'bailian', outputFormat: 'png', imageSize: '2K', aspectRatio: 'auto', providerRegions: {},
          modelRoutes: {main: {accessProvider: 'bailian', modelId: 'qwen3.5-plus'}, image: {accessProvider: 'bailian', modelId: id}, vision: {accessProvider: '', modelId: ''}},
        },
        purpose, executionRoles: [], apiKeys: {}, manualReferenceIds: [],
      })
      sheet.instance.resetDraft()
      const row = sheet.instance.data.routeRows.find(item => item.role === 'image')
      assert.equal(row.removedHint, '', id)
      assert.equal(row.modelLabel, cards['bailian/' + id][0], id)
      assert.deepEqual(sheet.instance.data.resolutionOptions.map(({value, label}) => [value, label]), expectedTiers, `${purpose} ${id}`)
      for (let index = 0; index < expectedTiers.length; index++) {
        sheet.instance.onResolutionChange({detail: {value: String(index)}})
        const {draft, ratioOptions} = sheet.instance.data
        assert.equal(draft.imageSize, expectedTiers[index][0], id)
        const values = ratioOptions.map(option => option.value)
        if (id === 'kling/kling-v4-image-generation') assert.deepEqual(values, klingRatios, id)
        else if (id === 'kling/kling-v4-long-image-generation') assert.deepEqual(values, ['auto'], id)
        else {
          assert.equal(values.length, 42, id)
          assert.equal(values[0], 'auto', id)
          assert.equal(new Set(values).size, values.length, id)
          for (const ratio of values.slice(1)) {
            const [w, h] = ratio.split(':').map(Number)
            assert.ok(Math.max(w, h) / Math.min(w, h) <= 3, `${id} ${ratio}`)
          }
        }
        const field = purpose === 'refine' ? 'refineAspectRatios' : 'aspectRatios'
        const expected = buildAspectRatioOptions({capabilities: model.capabilities, capabilityField: field, resolution: draft.imageSize}).filter(option => !option.disabled).map(({value, label}) => ({value, label}))
        assert.deepEqual(ratioOptions, expected, `${purpose} ${id} ${draft.imageSize}`)
        sheet.instance.selectRatio({detail: {value: values[values.length - 1]}})
        assert.equal(sheet.instance.data.draft.aspectRatio, values[values.length - 1], id)
        assert.equal(sheet.instance.data.draft.imageSize, expectedTiers[index][0], id)
        checked += values.length
      }
      assert.deepEqual(sheet.events, [])
    }
  }
  assert.ok(checked > 400, String(checked))
})
