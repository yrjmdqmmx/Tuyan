import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { modalityIconStates } from '../packages/api/src/modality-presentation.mjs'
import { STATIC_MODEL_REGISTRY } from '../apps/web/src/lib/staticModelCatalog.js'
import { auditedModelSpecs } from '../apps/web/src/lib/modelAudit.js'
const read = file => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8')

test('R22C shared presentation preserves captured quotes across all 1021 identities', () => {
  const snapshot = JSON.parse(read('config/channel-audit/tokendance-catalog-snapshot-20261109b.json'))
  for (const row of JSON.parse(read('config/channel-audit/tokendance-rendered-pages-20261130.json')).pages) {
    assert.equal(row.verified, true)
    snapshot.portal[row.id] = JSON.parse(row.portal.body)
  }
  const december28 = JSON.parse(read('test-support/fixtures/catalog-20261228.json')).models.filter(row => row.provider === 'tokendance')
  assert.deepEqual(december28.map(row => row.id), ['hy4.1-flash', 'ling-3.2-flash'])
  const december31 = JSON.parse(read('test-support/fixtures/catalog-20261231.json')).models.filter(row => row.provider === 'tokendance')
  assert.deepEqual(december31.map(row => row.id), ['kimi-k3.2-flash'])
  const flash = JSON.parse(read('config/tokendance/catalog.json')).models.find(row => row.id === 'deepseek-v4.1-flash-1214')
  assert.deepEqual(flash.inputModalities, ['text','image'])
  assert.deepEqual(flash.outputModalities, ['text'])
  assert.deepEqual(flash.supported_protocols, ['openai:chat-completions','openai:responses','anthropic:messages'])
  const tables = JSON.parse(read('config/channel-audit/model-modality-phase2-20261109.json')).tables
  let count = 0
  for (const [channel, provider] of Object.entries(STATIC_MODEL_REGISTRY)) for (const model of provider.models) {
    const fields = auditedModelSpecs(channel, model.id).fields
    for (const field of ['inputModalities', 'outputModalities']) {
      const before = structuredClone(fields[field])
      const icons = modalityIconStates('', fields[field], channel, model.id)
      assert.deepEqual(fields[field], before)
      const table = tables[channel + '/' + model.id]
      for (const icon of icons.filter(icon => ['supported', 'unsupported'].includes(icon.state))) {
        if (icon.state === 'unsupported' && fields[field].provenance === 'channel') assert.match(icon.tooltip, /^此渠道不支持(文本|图像|视频|音频)输入$/, channel + '/' + model.id)
        if (table) assert.equal(icon.tooltip, (icon.state === 'unsupported' ? '此渠道不支持' : '支持') + icon.label + '输入')
        if (channel === 'tokendance') {
          const added = [...december28, ...december31].find(row => row.id === model.id)
          if (added) assert.deepEqual(fields[field].value, field === 'inputModalities' ? added.input : added.output)
          else if (model.id === flash.id) assert.deepEqual(fields[field].value, flash[field])
          else assert.ok(snapshot.portal[model.id].architecture.modality)
          assert.equal(icon.tooltip, (icon.state === 'unsupported' ? '此渠道不支持' : '支持') + icon.label + '输入')
        }
      }
    }
    count++
  }
  assert.equal(count, 1021)
})

test('R22C solid grey glyphs exceed 3:1 on active card/dialog backgrounds', () => {
  const css = read('apps/web/src/styles.css')
  const tokens = read('packages/design-tokens/src/tokens.css')
  function token(name) {
    const alias = css.match(new RegExp('--' + name + ': var\\((--tuyan-[a-z-]+)\\)'))?.[1]
    assert.ok(alias, name + ' must resolve to a shared design token')
    const color = tokens.match(new RegExp(alias + ': (#[a-f0-9]{6});'))?.[1]
    assert.ok(color, alias + ' must resolve to a hex color')
    return color
  }
  function luminance(hex) {
    const rgb = hex.slice(1).match(/../g).map(value => parseInt(value, 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
    return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722
  }
  const ratios = []
  for (const [mark, backgrounds] of [[token('muted'), [token('surface'), token('surface-muted'), token('paper-soft'), '#ffffff']], [token('ink-soft'), [token('surface')]], ['#68786d', ['#ffffff', '#edf7f1', '#f8f7f2']], ['#213b2f', ['#ffffff']]]) {
    for (const background of backgrounds) {
      const values = [luminance(mark), luminance(background)].sort((a,b) => b-a)
      const ratio = (values[0] + .05) / (values[1] + .05)
      assert.ok(ratio >= 3, `${mark} on ${background}: ${ratio}`)
      ratios.push(ratio)
    }
  }
  assert.match(read('apps/web/src/components/ModelSpecifications.css'), /is-unsupported[^}]*color: var\(--muted\)/)
  console.log('R22C minimum active-card grey-glyph contrast: ' + Math.min(...ratios).toFixed(2) + ':1')
})
