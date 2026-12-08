const runtimeKeys=['id','sourceUrls','provider','modelIds','roles','protocols','regions','status','statusReason','controls','clearFields','checkedAt','operations','transport','exclusiveEffortBudget','requiresBudgetWhenEnabled','budgetRequiresEnabled','invalidCombinations','budgetRelation','budgetOutputField','dropSamplingWhenThinking','dropSamplingOnProviderDefault','dropSamplingAlways','allowEffortWithoutThinking']

export function runtimeThinkingProfile(raw) {
  const p=Object.fromEntries(runtimeKeys.filter(k=>raw[k]!==undefined).map(k=>[k,raw[k]]))
  const c=raw.constraints && !Array.isArray(raw.constraints) ? raw.constraints : {}
  p.checkedAt ||= '2026-09-22'
  p.budgetRelation ||= c.outputBudgetRelation
  p.dropSamplingWhenThinking ||= Boolean(c.dropSamplingWhenThinking)
  p.dropSamplingAlways ||= Boolean(c.omitSampling)
  // Exact channel contracts can retain sampling fields that remain effective.
  p.samplingFields=raw.samplingFields ?? [...new Set([...(Array.isArray(c.dropSamplingWhenThinking)?c.dropSamplingWhenThinking:[]),...(c.omitSampling||[]),'temperature','top_p','top_k'])]
  p.thinkingCannotDisable=Boolean(c.thinkingCannotDisable)
  p.effortRequiresThinking=Boolean(c.effortRequiresThinking)
  p.effortEnableField=c.effortEnableField
  p.budgetRequiresThinking=Boolean(c.budgetRequiresThinking)
  p.disabledEffortValues=c.disabledEffortValues || ['none','off']
  p.promptExtendField=c.promptExtendField
  p.promptExtendModeField=c.promptExtendModeField
  p.requiresNoInputImages=Boolean(c.requiresNoInputImages || raw.provider==='replicate' && raw.modelIds.some(id=>/^wan-video\/wan-2\.7-image/.test(id)))
  p.requiresNonSequentialGeneration=Boolean(c.requiresNonSequentialGeneration || p.requiresNoInputImages)
  p.exclusiveEffortBudget ||= Boolean(c.mutuallyExclusiveFields?.includes('reasoning_effort') || c.exclusiveEffortBudget || c.mutuallyExclusive?.includes('effort') && c.mutuallyExclusive?.includes('budget'))
  p.operations ||= raw.roles.includes('image') ? p.requiresNoInputImages ? ['generation'] : ['generation','editing'] : ['text']
  if (raw.roles.includes('image') && p.operations.includes('generation') && !p.operations.includes('editing')) { p.requiresNoInputImages = true; p.requiresNonSequentialGeneration = true }
  p.transport=p.transport ? {endpointAliases:p.transport.endpointAliases,pinnedSchemaVersion:p.transport.pinnedSchemaVersion} : {}
  p.controls=p.controls.map(control=>{
    const mappings=raw.requestMappings?.find(m=>m.key===control.key)?.providerAliases
    return {...control, ...(control.field==='thinking_strategy'?{label:'思考策略'}:{}), ...(mappings?{providerAliases:mappings}:{})}
  })
  return p
}
