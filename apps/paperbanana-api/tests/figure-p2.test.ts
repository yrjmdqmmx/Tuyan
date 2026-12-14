import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { FIGURE_TYPES } from '../src/figure-compiler.js'
import { figureAction } from '../src/figure-actions.js'
import { recompileVectorSource } from '../src/figure-recompile.js'
import { composeFigurePanels } from '../src/figure-composition.js'
import { figureRaster } from '../src/figure-raster.js'
import { smartAdmission, smartVectorCompiler, vectorResultMeta } from '../src/smart-vector-route.js'
import { layeredDocumentFromSvg } from '../src/svg-semantic-layers.js'
import { generateVectorDsl } from '../src/vector-dsl-engines.js'
import { patchSvgElements } from '../src/svg-patch.js'
import type { FigureStorage } from '../src/figure-export.js'
import type { JobReadPrincipal } from '../src/server.js'

const owner = {userId:'owner',isAdmin:false}
const never = () => assert.fail('No model, object storage, or outbound transport expected')
const empty:FigureStorage = {readObject:never,job:never,deleted:never}
const tools = {main:never,fetcher:never}
const graph = {
  children:[{id:'A',labels:[{text:'输入 A'}],role:'input'},{id:'B',labels:[{text:'Results'}],role:'output'}],
  edges:[{id:'edge',sources:['A'],targets:['B']}]
}
const source = JSON.stringify(graph)
const cycle = JSON.stringify({...graph,edges:[...graph.edges,{id:'back',sources:['B'],targets:['A']}]})
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 80"><rect id="box" data-tuyan-id="box" x="5" y="5" width="38" height="24" fill="#114477"/><text x="64" y="42" data-tuyan-id="caption">A</text></svg>'
const bitmap = async (kind:'png'|'jpeg'|'webp',width=128,height=80) =>
  (await sharp({create:{width,height,channels:3,background:'#567789'}})[kind]().toBuffer()).toString('base64')

test('smart-v2 uses one measured and styled bounded solve for each supported graph, independent of provider calls', async () => {
  let repeat:string|undefined
  for(const figureTypeId of FIGURE_TYPES) {
    const input={generationPath:'smart-v2',figureTypeId,figureStyle:{widthMm:175,stylePreset:'journal' as const}}
    const direct=await generateVectorDsl('elk',source,never,input)
    const evidence=direct.layoutEvidence!
    assert.equal(evidence.measurement,'injected')
    assert.equal(evidence.budgetMs,6000)
    assert.equal(evidence.target.widthMm,175)
    assert.equal(evidence.candidateCount,10)
    assert.equal(evidence.candidates.length,10)
    assert.ok(evidence.candidates.some(c=>c.strategy===evidence.winningStrategy))
    assert.equal(vectorResultMeta(direct).layoutEvidence,evidence)
    assert.match(direct.svg,/<title>[^<]+<\/title>/)
    assert.match(direct.svg,/width="175mm"/)
    assert.match(direct.svg,/输入 A/)
    assert.match(direct.svg,/data-tuyan-node="A"/)
    assert.equal(direct.sourceCode.content,source)
    if(figureTypeId==='mechanism') repeat=direct.svg
  }
  let calls=0
  const options={generationPath:'smart-v2',figureTypeId:'mechanism',figureStyle:{widthMm:175,stylePreset:'journal' as const}}
  const generated=await generateVectorDsl('elk','plain language',async()=>{calls++;return source},options)
  assert.equal(calls,1)
  assert.equal(generated.svg,repeat)
  assert.equal(smartVectorCompiler(options,false),'elk')
  const old=await generateVectorDsl('elk',source,never,{figureTypeId:'mechanism'})
  assert.equal(old.layoutEvidence,undefined)
})

test('causal cycles fail before direct admission and after at most one generated source, including Mermaid',async()=>{
  const args={generationPath:'smart-v2',figureTypeId:'causal_dag',vectorEngine:'auto'}
  const invalid={businessCode:'CAUSAL_DAG_CYCLE'}
  for(const methodContent of [cycle,'flowchart LR\n A --> B\n B --> A'])
    assert.throws(()=>smartAdmission({...args,methodContent}),{...invalid,requestState:'not_sent'})
  assert.throws(()=>smartAdmission({...args,vectorEngine:'llm-svg'}),{businessCode:'VECTOR_ENGINE_CONFLICT'})
  assert.throws(()=>smartAdmission({...args,methodContent:'digraph { A -> B }'}),{businessCode:'VECTOR_ENGINE_CONFLICT'})
  let calls=0
  await assert.rejects(generateVectorDsl('elk','estimate treatment effects',async()=>{calls++;return cycle},args),invalid)
  assert.equal(calls,1)
  await assert.rejects(recompileVectorSource({engine:'elk-json',content:cycle,figureTypeId:'causal_dag'}),{...invalid,status:400})
  const allowed=await recompileVectorSource({engine:'elk',content:cycle,figureTypeId:'state_transition'})
  assert.equal(allowed.layoutEvidence?.candidateCount,10)
})

