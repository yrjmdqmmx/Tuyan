import assert from 'node:assert/strict'
import {defaultJournalSelection, journalSnapshot, type JournalDefinition} from '../../../../packages/api/src/journal-rules.js'
import {pngGenerationPrompt, pngRefinePrompt, pngPlanningConstraint, PNG_REVISION_REQUIREMENTS} from '../../../../packages/api/src/png-workflow.js'

const stages = ['initial','revision','production'] as const
const purposes = ['main','supplementary','graphical_abstract','toc','cover'] as const

export function assertWanJournalBudget(journals:JournalDefinition[], version:string) {
  const modelRoutes = {image:{accessProvider:'bailian',modelId:'wan2.7-image'}}
  const extra = {referenceAnalysis:'',retrievalContext:''}
  const plan = (body:Record<string,unknown>) => {
    const limit = Number(pngPlanningConstraint(body,extra).match(/at most (\d+) characters/)![1])
    assert.ok(limit>=400 && limit<=2400)
    return '🧬'.repeat(limit)
  }
  let count = 0
  for (const {id} of journals) for (const stage of stages) for (const purpose of purposes) {
    const journalProfile = journalSnapshot({...defaultJournalSelection(id), version, stage, purpose})!
    const body = {generationPath:'model-v1',methodContent:'绘制工作流',figureTypeId:'workflow',outputFormat:'png',modelRoutes,journalProfile}
    const text = plan(body)
    const revision = pngGenerationPrompt(body,text,{...extra,revisionRequirements:PNG_REVISION_REQUIREMENTS},true)
    assert.ok([...revision].length<=5000 && revision.endsWith(text) && revision.includes(version),id)
    count++
    for (const refineMode of ['direct-edit','regenerate']) {
      const refine = {action:'refineImage',modelRoutes,refineMode,editInstruction:'移动箭头🔬',generationContext:{journalProfile,negativePrompt:'保留标注'}}
      const edit = plan(refine), prompt = pngRefinePrompt(refine,edit)
      assert.ok([...prompt].length<=5000 && prompt.includes(edit) && prompt.includes('移动箭头🔬') && prompt.includes(version),id)
      count++
    }
  }
  assert.equal(count,2700)
}
