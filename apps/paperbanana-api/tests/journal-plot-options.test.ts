import assert from 'node:assert/strict'
import test from 'node:test'
import {defaultJournalSelection, journalSnapshot} from '../../../packages/api/src/journal-rules.js'
import {deterministicPlotStyle} from '../../../packages/figure-taxonomy/src/plot.js'
import {createRefineRuntime} from '../../../test-support/refine-runtime.mjs'
import {validateFigureExecution} from '../src/figure-contract.js'
import {resolveJournalPlotOptions} from '../src/journal-plot-options.js'
import {executeMcpTool} from '../src/mcp-tools.js'
import {renderPlot} from './helpers/plot-worker.js'

const journal = (id:string) => journalSnapshot(defaultJournalSelection(id))!
const data = {source:'Synthetic test data', rows:[{label:'A',value:1},{label:'B',value:3}], units:{value:'mg'}}

test('journal defaults reach the immutable data plot while explicit options win', () => {
  assert.deepEqual(resolveJournalPlotOptions({}).renderOptions,{})
  const nature = {journalProfile:journal('nature')}
  const {renderOptions,plotFontRange} = resolveJournalPlotOptions(nature)
  assert.deepEqual(renderOptions,{width_mm:89,min_font_pt:5,font_family:'Arial',min_line_width_pt:0.25})
  assert.equal(deterministicPlotStyle({plotFontRange}).fontSize,7)
  assert.equal(deterministicPlotStyle({}).fontSize,12)
  assert.equal(resolveJournalPlotOptions({...nature,projectFontFamily:'Helvetica'}).renderOptions.font_family,'Helvetica')
  const overrides = resolveJournalPlotOptions({...nature,projectFontFamily:'Helvetica',figureData:{
    options:{widthMm:176,dpi:600,transparent:false,fontFamily:'Times New Roman',minFontPt:9,minLineWidthPt:1.1}
  }})
  assert.deepEqual(overrides.renderOptions, {width_mm:176,dpi:600,transparent:false,font_family:'Times New Roman',
    min_font_pt:9,min_line_width_pt:1.1})
  assert.equal(deterministicPlotStyle(overrides).fontSize,9)
  const lineart = journalSnapshot({...defaultJournalSelection('acs-omega')!,rasterKind:'lineart'})
  assert.equal(resolveJournalPlotOptions({journalProfile:lineart}).renderOptions.dpi,1200)
  const extended = journalSnapshot({...defaultJournalSelection('nature')!,purpose:'supplementary'})
  assert.equal(resolveJournalPlotOptions({journalProfile:extended}).renderOptions.dpi,200)
  assert.deepEqual(resolveJournalPlotOptions({journalProfile:journal('frontiers-ai')}).renderOptions,
    {width_mm:85,dpi:300,min_font_pt:8,min_line_width_pt:2})
  assert.equal(resolveJournalPlotOptions({journalProfile:journal('scientific-reports')}).renderOptions.font_family,'Arial')
  assert.equal(resolveJournalPlotOptions({journalProfile:journal('caijing-luncong')}).renderOptions.font_family,undefined)
})

test('unsafe family names and out-of-bounds baselines are rejected at admission and by MCP', async () => {
  assert.throws(()=>validateFigureExecution({projectFontFamily:'file:///tmp/font'}), /projectFontFamily/)
  for (const options of [{fontFamily:'Arial\ninvalid'},{minFontPt:3},{minFontPt:37},{minLineWidthPt:NaN},{minLineWidthPt:11}]) {
    assert.throws(()=>validateFigureExecution({figureData:{options}}), {businessCode:'FIGURE_INPUT_INVALID'})
  }
  let attempts=0
  await assert.rejects(executeMcpTool('tuyan.render_plot',{figureTypeId:'bar',data,options:{fontFamily:'bad.ttf'}},
    async()=>{attempts++;throw Error('Unexpected render')}),{status:400})
  assert.equal(attempts,0)
})

test('MCP data plots receive the same journal specs and project font through the worker wire', async () => {
  const result = await executeMcpTool('tuyan.render_plot',{
    figureTypeId:'bar',data,journalId:'plos-one',projectFontFamily:'Helvetica',options:{fontFamily:'DejaVu Sans'},
    exportFormats:['svg','png']
  },async (code,vector,options)=>{
    assert.deepEqual(options,{export_formats:['svg','png'],font_family:'DejaVu Sans',width_mm:85,dpi:300,min_font_pt:8})
    const rendered=await renderPlot({code,vector_output:vector,...options})
    assert.ok(rendered.ok,rendered.error)
    return {base64:rendered.image_base64,error:'',svg:Buffer.from(rendered.svg_base64,'base64').toString()}
  })
  assert.ok('files' in result)
  const svg = Buffer.from(result.files.svg,'base64').toString()
  assert.match(svg,/DejaVu Sans/)
  assert.match(svg,/width="240\.94\d+pt"/)
  const width = Buffer.from(result.files.png,'base64').readUInt32BE(16)
  assert.equal(width,1004)
  assert.ok(width*25.4/85 >= 300)
})

test('smart-v2 sends the journal and project defaults to the real local plot worker with fixture model replies', async () => {
  const runtime = await createRefineRuntime()
  const previous = process.env.PLOT_WORKER_URL
  process.env.PLOT_WORKER_URL = 'http://plot-fixture.invalid'
  try {
    let renders=0
    runtime.legacy.configureRuntimeFetch(async (url:string, init:RequestInit)=>{
      if (String(url).endsWith('/models')) return Response.json({data:[]})
      const wire=JSON.parse(String(init.body))
      if(String(url).endsWith('/render')) {
        assert.equal(wire.font_family,'DejaVu Sans')
        assert.equal(wire.min_font_pt,5)
        assert.equal(wire.min_line_width_pt,0.25)
        assert.equal(wire.width_mm,89)
        renders++
        return Response.json(await renderPlot(wire))
      }
      const content = JSON.stringify({plan:'Use the rows',plotStyle:{width:9,height:6,fontSize:12}})
      return Response.json({output_text:content,choices:[{message:{content}}]})
    })
    const created=await runtime.post({
      action:'createJob', provider:'openai', apiKeys:{openai:'fixture'}, mainModelName:'gpt-5.6-sol',
      imageModelName:'gpt-image-2',referenceVisionModelName:'gpt-5.6-sol',generationPath:'smart-v2',
      taskName:'plot',figureTypeId:'bar',figureData:data,outputFormat:'svg',projectFontFamily:'DejaVu Sans',
      journalSelection:{...defaultJournalSelection('nature'),contentType:'data'},
      requirements:'Plot both synthetic measurements.',pipelineMode:'vanilla',visionMode:'none',
      retrievalSetting:'none',maxCriticRounds:0,numCandidates:1,imageSize:'1K',aspectRatio:'auto'
    })
    assert.equal(created.data.code,0,JSON.stringify(created.data))
    await runtime.legacy.drainJobAdmission()
    const job=(await runtime.post({action:'getJob',jobId:created.data.jobId})).data.job
    assert.equal(job.status,'succeeded',job.error)
    assert.equal(job.projectFontFamily,'DejaVu Sans')
    assert.equal(renders,1)
    const stored=runtime.objects.get(job.resultImages[0].objectKey)
    assert.ok(stored)
    const svg=stored.bytes.toString()
    assert.match(svg,/DejaVu Sans/)
    assert.match(svg,/7px/)
    assert.match(svg,/width="252\.28\d+pt"/)
  } finally {
    if (previous===undefined) delete process.env.PLOT_WORKER_URL
    else process.env.PLOT_WORKER_URL=previous
    await runtime.close()
  }
})