test('Web DSL compiles the four syntaxes in isolation, reports line numbers, rejects code and keeps only static marker layers',async()=>{
  const action='compileVectorDsl'
  for (const [engine,language,vectorEngineUsed,content] of [
    ['elk-json','elk-json','elk',source],['mermaid','mermaid','elk','flowchart LR\n A --> B'],
    ['dot','dot','graphviz','digraph G { a -> b }'],['graphviz','dot','graphviz','digraph { x -> y }'],['smiles','smiles','smiles','CCO']
  ]) {
    const body={action,engine,content,figureStyle:{widthMm:120,stylePreset:'architecture'},...(vectorEngineUsed==='elk'?{figureTypeId:'system_architecture'}:{})}
    const result:any=await figureAction(body,owner,empty,tools)
    assert.match(result.svg,/<svg\b/)
    assert.equal(result.vectorEngineUsed,vectorEngineUsed)
    assert.equal(result.vectorInputSyntax,engine==='mermaid'?'mermaid':undefined)
    assert.equal(result.sourceCode.language,language)
    assert.equal(result.sourceCode.content,content)
    assert.ok(Array.isArray(result.warnings))
    if(vectorEngineUsed==='elk'){
      assert.equal(result.layoutEvidence.target.widthMm,120)
      assert.equal(result.layoutEvidence.candidateCount,engine==='mermaid'?8:10)
      assert.equal(result.layoutEvidence.measurement,'injected')
      assert.deepEqual(result.layeredDocument.layers.map((l:any)=>l.name),['background','shapes','connectors','labels'])
      assert.match(result.layeredDocument.layers[2].svgContent,/<defs>/)
      assert.equal(layeredDocumentFromSvg(result.svg.replace('<path d=', '<path opacity=".5" d=')),undefined)
    }
  }
  for (const [engine,businessCode] of [['python','PYTHON_RECOMPILE_UNAVAILABLE'],['tikz','TIKZ_UNAVAILABLE'],
    ['__proto__','VECTOR_DSL_INVALID'],['constructor','VECTOR_DSL_INVALID'],['plot','VECTOR_DSL_INVALID']])
    await assert.rejects(figureAction({action,engine,content:'bad'},owner,empty,tools),{status:400,businessCode})
  await assert.rejects(figureAction({action,engine:'python',content:'print(42)'},owner,empty,tools),/表格列映射/)
  await assert.rejects(figureAction({action,engine:'dot',content:'digraph {\n a -> ; }'},owner,empty,tools),{status:400,line:2})
  await assert.rejects(figureAction({action,engine:'mermaid',content:'flowchart LR\n A --> B\n click A link'} ,owner,empty,tools),{status:400,line:3})
  await assert.rejects(figureAction({action,engine:'elk',content:'{\n "children": ]}'},owner,empty,tools),{status:400,line:2})
  for(const content of ['C>>O\n\ninvalid','C>>O\n\nC>>!?'])
    await assert.rejects(figureAction({action,engine:'smiles',content},owner,empty,tools),{status:400,line:3})
  for(const body of [{content:'x'.repeat(48001)},{content:'x\n'.repeat(500)},{code:'bad'},{content:'digraph {a [URL="https://example.invalid"]}'}])
    await assert.rejects(figureAction({action,engine:'dot',content:'digraph {}',...body},owner,empty,tools),{status:400})
  await assert.rejects(figureAction({action},undefined,empty,tools),{status:401})
})

