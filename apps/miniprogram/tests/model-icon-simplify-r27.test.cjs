const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs')
const {loadComponent}=require('./helpers/component.cjs')
const {modalityIconStates}=require('../miniprogram/utils/card-presentation.js')
test('R27 I8 all 998 compiled Mini cards use one solid grey non-supported glyph and exact modal distinctions',async()=>{
 const {imageInputPresentations,review}=await import('../../../test-support/image-input-r27.mjs')
 const {expectedI11:expectedR28}=await import('../../../test-support/source-title-history-r29.mjs')
 const root=__dirname+'/../miniprogram/components/model-picker/',wxml=fs.readFileSync(root+'model-picker.wxml','utf8'),css=fs.readFileSync(root+'model-picker.wxss','utf8')
 // Exact shipped template: the state only selects the wrapper class; the sole child depends on modality ID.
 assert.match(wxml,/class="modality-icon is-\{\{icon.state\}\}" data-state="\{\{icon.state\}\}" aria-role="button" aria-label="\{\{icon.accessibleLabel\}\}" data-label="\{\{spec.label\}\} · \{\{icon.accessibleLabel\}\}" data-detail="\{\{icon.tooltip\}\}" catchtap="showModality"><view class="modality-glyph glyph-\{\{icon.id\}\}" aria-hidden="true"\/><\/view>/)
 assert.doesNotMatch(wxml+css,/modality-strike|modality-question|stroke-dasharray|dashed|icon.state ===|::(?:before|after)/)
 const stateRules=[...css.matchAll(/([^{}]*\.modality-icon\.is-[^{}]*)\{([^{}]*)\}/g)]
 assert.equal(stateRules.length,1);assert.equal(stateRules[0][2],'color:#68786d')
 assert.deepEqual(stateRules[0][1].trim().split(',').sort(),['unknown','unlisted','unsupported'].map(s=>'.modality-icon.is-'+s).sort())
 assert.match(css,/\.modality-icon\{[^}]*color:#213b2f/)
 assert.match(css,/\.modality-glyph\{[^}]*background:currentColor/)
 let modal
 const {instance,events}=loadComponent('components/model-picker/model-picker.js',{}, {wx:{showModal:value=>{modal=value}}})
 const {recentCatalogProjection,december7Projection,november24Projection,additionProjection}=await import('../../../test-support/retirement-projections.mjs')
 const now=await imageInputPresentations();let cards=0,decisionA=0
 for(const [key,row] of Object.entries(now)){
  row.mini.card.specRows.slice(0,2).forEach((spec,index)=>spec.icons.forEach((icon,j)=>{
   const before=(recentCatalogProjection('cards',key)?.after || december7Projection('cards',key)?.after || expectedR28[key] || (additionProjection('cards',key) || november24Projection('cards',key)).after).mini
   assert.deepEqual(icon,before.card.specRows[index].icons[j],key)
   assert.match(icon.accessibleLabel,/^(支持|此渠道不支持|该模型不支持|官方资料未说明是否支持)(文本|图像|视频|音频)(输入|输出)(（[^（）]+）)?$/)
   assert.match(css,new RegExp('\\.glyph-'+icon.id+'\\{'))
   instance.showModality({currentTarget:{dataset:{label:spec.label+' · '+icon.accessibleLabel,detail:icon.tooltip}}})
   assert.equal(modal.title,spec.label+' · '+icon.accessibleLabel);assert.equal(modal.content,icon.tooltip)
  }))
  if(review.reviews[key]){
   const image=row.mini.card.specRows[0].icons.find(i=>i.id==='image')
   assert.equal(image.state,'supported');assert.equal(image.accessibleLabel,'支持图像输入');decisionA++
  }
  cards++
 }
 assert.equal(cards,998);assert.equal(decisionA,15);assert.equal(events.length,0)
 const vendor=modalityIconStates('',{state:'unsupported',provenance:'vendor',sourceUrl:'https://example.com/spec',verifiedAt:'2026-11-09'})
 for(const icon of vendor)assert.equal(icon.tooltip,'该模型不支持' + icon.label + '输入')
 const legacy=modalityIconStates('文本、音频（有限支持）')
 assert.equal(legacy[1].accessibleLabel,'官方资料未说明是否支持图像输入');assert.equal(legacy[3].accessibleLabel,'支持音频输入（仅部分音频功能）')
 assert.equal(legacy[3].tooltip,'支持音频输入（仅部分音频功能）')
 for(const icon of [...vendor,...legacy]){
  instance.showModality({currentTarget:{dataset:{label:icon.accessibleLabel,detail:icon.tooltip}}})
  assert.equal(modal.content,icon.tooltip)
 }
})
