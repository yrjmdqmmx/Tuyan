import {JOURNAL_REFERENCES} from './references.js'
import {FIGURE_TYPES,getFigureType,figureTypePath,referenceIsUsable,rankFigureReferences} from './index.js'
export const CURATED_REFERENCES = JOURNAL_REFERENCES.filter(referenceIsUsable).map(row=>({
 ...row,attribution:row.license.attribution,taskName:getFigureType(row.figureTypeId)?.kind==='data'?'plot':'diagram',
 visualCategory:row.figureTypeId,visualCategoryLabel:figureTypePath(row.figureTypeId),
 researchDomain:row.researchDomain,
 keywords:[getFigureType(row.figureTypeId)?.label,...row.tags],
}))
// Match user intent against the primary figure and each verified panel.
const intentAliases = {
 method_framework: '信息图 图形摘要 图文摘要 方法框架 工作流',
 mechanism: '图形摘要 图文摘要 机制图',
 concept_map: '信息图 图形摘要',
 timeline: '信息图',
 experimental_design: '实验流程 实验方案',
 workflow: '工作流 实验流程 流程图',
 swimlane: '工作流 流程图',
 system_architecture: '方法框架',
 comparison: '统计对比 统计比较',
 bar: '统计对比 统计图表',
 boxplot: '统计对比 统计图表',
 forest: '统计对比 统计图表',
}
const index = CURATED_REFERENCES.map(row => {
 const types = [...new Set([row.figureTypeId, ...row.panelTypes.map(p => p.typeId)])]
 const search = [
  row.title, row.titleZh, row.shortIntroZh, row.summary, row.paper.doi, row.paper.journal,
  row.researchDomain, ...row.tags, ...types.flatMap(id => {
   const type = getFigureType(id)
   return type ? [type.label, type.en, ...type.aliases, intentAliases[id]] : []
  }),
 ].join(' ').toLowerCase()
 return { row, types, search }
})

export function browseFigureReferences({page=1,pageSize=12,query='',figureTypeId='',visualCategory='',figureGroup='',researchDomain='',taskName}={}) {
 const target = figureTypeId || getFigureType(visualCategory)?.id || visualCategory
 const terms = String(query).toLowerCase().trim().split(/\s+/).filter(Boolean)
 const counts = new Map(), domains = new Map(), filtered = []
 for (const {row, types, search} of index) {
  if ((taskName && row.taskName !== taskName) || !terms.every(term => search.includes(term))) continue
  // Each facet ignores only its own filter. Count a multi-panel paper once per type.
  const groupTypes = figureGroup ? types.filter(id => getFigureType(id)?.group === figureGroup) : types
  const domainMatches = !researchDomain || row.researchDomain === researchDomain
  if (domainMatches) {
   for (const id of groupTypes) counts.set(id, (counts.get(id) || 0) + 1)
  }
  if (!groupTypes.length || (target && !groupTypes.includes(target))) continue
  domains.set(row.researchDomain, (domains.get(row.researchDomain) || 0) + 1)
  if (domainMatches) filtered.push(row)
 }
 const totalItems=filtered.length,totalPages=Math.max(1,Math.ceil(totalItems/pageSize)),currentPage=Math.max(1,Math.min(page,totalPages))
 return {references:filtered.slice((currentPage-1)*pageSize,currentPage*pageSize),page:currentPage,pageSize,totalItems,totalPages,
  facets:{
   visualCategories:FIGURE_TYPES.map(type=>({value:type.id,label:type.label,count:counts.get(type.id)||0})),
   researchDomains:Array.from(domains,([value,count])=>({value,count})),
  },
  corpusVersion:'journal-2026-10-10.v2',licensePolicy:'Only individually verified storage/display/model-input/adaptation permissions.',
  coverage:{verifiedCases:CURATED_REFERENCES.length,pendingOrExcluded:JOURNAL_REFERENCES.length-CURATED_REFERENCES.length},
 }
}
export function selectFigureReferences(ids) {
 const byId=new Map(CURATED_REFERENCES.map(row=>[row.id,row]))
 if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>!byId.has(id))){const e=new Error('部分参考图尚未完成逐图许可核验或已下架，不能提交模型；历史任务记录仍保留。');e.businessCode='REFERENCE_LICENSE_UNVERIFIED';throw e}
 return ids.map(id=>byId.get(id))
}
export function retrieveFigureCandidates(body){return rankFigureReferences(CURATED_REFERENCES,body)}
