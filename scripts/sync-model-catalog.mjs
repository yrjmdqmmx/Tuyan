// --check verifies generated catalog drift without file writes or network.
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from '../apps/paperbanana-api/node_modules/typescript/lib/typescript.js'
import { buildSync, transformSync } from 'esbuild'
import { packModelCatalog } from './lib/pack-model-catalog.mjs'
import { supplementModelAudit } from './lib/model-audit-supplement.mjs'
import { miniModelCatalog, miniModelAudit, webModelAudit } from './lib/mini-model-catalog.mjs'
import { catalogCardFacts, needsImageInput, supportedModalities } from '../apps/web/src/lib/catalogCardFacts.js'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const miniWrites = new Map()
const check = process.argv.includes('--check')
// Explicit opt-out for isolated Web/Core work while the Mini Program stream is paused.
// The default still checks/generates every client and therefore exposes pending drift.
const skipMiniprogram = process.argv.includes('--skip-miniprogram')
const specifications = JSON.parse(fs.readFileSync(path.join(root, 'config/model-specifications.json'), 'utf8'))
const specificationsRuntime = fs.readFileSync(path.join(root, 'packages/types/src/model-specifications.ts'), 'utf8')
write(path.join(root, 'apps/web/src/lib/modelSpecifications.js'), '// Generated from packages/types/src/model-specifications.ts\n' + ts.transpileModule(specificationsRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
const config = JSON.parse(fs.readFileSync(path.join(root, 'config/model-catalog-updates.json'), 'utf8'))
const backend = path.join(root, 'apps/paperbanana-api/runtime/handler.ts')
let source = fs.readFileSync(backend, 'utf8')
const start = '// BEGIN GENERATED AUDITED CATALOG'
const end = '// END GENERATED AUDITED CATALOG'
const sizeConfig = JSON.parse(fs.readFileSync(path.join(root, 'config/image-size-contracts.json'), 'utf8'))
const sizeRuntime = fs.readFileSync(path.join(root, 'packages/types/src/image-size-contract.ts'), 'utf8')
const lines = [start, '// Source: config/model-catalog-updates.json; run node scripts/sync-model-catalog.mjs.']
const modelAudit = supplementModelAudit(JSON.parse(fs.readFileSync(path.join(root, 'config/model-audit.generated.json'), 'utf8')),
  JSON.parse(fs.readFileSync(path.join(root, 'config/channel-audit/model-audit-supplement-20261109.json'), 'utf8')),
  JSON.parse(fs.readFileSync(path.join(root, 'config/removed-models.json'), 'utf8')),
  JSON.parse(fs.readFileSync(path.join(root, 'config/channel-audit/deprecations-addendum-20261109.json'), 'utf8')))
write(path.join(root, 'config/model-audit.generated.json'), JSON.stringify(modelAudit) + '\n')
const modelAuditData = 'export const MODEL_AUDIT_DATA: any = ' + JSON.stringify(modelAudit) + '\n'
write(path.join(root, 'packages/api/src/model-audit-data.ts'), '// Generated from config/model-audit.generated.json\n' + modelAuditData)
const modelAuditSource = fs.readFileSync(path.join(root, 'packages/api/src/model-audit.ts'), 'utf8').replace(/^import .* from .*\n/gm, '')
lines.push(modelAuditData, modelAuditSource)
write(path.join(root, 'apps/auth-gateway/src/model-audit.js'), '// Generated from packages/api/src/model-audit.ts and config/model-audit.generated.json\n' + modelAuditData.replace(': any', '') + ts.transpileModule(modelAuditSource, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
// All runtimes share the same display names and unavailable wording.
const clientAuditSource = modelAuditSource
const miniAuditSource = clientAuditSource
  .replace('sourceLinks: details?.sourceLinks || []', "sourceLabel: row?.[6] || '官方文档', specificationSourceUrl: details?.specificationSourceUrl, vendorSources: details?.vendorSources || [], retirementSources: details?.retirementSources || []")
  .replace(/export function modelDisplayName[\s\S]*?(?=export function removedModelHint)/, `export function modelDisplayName(channel: string, id: string): string {
  return removedModel(channel, id)?.displayName
    || STATIC_MODEL_REGISTRY[channel]?.models.find((model: { id: string }) => model.id === id)?.label
    || id.replace(/^accounts\\/[^/]+\\/models\\//, '')
}

`)
  .replace('  unknownModalities?: string[]', '  suffix?: string\n  unknownModalities?: string[]')
  .replace('  if (details?.unknownInputModalities)', '  result.totalContextTokens.suffix = details?.suffix\n  if (details?.unknownInputModalities)')
  .replace(/^[ \t]*\/\/.*\n/gm, '')
  .replace(/export function assertAuditedModelAvailable[\s\S]*?(?=export function withModelAudit)/, '').replace(/export function assertModelLibraryAdditions[\s\S]*$/, '')
write(path.join(root, 'apps/miniprogram/miniprogram/utils/model-audit.ts'), '// Generated card helpers from packages/api/src/model-audit.ts\nimport { STATIC_MODEL_REGISTRY } from \'./static-model-catalog\'\nconst MODEL_AUDIT_DATA = require(\'./model-audit-data.js\')\n' + miniAuditSource.trimEnd())
const presentation = JSON.parse(fs.readFileSync(path.join(root, 'config/model-presentation.json'), 'utf8'))
const presentationData = `export const MODEL_PRESENTATION: {
  channels: Record<string, string>;
  vendors: Record<string, {label: string; labelEn?: string; labelZh?: string; nameSource?: string; aliases: string[]; source: string; legalName?: string; parentCompany?: string}>;
  routes: {channels: string[]; pattern: string; vendorId: string; source: string}[];
  families: {id: string; vendorId: string; newestFirst: string[]; source: string}[];
  releases: {vendorId: string; pattern: string; releasedAt: string | null; source: string; channels?: string[]; lifecycle?: string; releaseKind?: string}[];
  reviewedAt: string;
} = ${JSON.stringify(presentation)}\n`
write(path.join(root, 'packages/types/src/model-presentation-data.ts'), '// Generated from config/model-presentation.json\n' + presentationData)
const presentationRuntime = presentationData + fs.readFileSync(path.join(root, 'packages/types/src/model-presentation.ts'), 'utf8').replace(/^import .*model-presentation-data\.js'\n/m, '')
lines.push(presentationRuntime)
write(path.join(root, 'apps/web/src/lib/modelPresentation.js'), '// Generated from packages/types/src/model-presentation.ts and config/model-presentation.json\n' + ts.transpileModule(presentationRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
// Keep the dictionary once, rather than in both Mini TS and compiled JS.
write(path.join(root, 'apps/miniprogram/miniprogram/utils/model-presentation-data.js'), '// Generated from config/model-presentation.json; existing lossless catalog codec.\nmodule.exports = require("./unpack-model-catalog.js").unpackModelCatalog(' + JSON.stringify(packModelCatalog(presentation)) + ')\n')
const miniPresentation = presentationRuntime.replace(JSON.stringify(presentation), "require('./model-presentation-data.js')")
write(path.join(root, 'apps/miniprogram/miniprogram/utils/model-presentation.ts'), '// Generated from packages/types/src/model-presentation.ts and config/model-presentation.json\n' + miniPresentation)
const aspectRuntime = fs.readFileSync(path.join(root, 'packages/types/src/aspect-ratios.ts'), 'utf8')
write(path.join(root, 'apps/web/src/lib/aspectRatios.js'), '// Generated from packages/types/src/aspect-ratios.ts\n' + ts.transpileModule(aspectRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
write(path.join(root, 'apps/miniprogram/miniprogram/utils/aspect-ratios.ts'), '// Generated from packages/types/src/aspect-ratios.ts\n' + aspectRuntime)
const imageChannelRoutes = JSON.parse(fs.readFileSync(path.join(root, 'config/image-channel-routes.json'), 'utf8'))
const routeModule = '// Generated from config/image-channel-routes.json.\nexport const IMAGE_CHANNEL_ROUTES: Record<string, any> = ' + JSON.stringify(imageChannelRoutes) + '\n'
write(path.join(root, 'packages/api/src/image-channel-routes.ts'), routeModule)
const channelAuditDir = path.join(root, 'config/channel-audit')
const auditContracts = Object.assign({}, ...['runware-contracts.json','cn-contracts.json','official-contracts.json','frontier-refresh-contracts.json','v381-contracts.json','catalog-20261009-contracts.json','catalog-20261016-contracts.json','catalog-20261019-contracts.json','catalog-20261026-contracts.json','catalog-20261109-contracts.json','catalog-20261130-contracts.json'].map(name => JSON.parse(fs.readFileSync(path.join(channelAuditDir,name),'utf8'))))
const auditRefine = Object.assign({}, ...['runware-refine-controls.json','cn-refine-controls.json','official-refine-controls.json','catalog-20261016-refine-controls.json'].map(name => JSON.parse(fs.readFileSync(path.join(channelAuditDir,name),'utf8'))))
const auditData = 'export const AUDITED_CHANNEL_CONTRACTS: Record<string, any> = ' + JSON.stringify(auditContracts) + '\n'
const auditedInputPolicy = Object.fromEntries(Object.entries(auditContracts).filter(([,c])=>c.generateInputPolicy!==false).map(([key,c]) => {
  const policy = {maxCount:c.productImageCap ?? Math.min(3,c.maxImages || 0),source:c.source}
  if (c.taskType==='vidu') Object.assign(policy,{minDimension:128,maxAspectRatio:4})
  if (c.taskType==='seedream') Object.assign(policy,{minDimension:14,maxAspectRatio:16})
  for (const x of c.schema?.['x-constraints'] || []) {
    if(x.scope!=='each'||x.when)continue
    if(['width','height'].includes(x.operation)) { if(x.minimum)policy.minDimension=Math.max(policy.minDimension || 1,x.minimum);if(x.maximum)policy.maxDimension=Math.min(policy.maxDimension || 4096,x.maximum) }
    if(x.operation==='ratio')policy.maxAspectRatio=Math.min(x.maximum || 200,1/(x.minimum || .005))
    if(x.operation==='fileSize'&&x.maximum)policy.maxBytes=Math.min(4*1024*1024,x.maximum)
  }
  return [key,policy]
}))
const policyFile=path.join(root,'packages/api/src/reference-upload.ts')
let policySource=fs.readFileSync(policyFile,'utf8')
const policyStart='// BEGIN GENERATED CHANNEL INPUT POLICY',policyEnd='// END GENERATED CHANNEL INPUT POLICY'
const policyBlock=policyStart+'\nconst auditedInputPolicy: Record<string, Partial<ReferenceSubmissionPolicy>> = '+JSON.stringify(auditedInputPolicy)+'\n'+policyEnd
policySource=policySource.includes(policyStart)?policySource.slice(0,policySource.indexOf(policyStart))+policyBlock+policySource.slice(policySource.indexOf(policyEnd)+policyEnd.length):policySource+'\n'+policyBlock+'\n'
write(policyFile,policySource)
const auditRefineData = 'export const AUDITED_REFINE_CONTROLS: Record<string, any> = ' + JSON.stringify(auditRefine) + '\n'
write(path.join(root,'packages/api/src/audited-channel-data.ts'),'// Generated from config/channel-audit.\n'+auditData)
write(path.join(root,'packages/api/src/audited-refine-data.ts'),'// Generated from config/channel-audit.\n'+auditRefineData)
lines.push(auditData,fs.readFileSync(path.join(root,'packages/api/src/audited-channel-contracts.ts'),'utf8').replace(/^import .* from .*\n/gm,''))
const refineRuntime = auditRefineData + fs.readFileSync(path.join(root, 'packages/types/src/refine.ts'), 'utf8') + fs.readFileSync(path.join(root, 'packages/api/src/refine-controls.ts'), 'utf8').replace(/^(?:import|import type|export type) .* from .*\n/gm, '')
write(path.join(root, 'apps/web/src/lib/refineControls.js'), '// Generated from packages/api/src/refine-controls.ts\n' + ts.transpileModule(refineRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
lines.push(refineRuntime)
const channelRuntime = fs.readFileSync(path.join(root, 'packages/api/src/image-channel-adapters.ts'), 'utf8').replace(/^import .* from .*\n/gm, '')
const regionRuntime = fs.readFileSync(path.join(root, 'packages/types/src/provider-regions.ts'), 'utf8')
lines.push(regionRuntime)
const regionJs = ts.transpileModule(regionRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
write(path.join(root, 'apps/web/src/lib/providerRegions.js'), '// Generated from packages/types/src/provider-regions.ts\n' + regionJs)
write(path.join(root, 'apps/miniprogram/miniprogram/utils/provider-regions.ts'), '// Generated from packages/types/src/provider-regions.ts\n' + regionRuntime)
// New Bailian workspace routes share one validator across Web, Gateway and Core.
const bailianContract = JSON.parse(fs.readFileSync(path.join(root, 'config/bailian-workspace.json'), 'utf8'))
const bailianData = 'export const BAILIAN_WORKSPACE_CONTRACT: {version:number; checkedAt:string; regions:Record<string,string>; models:Record<string,{regions:string[]; sourceUrls:string[]; productInputModalities:string[]; notes:string}>} = ' + JSON.stringify(bailianContract) + '\n'
write(path.join(root, 'packages/api/src/bailian-workspace-data.ts'), '// Generated from config/bailian-workspace.json\n' + bailianData)
const bailianRuntime = bailianData + fs.readFileSync(path.join(root, 'packages/api/src/bailian-workspace.ts'), 'utf8').replace(/^import .* from .*\n/gm, '')
lines.push(bailianRuntime)
const bailianJs = '// Generated from config/bailian-workspace.json and packages/api/src/bailian-workspace.ts\n' + ts.transpileModule(bailianRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText
write(path.join(root, 'apps/web/src/lib/bailianWorkspace.js'), bailianJs)
write(path.join(root, 'apps/auth-gateway/src/bailian-workspace.js'), bailianJs)
const textChannelRuntime = fs.readFileSync(path.join(root, 'packages/api/src/text-channel-adapters.ts'), 'utf8').replace(/^import .* from .*\n/gm, '')
for (const [file, names] of [['official-image-channels.ts',['callOfficialImageChannel','buildOfficialImageRequest','STEP_IMAGE_SUBMISSION_CUTOFF']],['qianfan-image-channel.ts',['callQianfanImageChannel','buildQianfanImageRequest']],['novita-image-channel.ts',['callNovitaImageChannel','buildNovitaImageRequest']]]) {
  const moduleSource=fs.readFileSync(path.join(root,'packages/api/src',file),'utf8').replace(/^import .* from .*\n/gm,'').replace(/\bexport /g,'')
  lines.push(`const {${names.join(',')}} = (()=>{${moduleSource}\nreturn {${names.join(',')}}})()`)
}
lines.push(routeModule, channelRuntime, textChannelRuntime, `const extendedModelChannels: Record<string, any> = ${JSON.stringify(config.channels || {})}`)
lines.push(`const auditedModelAliases: Record<string, Record<string, string>> = ${JSON.stringify(config.aliases || {})}`)
lines.push(`const auditedDisabledIdentities: Record<string, Record<string, any>> = ${JSON.stringify(config.disabled || {})}`)
for (const [provider, channel] of Object.entries(config.channels || {})) {
  lines.push(`staticModelRegistry[${JSON.stringify(provider)}] = ${JSON.stringify({accessKind:channel.accessKind, routeContractVersion:1, accountCatalogRequired:false, defaults:channel.defaults, models:[]})}`)
}
const tokenDanceCatalog = JSON.parse(fs.readFileSync(path.join(root, 'config/tokendance/catalog.json'), 'utf8'))
// TokenDance has one canonical audit snapshot; derive all clients from it.
config.providers.tokendance = [...tokenDanceCatalog.models].filter(m => m.roles.length || m.selectable === false).sort((a,b) => (b.created ?? 0)-(a.created ?? 0) || a.id.localeCompare(b.id)).map(m => {
  if (m.selectable === false) {
    // A directory listing can supply card facts before any execution protocol is approved.
    const image = m.outputModalities.includes('image')
    return { id:m.id, label:m.name, roles:[image ? 'image' : 'main'], protocol:image ? 'ark-images' : 'openai-chat-completions',
      availabilityNotes:m.excludedReason,
      capabilities:{referenceImages:false, imageGeneration:false, imageEditing:false, imageEditMode:'none', outputFormats:[]},
      metadata:{vendor:m.vendorId, verified:false, verificationState:'catalog', officialSourceUrl:m.sourceUrl,
        selectable:false, disabledReason:m.excludedReason, inputModalities:[], outputModalities:[], regions:['tokendance-global'],
        catalogReview:{status:'pending', kind:'adapter', checkedAt:m.reviewedAt, reason:m.excludedReason, sourceUrls:[m.sourceUrl, 'https://tokendance.space/docs/changelog.md']}} }
  }
  const image = m.roles.includes('image'), vision = m.roles.includes('vision')
  return { id:m.id, label:m.name.replace('：',': ').split(': ').slice(1).join(': ') || m.name,
    roles:m.roles.filter(role => ['main','vision','image'].includes(role)), protocol:image?'ark-images':'openai-chat-completions',
    availabilityNotes:'官方目录及协议已核对，真实调用待验证。'+m.conflicts.join(''),
    capabilities:{referenceImages:vision||image,maxReferenceImages:vision?3:image?1:0,imageGeneration:image,imageEditing:image,imageEditMode:image?'direct-edit':'none',outputFormats:image?['png']:[],...(image?{providerMaxReferenceImages:m.id.endsWith('pro')?10:14}:{})},
    metadata:{catalogPresence:m.catalogPresence,vendor:m.vendorId,lifecycle:m.lifecycle || 'unknown',releaseKind:m.releaseKind || '',lifecycleSourceUrl:m.lifecycleSourceUrl,verified:false,verificationState:'catalog',officialSourceUrl:m.sourceUrl,inputModalities:m.inputModalities,outputModalities:m.outputModalities,regions:['tokendance-global']}}
})
const tokenDanceModels = 'export const TOKENDANCE_MODELS: {id: string; roles: string[]; protocols: string[]}[] = ' + JSON.stringify(tokenDanceCatalog.models.map(m => ({id:m.id, roles:m.roles, protocols:m.supported_protocols}))) + '\n'
write(path.join(root, 'packages/api/src/tokendance-models.ts'), '// Generated from config/tokendance/catalog.json\n' + tokenDanceModels)
lines.push(fs.readFileSync(path.join(root, 'packages/api/src/execution-errors.ts'), 'utf8'), fs.readFileSync(path.join(root, 'packages/api/src/reference-selection.ts'), 'utf8'))
const universalRuntime = fs.readFileSync(path.join(root, 'packages/api/src/universal-api.ts'), 'utf8')
lines.push(universalRuntime)
write(path.join(root, 'apps/web/src/lib/universalContract.js'), '// Generated from packages/api/src/universal-api.ts\n' + ts.transpileModule(universalRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
write(path.join(root, 'apps/auth-gateway/src/universal-contract.js'), '// Generated from packages/api/src/universal-api.ts\n' + ts.transpileModule(universalRuntime, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
const universalMiniTypes = universalRuntime.slice(0, universalRuntime.indexOf('const universalErrorMessages')) + universalRuntime.slice(universalRuntime.indexOf('export interface UniversalInputLimits'), universalRuntime.indexOf('export const UNIVERSAL_PLATFORM_LIMITS'))
write(path.join(root, 'apps/miniprogram/miniprogram/utils/universal-api.ts'), '// Generated shared history types; configuration and execution are Web/Core-only.\n' + universalMiniTypes)
lines.push(fs.readFileSync(path.join(root, 'packages/api/src/tokendance-catalog.ts'), 'utf8'))
lines.push(tokenDanceModels, fs.readFileSync(path.join(root, 'packages/api/src/tokendance.ts'), 'utf8').replace(/^import .* from .*\n/gm, ''))
lines.push(sizeRuntime, `const imageSizeProfiles: Record<string, ImageSizeContract> = ${JSON.stringify(sizeConfig.profiles)}`, `const imageSizeRoutes: Record<string, {generation: string | null; editing: string | null; reviewedAt: string; sources: string[]; notes: string}> = ${JSON.stringify(sizeConfig.routes)}`)
lines.push(`export function resolveModelImageSize(provider: string, model: string, ratio: string, resolution: string, editing = false): ResolvedImageSize {
  const route = imageSizeRoutes[provider + '/' + model]
  const profile = route?.[editing ? 'editing' : 'generation']
  if (!profile) throw new Error('No image size contract for ' + provider + '/' + model + (editing ? ' edit' : ' generation'))
  return resolveImageSize(imageSizeProfiles[profile], ratio, resolution)
}`)
for (const [provider, models] of Object.entries(config.providers)) {
  for (const model of models) {
    const args = [model.id, model.label, model.roles, model.protocol, model.availabilityNotes, model.capabilities, model.metadata]
    lines.push(`upsertAuditedModel('${provider}', registryEntry(${args.map((x) => JSON.stringify(x)).join(', ')}))`)
  }
}
for (const [provider, models] of Object.entries(config.lifecycle)) {
  for (const [id, metadata] of Object.entries(models)) lines.push(`Object.assign(staticModelRegistry.${provider}.models.find((model) => model.id === ${JSON.stringify(id)})!, ${JSON.stringify(metadata)})`)
}
for (const [provider, regions] of Object.entries(config.regions || {})) lines.push(`for (const model of staticModelRegistry.${provider}.models) model.regions = ${JSON.stringify(regions)}`)
for (const [provider, models] of Object.entries(config.disabled || {})) {
  for (const [id, decision] of Object.entries(models)) {
    lines.push(`staticModelRegistry[${JSON.stringify(provider)}].models = staticModelRegistry[${JSON.stringify(provider)}].models.filter(model => model.id !== ${JSON.stringify(id)})`)
  }
}
lines.push(`for (const [key, route] of Object.entries(imageSizeRoutes)) {
  const slash = key.indexOf('/')
  const provider = key.slice(0, slash) as Exclude<Provider, 'openrouter'>
  const model = staticModelRegistry[provider]?.models.find((model) => model.id === key.slice(slash + 1))
  if (!model) throw new Error('Image contract references missing model: ' + key)
  const caps = model.capabilities
  const refineControls = refineControlsFor(provider, model.id)
  if (refineControls) caps.refineControls = refineControls
  caps.imageGeneration = Boolean(route.generation)
  caps.requiresSourceImage = !route.generation
  caps.sizeReviewedAt = route.reviewedAt
  caps.sizeSourceUrls = route.sources
  for (const operation of ['generation', 'editing'] as const) {
    const profile = route[operation] ? imageSizeProfiles[route[operation]!] : undefined
    const map = profile ? imageAspectRatiosByResolution(profile, allFixedAspectRatios) : {}
    const ratios = canonicalAspectRatios(Object.values(map).flat())
    if (operation === 'generation') {
      caps.resolutions = Object.keys(map)
      caps.aspectRatiosByResolution = map
      caps.aspectRatios = ratios
    } else {
      caps.refineResolutions = canonicalRefineResolutions(Object.keys(map))
      caps.refineAspectRatiosByResolution = map
      caps.refineAspectRatios = ratios
    }
  }
}`)
const versionAudit = JSON.parse(fs.readFileSync(path.join(root, 'config/model-version-audit.json'), 'utf8'))
for (const row of specifications.models) {
  const facts = row.specifications
  if (facts.version !== 1 || !facts.sourceUrls?.length || !/^\d{4}-\d{2}-\d{2}$/.test(facts.checkedAt)) throw new Error('Invalid specification provenance: ' + row.provider + '/' + row.modelId)
  for (const key of ['contextWindowTokens','maxInputTokens','maxOutputTokens']) if (facts[key] !== undefined && (!Number.isSafeInteger(facts[key]) || facts[key] <= 0)) throw new Error('Invalid token limit: ' + row.modelId)
  if (facts.manufacturer) {
    const reference = facts.manufacturer
    if (!reference.modelId || !['matched', 'reference-only'].includes(reference.identity) || !reference.sourceUrls?.length || !/^\d{4}-\d{2}-\d{2}$/.test(reference.checkedAt)) throw new Error('Invalid manufacturer provenance: ' + row.modelId)
    for (const url of reference.sourceUrls) if (new URL(url).protocol !== 'https:') throw new Error('Invalid manufacturer source: ' + row.modelId)
    for (const key of ['contextWindowTokens','maxInputTokens','maxOutputTokens']) if (reference[key] !== undefined && (!Number.isSafeInteger(reference[key]) || reference[key] <= 0)) throw new Error('Invalid manufacturer token limit: ' + row.modelId)
  }
  lines.push(`{ const model = staticModelRegistry[${JSON.stringify(row.provider)}]?.models.find(model => model.id === ${JSON.stringify(row.modelId)}); if (!model || model.protocol !== ${JSON.stringify(row.protocol)}) throw new Error('Specification identity mismatch: ${row.provider}/${row.modelId}'); model.specifications = ${JSON.stringify(facts)} }`)
}
for (const row of versionAudit.models.filter(row => row.channel !== 'openrouter')) {
  const version = {kind:row.kind, id:row.versionId, checkedAt:row.checkedAt, sourceUrl:row.sourceUrls[0]}
  lines.push(`Object.assign(staticModelRegistry[${JSON.stringify(row.channel)}].models.find(model => model.id === ${JSON.stringify(row.apiModelId)})!, ${JSON.stringify({label:row.displayName,version,...(row.apiIdentifier ? {apiIdentifier:row.apiIdentifier} : {})})})`)
}
lines.push(`for (const [provider, registry] of Object.entries(staticModelRegistry)) {
  registry.models = sortModelsNewestFirst(registry.models.map(model => ({...presentRegistryModel(provider, model), auditChannel: provider})))
}`)
lines.push(end)
const block = lines.join('\n')
// Client catalog evaluation stays isolated below; Node loads canonical modules
// directly instead of compiling a second embedded copy of every contract.
let runtimeBlock = block
const runtimeImports = []
const importedNames = new Set()
function useModule(file, embedded) {
  if (embedded) runtimeBlock = runtimeBlock.replace(embedded, '')
  const text = fs.readFileSync(path.join(root, file), 'utf8')
  const moduleAst = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const names = []
  for (const node of moduleAst.statements) {
    if (!node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue
    const declarations = ts.isVariableStatement(node) ? node.declarationList.declarations : [node]
    for (const declaration of declarations) {
      const name = declaration.name?.getText(moduleAst)
      if (name && !importedNames.has(name)) { names.push(name); importedNames.add(name) }
    }
  }
  const specifier = '../../../' + file.replace(/\.ts$/, '.js')
  // Core wraps job stages in the existing performance recorder; regeneration must retain it.
  if (file === 'packages/api/src/execution-errors.ts') names[names.indexOf('atJobStage')] = 'atJobStage as rawAtJobStage'
  if (names.length) runtimeImports.push(`import { ${names.join(', ')} } from '${specifier}'`)
  runtimeImports.push(`export * from '${specifier}'`)
}
useModule('packages/types/src/model-presentation.ts', presentationRuntime)
useModule('packages/api/src/model-audit-data.ts', modelAuditData)
useModule('packages/api/src/model-audit.ts', modelAuditSource)
useModule('packages/types/src/model-presentation-data.ts')
useModule('packages/api/src/audited-channel-data.ts', auditData)
useModule('packages/api/src/audited-channel-contracts.ts', fs.readFileSync(path.join(root,'packages/api/src/audited-channel-contracts.ts'),'utf8').replace(/^import .* from .*\n/gm,''))
runtimeBlock = runtimeBlock.replace(refineRuntime, '')
useModule('packages/types/src/refine.ts')
useModule('packages/api/src/refine-controls.ts')
useModule('packages/types/src/provider-regions.ts', regionRuntime)
for (const [file, names] of [['official-image-channels.ts',['callOfficialImageChannel','buildOfficialImageRequest','STEP_IMAGE_SUBMISSION_CUTOFF']],['qianfan-image-channel.ts',['callQianfanImageChannel','buildQianfanImageRequest']],['novita-image-channel.ts',['callNovitaImageChannel','buildNovitaImageRequest']]]) {
  const moduleSource=fs.readFileSync(path.join(root,'packages/api/src',file),'utf8').replace(/^import .* from .*\n/gm,'').replace(/\bexport /g,'')
  runtimeBlock = runtimeBlock.replace(`const {${names.join(',')}} = (()=>{${moduleSource}\nreturn {${names.join(',')}}})()`, '')
}
useModule('packages/api/src/image-channel-routes.ts', routeModule)
useModule('packages/api/src/image-channel-adapters.ts', channelRuntime)
useModule('packages/api/src/text-channel-adapters.ts', textChannelRuntime)
for (const file of ['execution-errors.ts','reference-selection.ts','universal-api.ts','tokendance-catalog.ts']) {
  useModule('packages/api/src/'+file, fs.readFileSync(path.join(root,'packages/api/src',file),'utf8'))
}
useModule('packages/api/src/tokendance-models.ts', tokenDanceModels)
useModule('packages/api/src/tokendance.ts', fs.readFileSync(path.join(root,'packages/api/src/tokendance.ts'),'utf8').replace(/^import .* from .*\n/gm,''))
useModule('packages/types/src/image-size-contract.ts', sizeRuntime)
runtimeImports.push("import { measureGeneration, withGenerationPerformance } from '../src/generation-performance.js'",
  "function atJobStage<T>(stage: keyof typeof JOB_FAILURE_STAGES, operation: () => Promise<T>): Promise<T> { const run=()=>measureGeneration('phase:' + stage, () => rawAtJobStage(stage, operation)); return providerWorkflow.stage?providerWorkflow.stage(stage,run):run() }")
runtimeBlock = runtimeBlock.replace(start, start+'\n'+runtimeImports.join('\n'))
source = source.includes(start)
  ? source.slice(0, source.indexOf(start)) + runtimeBlock + source.slice(source.indexOf(end) + end.length)
  : source.replace('const fallbackReferences:', runtimeBlock + '\n\nconst fallbackReferences:')
source = source.replace(/const modelRegistryVersion = '[^']+'/, `const modelRegistryVersion = '${config.version}'`)
function write(file, content) {
  if (skipMiniprogram && path.relative(root, file).startsWith('apps/miniprogram/')) return
  const previous = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  if (previous === content) return
  if (check) throw new Error(`Generated model catalog drift: ${path.relative(root, file)}`)
  if (path.relative(root, file).startsWith('apps/miniprogram/miniprogram/')) { miniWrites.set(file, content); return }
  fs.writeFileSync(file, content)
}
write(backend, source)
// Evaluate pure catalog declarations only: no cloud import, secrets or calls.
const ast = ts.createSourceFile('catalog.ts', source, ts.ScriptTarget.Latest, true)
const names = new Set(['routeContractVersion', 'canonicalImageResolutions', 'canonicalFixedAspectRatios', 'allFixedAspectRatios', 'canonicalAspectRatioSet', 'commonImageAspectRatios', 'openAiImageAspectRatios', 'arkConservativeAspectRatios', 'staticModelRegistry'])
const functions = new Set(['registryEntry', 'officialSourceUrlForProtocol', 'canonicalRefineResolutions', 'canonicalAspectRatios', 'upsertAuditedModel'])
const selected = ast.statements.filter((statement) =>
  ts.isFunctionDeclaration(statement) && functions.has(statement.name?.text)
  || ts.isVariableStatement(statement) && statement.declarationList.declarations.some((node) => names.has(node.name.getText(ast))))
const js = ts.transpileModule(selected.map((node) => node.getText(ast)).join('\n') + '\n' + block.replace(/^export /gm, '') + '\nglobalThis.catalog = staticModelRegistry', { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText
const context = vm.createContext({})
// Full catalog schema evaluation can exceed 5s while other isolated builds are running.
vm.runInContext(js, context, { timeout: 30000 })
const providers = JSON.parse(JSON.stringify(context.catalog))
// Static/offline cards need the same exact specifications as Core's registry.
// Bundle pure local modules in memory; never load a provider or execute a request.
const detailBundle = buildSync({entryPoints:[path.join(root, 'packages/api/src/provider-catalog.ts')],bundle:true,platform:'node',format:'cjs',write:false,logLevel:'silent'})
const detailModule = { exports: {} }
new Function('module', 'exports', 'require', detailBundle.outputFiles[0].text)(detailModule, detailModule.exports, createRequire(import.meta.url))
for (const [channel, provider] of Object.entries(providers)) for (const model of provider.models) {
  const exact = detailModule.exports.exactModelDetails(channel, model.id)
  if (exact) {
    // Enrich static facts/sources without replacing the existing curated names.
    // Live catalog objects retain their explicit alias/version name overrides.
    const { resolvedModel, ...specifications } = exact.specifications
    model.specificModelSpecifications = specifications
  }
}
const fireworksEvidence = JSON.parse(fs.readFileSync(path.join(root, 'config/channel-audit/model-audit-supplement-20261109.json'), 'utf8')).fireworksServerless
for (const [key, notice] of Object.entries(modelAudit.removed)) {
  const slash = key.indexOf('/'), channel = key.slice(0, slash), id = key.slice(slash + 1)
  if (providers[channel]?.models.some(model => model.id === id)) throw new Error('Removed model remains in catalog: ' + key)
  if (channel !== 'fireworks' || !notice.replacementApiId) continue
  const evidence = fireworksEvidence[id.split('/').at(-1)]
  const replacement = providers.fireworks.models.find(model => model.id === notice.replacementApiId)
  if (!evidence?.serverlessSupported || !evidence.replacementApiIds.includes(notice.replacementApiId)
    || !replacement || replacement.selectable === false || !replacement.roles.length
    || replacement.expirationDate && Date.parse(replacement.expirationDate) <= Date.parse(modelAudit.verifiedAt)) {
    throw new Error('Fireworks replacement lacks notice, serverless support or selectable exact ID: ' + key)
  }
}
for (const [provider, registry] of Object.entries(providers)) {
  const ids = new Set()
  for (const model of registry.models) {
    if (ids.has(model.id)) throw new Error(`Duplicate ${provider}/${model.id}`)
    ids.add(model.id)
  }
}
const generated = `export const EXTENDED_MODEL_CHANNELS = ${JSON.stringify(config.channels || {})}\n// Generated by scripts/sync-model-catalog.mjs. Do not edit by hand.\nexport const STATIC_MODEL_REGISTRY_VERSION = ${JSON.stringify(config.version)}\nexport const STATIC_MODEL_REGISTRY = {\n${Object.entries(providers).map(([p, value]) => `  ${JSON.stringify(p)}: ${JSON.stringify({...value, models: undefined}).slice(0,-1)}, "models": [\n${value.models.map((m) => '    ' + JSON.stringify(m)).join(',\n')}\n  ]}`).join(',\n')}\n}\n`
write(path.join(root, 'apps/web/src/lib/staticModelCatalog.js'), generated)
const webAuditSource = clientAuditSource
write(path.join(root, 'apps/web/src/lib/modelAudit.js'), `// Generated card facts and lifecycle; identities reuse the static catalog.
import { STATIC_MODEL_REGISTRY } from './staticModelCatalog.js'
export const MODEL_AUDIT_DATA = ${JSON.stringify(webModelAudit(modelAudit, providers))}
const keys = Object.entries(STATIC_MODEL_REGISTRY).flatMap(([channel, provider]) => provider.models.map(model => channel + '/' + model.id))
MODEL_AUDIT_DATA.rows = { ...MODEL_AUDIT_DATA.extraRows, ...Object.fromEntries(keys.flatMap((key, i) => MODEL_AUDIT_DATA.rows[i] ? [[key, MODEL_AUDIT_DATA.rows[i]]] : [])) }
delete MODEL_AUDIT_DATA.extraRows
` + ts.transpileModule(webAuditSource, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText)
// Keep the dictionary in one generated JS asset, rather than duplicating the
// full catalog in both TS and compiled JS. Mini keeps execution/selection
// fields and a compact picker projection; the full evidence stays in Web/Core.
const packed = packModelCatalog(miniModelCatalog({ channels: config.channels || {}, registry: providers }))
const reviewedCards = JSON.parse(fs.readFileSync(path.join(root, 'apps/web/src/data/model-card-specifications.json'), 'utf8'))
const specificCards = JSON.parse(fs.readFileSync(path.join(root, 'config/channel-audit/specific-model-page-overrides.json'), 'utf8'))
// Compact only the existing decoder initialization to offset the longer R13 URLs.
// The packed data and runtime projection remain lossless; no denylist ships in Mini.
write(path.join(root, 'apps/miniprogram/miniprogram/utils/model-audit-data.js'), `// Generated.
const data = require('./unpack-model-catalog.js').unpackModelCatalog(${JSON.stringify(packModelCatalog(miniModelAudit(modelAudit, providers, (channel, model) => catalogCardFacts(channel, model, reviewedCards, specificCards))))})
${transformSync(`const registry = require('./static-model-catalog.js').STATIC_MODEL_REGISTRY
${needsImageInput.toString()}
${supportedModalities.toString()}
const models = Object.entries(registry).flatMap(([channel, provider]) => provider.models.map(model => [channel + '/' + model.id, model]))
data.details = Object.fromEntries(models.flatMap(([key], index) => data.rows[index][6] ? [[key, data.rows[index][6]]] : []))
data.rows = Object.fromEntries(models.map(([key, model], index) => {
  const row = data.rows[index]
  row.splice(6)
  row.splice(4, 0, 0)
  if (row[5] === -2) row[5] = data.sources.push('https://tokendance.space/models/' + model.id) - 1
  if (row[5] <= -3) {
    const [prefix, suffix, format] = data.sourceTemplates[-3 - row[5]]
    row[5] = data.sources.push(prefix + (format ? model.id.replace(/[:@]/g, '-') : model.id) + suffix) - 1
  }
  if (row[6]) row[6] = row[6] === 1 ? '下线公告' : '原厂规格'
  for (let i = 0; i < 4; i++) {
    const fact = [...data.facts[row[i]]], field = data.fields[i]
    if (fact[3] === -1) fact[3] = row[5]
    if (i >= 2) { row[i] = data.facts.push(fact) - 1; continue }
    const value = fact[0] === 0 ? model[field] : fact[0]
    const prior = fact[4] === 0 ? model[field] : fact[4]
    const excluded = [...(data.details[key]?.unsupportedModalities?.[field] || []), ...(data.details[key]?.modalityMasks?.[field] || [])]
    const image = i === 0 && needsImageInput(model) && !data.details[key]?.suppressFallback?.includes(field) && !excluded.includes('image')
    const values = supportedModalities(value, prior, image).filter(value => !excluded.includes(value))
    const product = image && !supportedModalities(value, prior).includes('image')
    row[i] = data.facts.push([values.length ? values : null, values.length ? 'known' : fact[1], product ? 'product' : fact[2], product ? null : fact[3]]) - 1
  }
  return [key, row]
}))
data.removed = Object.fromEntries(Object.entries(data.removed).map(([key, [replacementApiId, displayName, replacementDisplayName, developer]]) => [key, {replacementApiId, displayName, replacementDisplayName, developer}]))
module.exports = data
`, { minify: true, target: 'es2019' }).code}`)
write(path.join(root, 'apps/miniprogram/miniprogram/utils/static-model-catalog-data.js'),
  '// Generated by scripts/sync-model-catalog.mjs. Do not edit by hand.\nmodule.exports = ' + JSON.stringify(packed) + '\n')
const miniCatalog = `// Generated by scripts/sync-model-catalog.mjs. Do not edit by hand.
import { unpackModelCatalog } from './unpack-model-catalog'
const catalog = unpackModelCatalog(require('./static-model-catalog-data.js'))
export const EXTENDED_MODEL_CHANNELS: Record<string, any> = catalog.channels
export const STATIC_MODEL_REGISTRY_VERSION = ${JSON.stringify(config.version)}
export const STATIC_MODEL_REGISTRY: Record<string, any> = catalog.registry
`
write(path.join(root, 'apps/miniprogram/miniprogram/utils/static-model-catalog.ts'), miniCatalog)
for (const [name, source] of [['static-model-catalog', miniCatalog], ['unpack-model-catalog', fs.readFileSync(path.join(root, 'apps/miniprogram/miniprogram/utils/unpack-model-catalog.ts'), 'utf8')]]) {
  write(path.join(root, `apps/miniprogram/miniprogram/utils/${name}.js`), name === 'unpack-model-catalog' ? transformSync(ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2019,module:ts.ModuleKind.CommonJS,alwaysStrict:true}}).outputText, { minifyWhitespace:true,minifySyntax:true,minifyIdentifiers:true,format:'cjs',charset:'utf8',target:'es2019' }).code : ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2019,module:ts.ModuleKind.CommonJS,alwaysStrict:true}}).outputText)
}
// Preflight generated sources AND their compiled JS before replacing Mini files.
// Keep the original budget; an oversized projection never reaches the worktree.
if (miniWrites.size) {
  const projected = new Map(miniWrites)
  for (const [file, content] of miniWrites) if (file.endsWith('.ts')) projected.set(file.slice(0, -3) + '.js', ts.transpileModule(content, {compilerOptions:{target:ts.ScriptTarget.ES2019,module:ts.ModuleKind.CommonJS,alwaysStrict:true}}).outputText)
  const files = dir => fs.readdirSync(dir, {withFileTypes:true}).flatMap(entry => entry.isDirectory() ? files(path.join(dir, entry.name)) : [path.join(dir, entry.name)])
  const all = new Set([...files(path.join(root, 'apps/miniprogram/miniprogram')), ...projected.keys()])
  const bytes = [...all].reduce((n, file) => n + (projected.has(file) ? Buffer.byteLength(projected.get(file)) : fs.statSync(file).size), 0)
  if (bytes >= 1572864) throw new Error(`Mini source projection ${bytes} exceeds unchanged 1572864-byte budget; no Mini files written`)
  for (const [file, content] of miniWrites) fs.writeFileSync(file, content)
  console.log(`Mini source projection: ${bytes} bytes`)
}
console.log(`Catalog ${config.version}: ${Object.values(providers).reduce((n, p) => n + p.models.length, 0)} static models; ${check ? 'no drift' : 'generated'}${skipMiniprogram ? ' (Web/Core only; Mini Program skipped)' : ''}`)
