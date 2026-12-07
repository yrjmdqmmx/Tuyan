const test = require('node:test');
const assert = require('node:assert/strict');
const { loadComponent } = require('./helpers/component.cjs');
const { STATIC_MODEL_REGISTRY } = require('../miniprogram/utils/static-model-catalog.js');
const { removedModel, auditedModelLifecycle } = require('../miniprogram/utils/model-audit.js');
const batch = require('../../../config/channel-audit/retirements-20261117.json');
for (const [provider, modelId, developer, hint, replacement] of [
  ...['MiniMax-M2.5','MiniMax-M2.5-highspeed','MiniMax-M2.7','MiniMax-M2.7-highspeed'].map(id => ['minimax',id,'MiniMax',id.replace('MiniMax-', 'MiniMax ')+'：原型号已不可用，请重新选择。','']),
  ['xai', 'grok-build-0.1', 'SpaceXAI', 'Grok-build-0.1：原型号已不可用，请重新选择。', ''],
  ['ark', 'doubao-seed-1-6-250615', '字节跳动', 'doubao-seed-1-6-250615：原型号已不可用，请重新选择。', ''],
  ['qianfan', 'ernie-5.0', '百度', 'ERNIE 5.0：原型号已不可用，请重新选择。', ''],
  // Neither retired Qwen image route has a surviving Alibaba image option on this channel.
  ['qianfan', 'qwen-image', '', 'Qwen Image：原型号已不可用，请重新选择。', ''],
  ['runware', 'openai:1@1', 'OpenAI', 'GPT Image 1：原型号已不可用，请重新选择。', ''],
  ['bailian', 'qwen3-max', '阿里巴巴', 'Qwen3-max：原型号已不可用，请重新选择。', ''],
  ['openai', 'o1', 'OpenAI', 'o1：原型号已不可用，请重新选择。', ''],
  ['antling', 'Ling-2.6-1T', '蚂蚁集团', 'Ling 2.6-1T：原型号已不可用，请重新选择。推荐：Ling-3.1-flash', 'Ling-3.1-flash'],
  ['siliconflow', 'zai-org/GLM-4.5V', '智谱', 'GLM-4.5V：原型号已不可用，请重新选择。', ''],
]) {
  test(`batch 1 mini saved ${provider}/${modelId} preset is retained with unavailable guidance`, t => {
    t.mock.method(Date, 'now', () => Date.parse('2026-11-25T10:00:00+08:00'));
    const store = require('../miniprogram/utils/model-registry-store.js').getModelRegistryState();
    const previous = store.registry; store.registry = { providers: STATIC_MODEL_REGISTRY };
    t.after(() => { store.registry = previous; });
    const role = provider === 'runware' || modelId === 'qwen-image' ? 'image' : 'main';
    const outputFormat = role === 'image' ? 'png' : 'svg';
    const settings = {
      configurationMode: 'advanced', simpleProvider: provider, outputFormat, imageSize: '2K', aspectRatio: '1:1', providerRegions: {},
      modelRoutes: {
        main: { accessProvider: 'bailian', modelId: 'qwen3.5-plus' },
        image: { accessProvider: 'bailian', modelId: 'wan2.7-image-pro' },
        vision: { accessProvider: '', modelId: '' },
        [role]: { accessProvider: provider, modelId },
      },
    };
    const saved = JSON.stringify(settings);
    for (let reopen = 0; reopen < 2; reopen++) {
      const original = JSON.parse(saved);
      const sheet = loadComponent('components/generation-settings-sheet/generation-settings-sheet.js');
      Object.assign(sheet.instance.properties, { settings: original, purpose: 'create', executionRoles: [], apiKeys: {}, manualReferenceIds: [] });
      sheet.instance.resetDraft();
      const savedRow = sheet.instance.data.routeRows.find(row => row.role === role);
      assert.equal(savedRow.removedHint, hint);
      assert.equal(savedRow.replacement, replacement);
      assert.equal(savedRow.modelLabel, '请选择');
      assert.equal(JSON.stringify(sheet.instance.data.draft.modelRoutes), JSON.stringify(original.modelRoutes));
      assert.equal(JSON.stringify(original), saved);
      assert.equal(sheet.events.length, 0);
      const picker = loadComponent('components/model-picker/model-picker.js');
      picker.instance.getRegistry = () => ({ providers: STATIC_MODEL_REGISTRY });
      Object.assign(picker.instance.properties, { selectedProvider: provider, selectedModel: modelId, role, outputFormat });
      picker.instance.resetFlow();
      assert.equal(picker.instance.data.removedHint, hint);
      assert.equal(picker.instance.data.savedReplacement, replacement);
      assert.equal(picker.instance.data.activeProvider, provider);
      assert.equal(picker.instance.data.activeVendor, developer);
      picker.instance.selectProvider({ currentTarget: { dataset: { provider } } });
      assert.equal(picker.instance.data.activeVendor, developer);
      assert.equal(picker.instance.data.removedHint, hint);
      assert.equal(picker.instance.properties.selectedModel, modelId);
      assert.equal(picker.events.length, 0);
      assert.equal(STATIC_MODEL_REGISTRY[provider].models.some(row => row.id === modelId), false);
    }
  });
}
test('mini opens with the saved notice even when there are no selectable models', t => {
  t.mock.method(Date, 'now', () => Date.parse('2026-11-17T12:00:00+08:00'));
  const picker = loadComponent('components/model-picker/model-picker.js');
  picker.instance.getRegistry = () => ({ providers: {} });
  Object.assign(picker.instance.properties, { selectedProvider: 'openai', selectedModel: 'o1', role: 'main' });
  picker.instance.resetFlow();
  assert.equal(picker.instance.data.step, 'providers');
  assert.equal(picker.instance.data.providerCards.length, 0);
  assert.equal(picker.instance.data.removedHint, 'o1：原型号已不可用，请重新选择。');
  assert.equal(picker.instance.data.savedReplacement, '');
  assert.equal(picker.events.length, 0);
});