test('six physical layouts preserve order, panel labels, per-panel IDs and all unaffected hashes on replacement',async()=>{
  for (const [layout,count] of Object.entries({'1x2':2,'2x1':2,'2x2':4,'2x3':6,'1+2':3,'2+1':3})) {
    const panels=Array.from({length:count},()=>({svg}))
    const labelStyle=layout==='2x2'?'upper':count===3?'paren':'lower'
    const result=await composeFigurePanels({layout,panels,labelStyle},owner,empty)
    assert.equal(result.composition.kind,'vector')
    assert.equal(result.composition.widthMm,175)
    assert.equal(result.composition.panels.length,count)
    assert.equal(result.composition.panels[0].label,labelStyle==='upper'?'A':labelStyle==='paren'?'(a)':'a')
    assert.equal(result.composition.independentScales,true)
    assert.match(result.svg,/width="175mm"/)
    assert.match(result.svg,/id="panel0_box"/)
    assert.match(result.svg,/data-tuyan-id="panel1_box"/)
    const [a,b,c] = result.composition.panels.map(p=>p.slot)
    if(layout==='1+2')assert.ok(a.height>b.height && a.width>b.width && b.x===c.x && b.y<c.y)
    if(layout==='2+1')assert.ok(a.width>b.width && a.y<b.y && b.y===c.y && b.x<c.x)
    if(layout==='2x1')assert.ok(a.x===b.x && b.y>a.y)
    if(layout==='1x2')assert.ok(a.x<b.x && b.y===a.y)
    if(layout==='2x3') {
      const edited=await composeFigurePanels({layout,panels,labelStyle,replaceIndex:1,
        replacement:{svg:svg.replace('114477','113355')},independentScales:false,sharedLegend:true},owner,empty)
      assert.match(edited.svg,/Shared scale · Shared legend/)
      assert.match(edited.warnings.join(' '),/单位/)
      for(const [i,p] of result.composition.panels.entries()){
        const next=edited.composition.panels[i]
        assert.deepEqual(p.slot,next.slot)
        assert.equal(p.panelHash===next.panelHash,i!==1)
      }
    }
  }
})
test('mixed composition reports fitted per-panel DPI, handles PNG/JPEG/WebP and refuses malformed or active inputs',async()=>{
  const pngBase64=await bitmap('png')
  const raster=[pngBase64,await bitmap('jpeg',1600,800),await bitmap('webp',60,800)].map(pngBase64=>({pngBase64}))
  const result=await composeFigurePanels({layout:'2x2',panels:[{svg},...raster],widthMm:175},owner,empty)
  assert.deepEqual(result.composition.panels.map(p=>p.format),['svg','png','jpeg','webp'])
  assert.equal(result.composition.kind,'mixed')
  assert.equal(result.svg.match(/data:image\/png;base64,/g)?.length,3)
  assert.match(result.degradations.join(' '),/面板 b .*低于 300 DPI/)
  assert.doesNotMatch(result.degradations.join(' '),/面板 c /)
  for(const p of result.composition.panels.slice(1)){
    assert.equal(p.effectiveDpi,Math.floor(p.widthPx!*25.4/p.widthMm!+1e-8))
  }
  assert.ok(result.composition.panels[2].effectiveDpi!>=300)
  assert.ok(result.composition.panels[3].widthMm!<result.composition.panels[1].widthMm!)
  assert.ok(result.degradations.every(s=>result.warnings.includes(s)))
  for(const widthMm of [10,500]) {
    const out=await composeFigurePanels({panels:[{svg},raster[0]],layout:'2x1',widthMm},owner,empty)
    assert.equal(out.composition.widthMm,widthMm)
  }
  for(const extra of [{widthMm:9},{widthMm:501},{replaceIndex:1},{labelStyle:'abc'},{layout:'constructor'},
    {replacement:{svg},replaceIndex:2},{panels:[{svg},{svg},{svg}]},{panels:[{svg},{pngBase64:pngBase64.slice(0,-4)}]},
    {panels:[{svg},{svg:svg.replace('<rect','<script/> <rect')}]},{panels:[{svg},{svg:svg.replace('<rect','<image/> <rect')}]}])
    await assert.rejects(composeFigurePanels({layout:'1x2',panels:[{svg},{svg}],...extra},owner,empty))
  const animation=Buffer.alloc(20)
  animation.writeUInt32BE(8);animation.write('acTL',4);animation.writeUInt32BE(1,8)
  animation.writeUInt32BE(crc32(animation.subarray(4,16)),16)
  const png=Buffer.from(pngBase64,'base64')
  await assert.rejects(figureRaster(Buffer.concat([png.subarray(0,33),animation,png.subarray(33)]).toString('base64')),/单帧/)
  await assert.rejects(figureRaster(await bitmap('png',8193,1)))
})

test('composition enforces owner even for admins and refuses stale deleted jobs and mixed source claims',async()=>{
  const id='b'.repeat(64), reads:string[]=[]
  const storage:FigureStorage={
    library:async(user,result)=>{reads.push(user);assert.equal(result,id);return {format:'svg',base64:Buffer.from(svg).toString('base64')}},
    job:async()=>({userId:'owner',resultImages:[{candidateId:1,objectKey:'job/image.svg'}]}),
    deleted:async()=>false,
    readObject:async(key,user)=>{reads.push(user);assert.equal(key,'job/image.svg');return Buffer.from(svg)}
  }
  const payload={action:'composeFigurePanels',layout:'1x2',panels:[{jobId:'job',candidateId:1},{resultId:id}]}
  await figureAction(payload,owner,storage,tools)
  assert.deepEqual(reads,['owner','owner'])
  for(const principal of [{isAdmin:true,userId:'other'},{isAdmin:false,guestOwner:'guest:1'}])
    await assert.rejects(figureAction(payload,principal,storage,tools),{status:403})
  assert.equal(reads.length,2)
  let calls=0
  await assert.rejects(figureAction(payload,owner,{...storage,deleted:async()=>++calls===2},tools),{status:404})
  await assert.rejects(figureAction({...payload,panels:[{resultId:id,svg},{svg}]},owner,storage,tools),{status:400})
  await assert.rejects(figureAction({...payload,panels:[{resultId:id},{svg}]},{guestOwner:'guest:1'} as JobReadPrincipal,storage,tools),{status:403})
})

