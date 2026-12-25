import test from 'node:test'
import assert from 'node:assert/strict'
import { recommendedVisualProfileForJournal } from '../../../packages/api/src/semantic-palettes.mjs'
import { workflowContext, svgStyleContext } from '../../../packages/api/src/workflow-prompts.js'
import { defaultJournalSelection, journalSnapshot } from '../../../packages/api/src/journal-rules.js'
import { normalizeFigureStyle } from '../../../packages/figure-taxonomy/src/figure-style.js'
import { validateFigureExecution, validatedProjectVisualFields, figureRequestFields } from '../src/figure-contract.js'
import { resolveJournalPlotOptions } from '../src/journal-plot-options.js'
import { materialPlotProgram, plotPublicationInstructions } from '../src/material-plot-style.js'

const profile = recommendedVisualProfileForJournal('nature')
profile.entityBindings.push({id:'one',label:'Proposed',color:'#0072B2',role:'categorical',marker:'circle',lineStyle:'solid'})
const fields = { projectFontFamily:'Helvetica', projectVisualProfile:profile }

test('Core validates new and uploaded-source fields, preserving the scalar style boundary', () => {
  const body = {...fields, caption:'ignored'}
  validateFigureExecution(body)
  assert.deepEqual(figureRequestFields(body),fields)
  assert.deepEqual(validatedProjectVisualFields(body),fields)
  assert.throws(()=>normalizeFigureStyle({visualProfile:profile}),/FIGURE_STYLE_INVALID/)
  for (const patch of [{projectVisualProfile:null},{projectVisualProfile:{...profile,minFontPt:40}},
    {projectFontFamily:'arbitrary.css'}]) {
    for (const validate of [validateFigureExecution,validatedProjectVisualFields]) {
      assert.throws(()=>validate({...fields,...patch}),{businessCode:'FIGURE_INPUT_INVALID'})
    }
  }
})
test('new, compact, SVG and frozen refinement contexts carry identical resolved project locks', () => {
  const lock = svgStyleContext(fields).projectVisualLock!
  assert.equal(lock.fontFamily,'Helvetica')
  assert.equal(lock.palettes.categorical!.colors[0],'#0072B2')
  assert.equal(lock.palettes.diverging!.midpointHex,'#ECECEB')
  assert.equal(lock.palettes.periodic!.cyclic,true)
  assert.deepEqual(lock.entityBindings,profile.entityBindings)
  for (const input of [{...fields,outputFormat:'png'},{...fields,outputFormat:'svg'},
    {action:'refineImage',generationContext:fields,projectVisualProfile:recommendedVisualProfileForJournal('science')}]) {
    for (const mode of ['full','image'] as const)
      assert.deepEqual(JSON.parse(workflowContext(input,'',{},mode)).projectVisualLock,lock)
  }
  assert.ok(!workflowContext({}).includes('projectVisualLock'))
  assert.equal(svgStyleContext(fields).figureStyleToken.minFontPt,profile.minFontPt)
})
test('plot typography prioritizes explicit chart options, then project, then journal', () => {
  const body = {...fields, journalProfile:journalSnapshot(defaultJournalSelection('prl'))}
  const {renderOptions} = resolveJournalPlotOptions(body)
  assert.equal(renderOptions.font_family,'Helvetica')
  assert.equal(renderOptions.min_font_pt,profile.minFontPt)
  assert.equal(renderOptions.min_line_width_pt,profile.minStrokePt)
  const options = {fontFamily:'Arial', minFontPt:11, minLineWidthPt:2}
  const explicit = resolveJournalPlotOptions({...body,figureData:{options}}).renderOptions
  assert.equal(explicit.font_family,'Arial')
  assert.equal(explicit.min_font_pt,11)
  assert.equal(explicit.min_line_width_pt,2)
})
test('Matplotlib preamble serializes labels as data and preserves zero and cyclic colors', () => {
  const label = 'A"); print("not code") #'
  const input = {projectVisualProfile:{...profile,entityBindings:[{...profile.entityBindings[0],label}]}}
  const program = materialPlotProgram(input,'pass')
  const read = (name:string) => JSON.parse(program.split('\n').find(line=>line.startsWith(name+' = '))!.split(' = ')[1])
  assert.deepEqual(read('TUYAN_ENTITY_COLORS'),{[label]:{color:'#0072B2',lineStyle:'solid',marker:'circle'}})
  const palette = read('TUYAN_SEMANTIC_PALETTE')
  assert.equal(palette.diverging_midpoint,palette.diverging[4])
  assert.equal(palette.periodic[0],palette.periodic.at(-1))
  assert.ok(palette.soft_fill && palette.sequential)
  assert.match(program,/def _tuyan_cmap\(role\)/)
  assert.match(program,/def _tuyan_entity_color\(label\)/)
  assert.ok(!program.includes(label))
  assert.ok(!materialPlotProgram({},'pass').includes('TUYAN_ENTITY_COLORS'))
  assert.match(plotPublicationInstructions(input),/#0072B2/)
})