test('batch 1 mini upcoming deadlines match exact UTC or UTC+8 instants', () => {
  for (const row of batch.upcoming.filter(row => row.provider !== 'minimax')) {
    const stop = Date.parse(row.time || row.date);
    assert.ok(STATIC_MODEL_REGISTRY[row.provider].models.find(m => m.id === row.id));
    assert.equal(removedModel(row.provider, row.id, stop - 1), null);
    assert.equal(auditedModelLifecycle(row.provider, row.id, stop - 1).label, '将下线');
    assert.equal(removedModel(row.provider, row.id, stop).stopDate, row.time || row.date);
  }
});

test('Mini Gemini 3.1 Flash-Lite follows its Shanghai midnight deadline', async t => {
  const provider = 'gemini', id = 'gemini-3.1-flash-lite';
  const stop = Date.parse('2027-05-07T00:00:00+08:00');
  const clock = t.mock.method(Date,'now',() => stop-1);
  assert.equal(auditedModelLifecycle(provider,id).stopDate,'2027-05-07T00:00:00+08:00');
  clock.mock.mockImplementation(() => stop);
  assert.equal(auditedModelLifecycle(provider,id),null);
  assert.ok(removedModel(provider,id));
});

test('Qianfan DeepSeek Flash 0731 preserves its exact Shanghai retirement and saved replacement', t => {
  const provider = 'qianfan', id = 'deepseek-v4-flash-0731';
  const clock = t.mock.method(Date, 'now', () => Date.parse('2026-11-25T10:00:00+08:00'));
  const { instance: picker, events } = loadComponent('components/model-picker/model-picker.js');
  picker.getRegistry = () => ({ providers: STATIC_MODEL_REGISTRY });
  Object.assign(picker.properties, { selectedProvider: provider, selectedModel: id, role: 'main', outputFormat: 'svg' });
  picker.resetFlow();
  picker.showModels();
  assert.equal(picker.data.visibleCompatibleModels.some(model => model.id === id), false);
  assert.match(picker.data.removedHint, /原型号已不可用，请重新选择/);
  assert.equal(require('../../../config/removed-models.json')[provider + '/' + id].stopDate, '2026-12-04T00:00:00+08:00');
  assert.deepEqual(events, []);
  clock.mock.mockImplementation(() => Date.parse('2026-12-05T10:00:00+08:00'));
  picker.resetFlow();
  picker.showModels();
  assert.equal(picker.data.visibleCompatibleModels.some(model => model.id === id), false);
  assert.match(picker.data.removedHint, /原型号已不可用，请重新选择/);
  assert.equal(picker.data.savedReplacement, 'deepseek-v4.1-flash-1017');
  assert.equal(picker.properties.selectedModel, id);
});

test('Mini retains the saved Gemini 2.5 Pro selection across the date-only deadline', t => {
  const id = 'gemini-2.5-pro';
  const stop = Date.parse('2026-12-01T08:00:00+08:00');
  const clock = t.mock.method(Date, 'now', () => stop - 1);
  const {instance: picker, events} = loadComponent('components/model-picker/model-picker.js');
  picker.getRegistry = () => ({providers: STATIC_MODEL_REGISTRY});
  Object.assign(picker.properties, {selectedProvider:'gemini', selectedModel:id, role:'main', outputFormat:'svg'});
  picker.resetFlow();
  picker.showModels();
  assert.equal(picker.data.visibleCompatibleModels.some(row => row.id === id), false);
  assert.equal(Date.parse(require('../../../config/removed-models.json')['gemini/' + id].stopDate), stop);
  assert.match(picker.data.removedHint, /原型号已不可用，请重新选择/);
  clock.mock.mockImplementation(() => stop);
  picker.resetFlow();
  assert.match(picker.data.removedHint, /原型号已不可用，请重新选择/);
  assert.equal(picker.properties.selectedModel, id);
  assert.deepEqual(events, []);
});
