import assert from 'node:assert/strict'
import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {buildDeterministicPlotCode,deterministicPlotRendererContract} from '../src/plot.js'

const base = {figureTypeId:'bar',figureData:{source:'fixture',units:{value:'mg'},rows:[{label:'A',value:2},{label:'B',value:4}]}}
function chart(options, extra = {}) {
  return {...base,...extra,figureData:{...base.figureData,...extra.figureData,options}}
}
test('eight distinct publication palettes and explicitly supplied controls enter the immutable renderer contract', () => {
  const palettes = ['nature','science','cell','lancet','nejm','okabe_ito','tol_bright','grayscale']
  const colors=palettes.map(palette=>deterministicPlotRendererContract(chart({palette,dpi:600,widthMm:90,transparent:true})).appliedOptions)
  assert.equal(new Set(colors.map(c=>c.colors.join(','))).size,8)
  assert.ok(colors.every(c=>c.widthMm===90 && c.dpi===600 && c.transparent))
  assert.equal(deterministicPlotRendererContract(base).fixed.orientation.startsWith('horizontal'),true)
  assert.throws(()=>buildDeterministicPlotCode(chart({palette:'unknown'})), /色板/)
  assert.throws(()=>buildDeterministicPlotCode(chart({errorBars:'sd'})),/重复观测/)
  assert.throws(()=>buildDeterministicPlotCode(chart({significanceAnnotations:[{groupA:'A',groupB:'B'}]})),/pValue/)
  assert.throws(()=>buildDeterministicPlotCode(chart({}, {figureVariantIds:['bar.v1']})),/group/)
})

const python = process.env.TUYAN_QA_PYTHON || 'python3'
const available = spawnSync(python,['-c','import matplotlib,scipy'],{stdio:'ignore'}).status===0
const bridge = fileURLToPath(new URL('../../../scripts/figures/render-json.py',import.meta.url))
function render(body) {
  const r=spawnSync(python,[bridge],{input:JSON.stringify({code:buildDeterministicPlotCode(body),vector_output:true}),encoding:'utf8',maxBuffer:12*1024*1024})
  assert.equal(r.status,0,r.stderr)
  const result=JSON.parse(r.stdout)
  assert.ok(result.ok,result.error)
  return {svg:Buffer.from(result.svg_base64,'base64').toString(),checks:result.render_validation.numeric.checks}
}

test('grouped and mixed-sign stacked bars render real numeric marks in both orientations', {skip:!available}, () => {
  const rows=[{label:'A',group:'Control',value:2},{label:'A',group:'Treatment',value:3},{label:'B',group:'Control',value:-1},{label:'B',group:'Treatment',value:4}]
  for(const [variant,orientation] of [['bar.v1','vertical'],['bar.v2','horizontal']]){
    const {svg,checks}=render(chart({palette:'okabe_ito',orientation,showValues:true,showGrid:true,title:'Trial',subtitle:'Visits'},
      {figureData:{rows},figureVariantIds:[variant]}))
    for(const text of ['Control','Treatment','Trial','Visits','#0072b2','#e69f00'])assert.ok(svg.toLowerCase().includes(text.toLowerCase()),text)
    assert.equal(checks[orientation==='vertical'?'bar_heights':'bar_widths'].count,4)
  }
})

test('replicate-based uncertainty and supplied significance produce actual SVG annotations', {skip:!available}, () => {
  const rows=[{label:'A',value:1},{label:'A',value:3},{label:'B',value:3},{label:'B',value:5}]
  for(const errorBars of ['sd','se','ci95']){
    const {svg,checks}=render(chart({errorBars,significanceAnnotations:[{groupA:'A',groupB:'B',pValue:.002}]},{figureData:{rows},figureVariantIds:['bar.v4']}))
    assert.ok(svg.includes('>**<'))
    assert.equal(checks.bar_widths.count,2)
  }
})

import {PUBLICATION_PALETTES, getPublicationPalette, normalizePublicationPaletteId, publicationOptions, figureStagePrompt} from '../src/index.js'
test('shared publication swatches are ordered, immutable and identical across both spellings and renderers',()=>{
  assert.deepEqual(PUBLICATION_PALETTES.map(p=>p.id), ['nature','science','cell','lancet','nejm','okabe_ito','tol_bright','tuyan','viridis','grayscale'])
  assert.ok(Object.isFrozen(PUBLICATION_PALETTES))
  for(const item of PUBLICATION_PALETTES) {
    assert.ok(item.name && Object.isFrozen(item) && Object.isFrozen(item.colors))
    assert.ok(item.colors.every(x=>/^#[A-F0-9]{6}$/.test(x)))
    assert.equal(getPublicationPalette(item.id), item)
    const legacy=item.id.replaceAll('_','-')
    assert.equal(normalizePublicationPaletteId(legacy),item.id)
    assert.deepEqual(publicationOptions({palette:legacy},'bar').colors,item.colors)
    assert.deepEqual(deterministicPlotRendererContract(chart({palette:legacy})).appliedOptions.colors,item.colors)
  }
  assert.equal(getPublicationPalette('okabe-ito').colors[0],'#0072B2')
  assert.equal(getPublicationPalette('tuyan').colors[0],'#2F6F8F')
  for(const bad of ['__proto__','constructor','unknown',{},null]) {
    assert.equal(getPublicationPalette(bad),null)
    assert.throws(()=>publicationOptions({palette:bad}),/色板/)
  }
})
test('material planning distinguishes the free Python stage from fixed typed plots',()=>{
  const b={generationPath:'smart-v2',taskName:'plot',outputFormat:'svg',figureTypeId:'bar'}
  const plan=figureStagePrompt({...b,figureData:{options:{palette:'nature'}}},'planning')
  assert.match(plan,/code stage writes Python.*editable SVG/)
  assert.doesNotMatch(plan,/Do not create Python|immutable deterministic/)
  assert.match(figureStagePrompt({...b,...base},'planning'),/Do not create Python/)
})

test('only variants with numeric and export checks have deterministic bar execution status', async()=>{
  const {getFigureType}=await import('../src/index.js')
  const variants=getFigureType('bar').variants
  const verified=variants.filter(v=>v.support.execution==='deterministic')
  assert.deepEqual(verified.map(v=>v.id),['bar.v1','bar.v2','bar.v4'])
  assert.ok(verified.every(v=>v.support.validation==='same_scene_numeric_and_export_verified'))
  assert.equal(variants.find(v=>v.id==='bar.v3').support.execution,'unavailable')
})

test('project palettes and legacy IDs reach the deterministic renderer at all project widths', async () => {
  const api = await import('../../api/src/publication-palettes.mjs')
  assert.equal(api.PUBLICATION_PALETTES, PUBLICATION_PALETTES)
  for (const item of PUBLICATION_PALETTES) {
    assert.equal(item.name, item.label)
    assert.equal(api.publicationPalette(item.id.replaceAll('_','-')), item)
  }
  for (const {id,colors} of PUBLICATION_PALETTES) {
    const {appliedOptions} = deterministicPlotRendererContract(chart({palette:id,widthMm:1000}))
    assert.deepEqual(appliedOptions.colors,colors)
    assert.equal(appliedOptions.palette,id)
  }
  assert.equal(deterministicPlotRendererContract(chart({palette:'okabe-ito'})).appliedOptions.palette,'okabe_ito')
  assert.throws(()=>buildDeterministicPlotCode(chart({widthMm:1001})),/widthMm/)
})