test('zero-cost edits enforce the selection and locks; AI sees only verified preview pixels and neighbor summaries',async()=>{
  const operations=[{op:'setFill',targetId:'box',value:'#224466'}]
  const body={action:'patchSvgElements',svg,targetIds:['box'],operations}
  const local:any=await figureAction(body,owner,empty,tools)
  assert.equal(local.mode,'operations')
  assert.equal(local.appliedOps,1)
  assert.deepEqual(local.patchedIds,['box'])
  assert.match(local.svg,/#224466/)
  assert.equal(local.svg.slice(local.svg.indexOf('<text')),svg.slice(svg.indexOf('<text')))
  assert.ok(local.summary)
  for(const extra of [{targetIds:['caption']},{instruction:'also modify'},{svg:svg.replace('<rect','<rect data-tuyan-locked="true"')},
    {operations:[{op:'setFill',targetId:'box',value:'url(https://example.invalid/paint)'}]}])
    await assert.rejects(figureAction({...body,...extra},owner,empty,tools),{status:400})
  const previewPngBase64=await bitmap('png')
  const neighborSummaries=[{id:'caption',bbox:{x:64,y:42,width:20,height:20},tag:'text',text:'A'}]
  const ai={svg,targetIds:['box'],instruction:'Change fill',previewPngBase64,neighborSummaries}
  let asks=0
  const result=await patchSvgElements(ai,async(system,context,png)=>{
    asks++
    assert.equal(png,previewPngBase64)
    assert.match(system,/operations/)
    const parsed=JSON.parse(context)
    assert.deepEqual(parsed.neighborSummaries,neighborSummaries)
    assert.deepEqual(parsed.targetIds,['box'])
    assert.equal(parsed.targets.length,1)
    assert.doesNotMatch(parsed.targets[0],/<text/)
    return JSON.stringify({operations,summary:'Changed'})
  })
  assert.equal(asks,1)
  assert.equal(result.svg,local.svg)
  assert.equal(result.summary,'Changed')
  assert.equal(result.mode,'operations')
  for(const extra of [{previewPngBase64:await bitmap('jpeg')},{previewPngBase64:await bitmap('png',1025,1)},
    {previewPngBase64:previewPngBase64.slice(0,-4)},{previewPngBase64:Buffer.alloc(2*1024*1024+1).toString('base64')},
    {previewPngBase64:Buffer.alloc(50).toString('base64')},{neighborSummaries:[{id:'x',bbox:{x:0,y:0,width:-1,height:1}}]}])
    await assert.rejects(patchSvgElements({...ai,...extra},never),{status:400})
  await assert.rejects(patchSvgElements(ai,async()=>JSON.stringify({operations:[{op:'setText',targetId:'caption',text:'B'}],summary:'wrong'})),{status:422})
  const revised=await patchSvgElements(ai,async()=>JSON.stringify({replacements:{box:'<rect data-tuyan-id="box" width="9" height="9"/>'},summary:'Updated'}))
  assert.equal(revised.mode,'replacements')
  assert.match(revised.svg,/width="9"/)
  const invalid={...ai,svg:svg.replace('0 0 160 80','0 0 0 0')}
  await assert.rejects(patchSvgElements(invalid,async()=>JSON.stringify({operations,summary:'bad canvas'})),
    {status:422,businessCode:'SVG_PATCH_RENDER_FAILED'})
  await assert.rejects(patchSvgElements({...ai,targetIds:['caption']},async()=>JSON.stringify({
    operations:[{op:'setText',targetId:'caption',text:'🖊'}],summary:'unrenderable'})),{status:422,businessCode:'SVG_PATCH_RENDER_FAILED'})
  const priorGlyph=svg.replace('</svg>','<text x="3" y="15">🖊</text></svg>')
  assert.ok((await patchSvgElements({svg:priorGlyph,operations},never)).warnings.length)
  await assert.rejects(patchSvgElements({svg:priorGlyph,operations:[{op:'setText',targetId:'caption',text:'🖊'}]},never),
    {status:422,businessCode:'SVG_PATCH_RENDER_FAILED'})
})
