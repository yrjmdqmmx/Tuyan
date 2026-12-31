import englishInputs from '../i18n/figure-inputs.en.json'
import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import './figureTypePicker.css'
import ControlField from './ControlField.jsx';
import {useId, useMemo, useState, useEffect, useRef, useLayoutEffect} from 'react'
import {createPortal} from 'react-dom'
import {Check, ChevronDown, Search, X, Expand} from 'lucide-react'
import AccessibleDialog from './AccessibleDialog'
import FigurePreviewImage from './FigurePreviewImage'
import {FIGURE_TYPE_PREVIEWS as snapshots} from '../data/figure-type-previews.js'
import {FIGURE_GROUPS, FIGURE_TYPES, getFigureType, figureTypePath, searchFigureTypes} from '../../../../packages/figure-taxonomy/src/index.js'
import {REFERENCE_COVERAGE} from '../../../../packages/figure-taxonomy/src/reference-coverage.js'

// Older preview snapshots predate the canonical journal casing in the library.
export const FIGURE_TYPE_PREVIEWS = Object.fromEntries(Object.entries(snapshots).map(([id, preview]) => {
 const normalized = preview.paper?.journal === 'PLOS One' ? {
  ...preview, paper:{...preview.paper,journal:'PLOS ONE'},
  alt:preview.alt.replace('PLOS One','PLOS ONE'),
  license:{...preview.license,attribution:preview.license.attribution.replace('PLOS One','PLOS ONE')},
 } : preview
 return [id,normalized]
}))

const nameOf = item => globalSite ? item?.en : item?.label
const inputsOf = (words, separator = '、') => globalSite
 ? words.map(word => englishInputs[word] || word).join(', ')
 : words.join(separator)

const PAGE_SIZE=12
const GROUP_COUNTS=Object.fromEntries(FIGURE_GROUPS.map(g=>[g.id,FIGURE_TYPES.filter(t=>t.group===g.id).length]))

// Loaded on demand by FigureTypePicker: the preview metadata (~300 kB) stays
// out of the drawing-settings chunk until someone opens the picker. Mounting
// per open also resets search, group and page to the current selection. Both
// layers are portaled to <body> (like the journal bookshelf) so the settings
// dialog's generic button rules cannot restyle the cards.
export default function FigureTypeDialog({value, onChange, onClose, returnFocusRef, coverage=REFERENCE_COVERAGE}) {
 const selected=getFigureType(value)
 const [query,setQuery]=useState('')
 const [group,setGroup]=useState(selected?.group||'schematic')
 const [page,setPage]=useState(1)
 const [previewTypeId,setPreviewTypeId]=useState(null)
 const [showOriginal,setShowOriginal]=useState(false)
 const title=useId()
 const previewTitle=useId(), previewDescription=useId()
 const navRef=useRef(null)
 const resultsRef=useRef(null)
 useLayoutEffect(()=>{if(resultsRef.current)resultsRef.current.scrollTop=0},[group,query,page])
 useEffect(()=>{if(!query)navRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({block:'nearest',inline:'nearest'})},[group,query])
 const previewType=getFigureType(previewTypeId)
 const preview=FIGURE_TYPE_PREVIEWS[previewTypeId]
 const matches=useMemo(()=>searchFigureTypes(query,query?'':group),[query,group])
 const pageCount=Math.max(1,Math.ceil(matches.length/PAGE_SIZE))
 return createPortal(<>
  <AccessibleDialog open onClose={onClose} labelledBy={title} returnFocusRef={returnFocusRef} className="figure-type-dialog" backdropClassName="figure-picker-backdrop tw-nested-backdrop">
   <header className="figure-picker-head"><div><h2 id={title}>{ui('选择科研图型')}</h2></div><button type="button" className="figure-dialog-close" aria-label={ui("关闭图类选择")} onClick={onClose}><X size={20}/></button></header>
   <ControlField className="figure-picker-search" label={<Search size={18}/>}><input data-autofocus aria-label={ui("搜索图类")} type="search" value={query} onChange={e=>{setQuery(e.target.value);setPage(1)}} placeholder={ui("搜索中文、英文或别名，例如：箱线 / box / PCA")}/></ControlField>
   <div className="figure-picker-body">
    <nav ref={navRef} className="figure-group-nav" aria-label={ui("图类大类")}>{FIGURE_GROUPS.map(g=><button key={g.id} type="button" aria-pressed={!query&&group===g.id} onClick={()=>{setGroup(g.id);setQuery('');setPage(1)}}><span>{nameOf(g)}</span><small>{GROUP_COUNTS[g.id]}</small></button>)}</nav>
    <div ref={resultsRef} className="figure-picker-results"><div className="figure-picker-count" aria-live="polite">{query?`“${query}${ui('” 的搜索结果')}`:nameOf(FIGURE_GROUPS.find(g=>g.id===group))} · {matches.length} {ui('种')}</div>
     <div className="figure-type-grid">{matches.slice((page-1)*PAGE_SIZE,page*PAGE_SIZE).map(type=>{const typePreview=FIGURE_TYPE_PREVIEWS[type.id], journal=typePreview?.source==='journal';return <article key={type.id} className={`figure-type-card ${value===type.id?'selected':''}`}>
      <button type="button" className="figure-type-preview" aria-label={ui("选择图型")+" · "+nameOf(type)} onClick={()=>{onChange(type.id);onClose()}}>
       <span className="figure-preview-frame"><FigurePreviewImage preview={typePreview} lazy/></span>
       <span className="figure-preview-label"><span>{journal?ui('论文插图'):ui('结构示例')}</span></span>
      </button>
      <button type="button" className="figure-type-zoom" aria-label={globalSite ? `Preview ${type.en}` : `查看${type.label}预览`} aria-haspopup="dialog" onClick={()=>{setPreviewTypeId(type.id);setShowOriginal(false)}}><Expand size={16}/></button>
      {journal?<p className="figure-preview-source"><span title={typePreview.paper.title}>{typePreview.paper.authors[0]} {ui('等 ·')} {typePreview.paper.journal} · {typePreview.paper.year}</span><a href={typePreview.license.url} target="_blank" rel="noreferrer">{typePreview.license.id}</a></p>:null}
      <button type="button" className="figure-type-choice" aria-pressed={value===type.id} onClick={()=>{onChange(type.id);onClose()}}>
       <div><strong>{nameOf(type)}</strong>{value===type.id?<Check size={17}/>:null}</div>{!globalSite&&<small lang="en">{type.en}</small>}
       {query?<span className="figure-card-path">{ui(figureTypePath(type.id))}</span>:null}<p>{globalSite?ui(type.definition):typePreview?.focus||type.definition}</p><span className="figure-input-hint">{ui('需要：')}{inputsOf(type.requiredInputs.slice(0,3))}</span>
      </button>
      <details><summary>{ui('输入与规范')} <ChevronDown size={13}/></summary><div className="figure-type-detail">
       <p><b>{ui('必要输入')}</b> {inputsOf(type.requiredInputs,'；')}</p>{!globalSite&&<><p><b>{ui('不适用')}</b> {type.unsuitable}</p>
       <ul>{type.encodingRules.map(rule=><li key={rule}>{rule}</li>)}</ul></>}
       <p><b>{ui('容易混淆')}</b> {type.confusable.map(id=>nameOf(getFigureType(id))).filter(Boolean).join(globalSite?', ':'、')}</p>
       {!globalSite&&<p><b>{ui('变体')}</b> {type.variants.map(v=>v.label).join('、')}</p>}
       <p><b>{ui('合格论文案例')}</b> {coverage[type.id]||0} {ui('个')}{!coverage[type.id]?ui(' · 暂无合格案例'):''}</p>
       {type.referenceExamples.slice(0,2).map(ref=><p key={ref.id}><a href={ref.url} target="_blank" rel="noreferrer">{ref.paperTitle} · {ref.figure}{ref.panels.length?` (${ref.panels.join(', ')})`:''}</a></p>)}

      </div></details>
     </article>})}</div>
     {!matches.length?<p className="figure-no-match">{ui('没有匹配的图型，试试常用英文名或缩写。')}</p>:null}
     {pageCount>1?<nav className="figure-picker-pagination" aria-label={ui("图类分页")}><button type="button" disabled={page===1} onClick={()=>setPage(p=>p-1)}>{ui('上一页')}</button><span>{page} / {pageCount}</span><button type="button" disabled={page===pageCount} onClick={()=>setPage(p=>p+1)}>{ui('下一页')}</button></nav>:null}
    </div>
   </div>
   <footer className="figure-picker-footer"><span>{ui('当前选择')}</span><strong>{ui(figureTypePath(value))}</strong></footer>
  </AccessibleDialog>
  <AccessibleDialog open={Boolean(preview)} onClose={()=>setPreviewTypeId(null)} labelledBy={previewTitle} describedBy={previewDescription} className="figure-preview-dialog" backdropClassName="figure-preview-backdrop tw-nested-preview">
   {preview&&previewType?<>
    <header className="figure-preview-head"><div><p>{ui(figureTypePath(previewType.id))}</p><h2 id={previewTitle}>{nameOf(previewType)}{!globalSite&&<small lang="en">{previewType.en}</small>}</h2></div><button type="button" className="figure-dialog-close" aria-label={ui("关闭图型预览")} onClick={()=>setPreviewTypeId(null)}><X size={20}/></button></header>
    <div className="figure-preview-body">
     <figure className={showOriginal?'figure-preview-original':''}><FigurePreviewImage key={`${preview.typeId}-${showOriginal}`} preview={preview} original={showOriginal}/><figcaption>{preview.source==='journal'?`${preview.paper.journal} · ${preview.paper.year} · ${preview.figure}${!showOriginal&&preview.panel?` · ${preview.panel} ${ui('面板')}`:''} · ${showOriginal?ui('完整原图'):preview.crop?.some((n,i)=>n!==[0,0,100,100][i])?ui('局部预览'):ui('论文原图')}`:previewType.kind==='data'?ui('图研原创教学预览 · 模拟数据'):ui('图研原创结构示例 · 非真实研究数据')}</figcaption></figure>
     {preview.source==='journal'?<div className="figure-preview-view-toggle"><button type="button" aria-pressed={showOriginal} onClick={()=>setShowOriginal(v=>!v)}>{showOriginal?ui('返回图型局部预览'):ui('查看完整论文原图')}</button></div>:<p className="figure-preview-fallback">{globalSite?'Illustrative example. No published preview is available.':preview.fallbackReason}</p>}
     <p id={previewDescription} className="figure-preview-focus">{globalSite?ui(previewType.definition):preview.focus}</p>
     <dl>{!globalSite&&<><dt>{ui('适合表达')}</dt><dd>{previewType.definition}</dd></>}<dt>{ui('需要准备')}</dt><dd>{inputsOf(previewType.requiredInputs)}</dd></dl>
     {preview.source==='journal'?<section className="figure-preview-provenance" aria-label={ui("论文来源与许可")}><h3>{ui('论文来源与许可')}</h3><a href={preview.paper.sourceUrl} target="_blank" rel="noreferrer">{preview.paper.title}</a><p>{preview.paper.authors.join('、')} · {preview.paper.journal}（{preview.paper.year}）· {preview.figure}</p><p>DOI：{preview.paper.doi} · <a href={preview.license.url} target="_blank" rel="noreferrer">{preview.license.id}</a> {ui('· 逐图许可已核验')}</p><p>{preview.modifications.join(' ')}</p><details><summary>{ui('原始图注与使用说明')}</summary><p lang="en">{preview.originalCaption}</p><p>{ui('原论文的数据、显著性和结论属于原研究，不迁移为本次任务的结果。')}</p></details></section>:null}
     <section className="figure-preview-papers" aria-label={ui("同类论文案例")}><h3>{ui('同类论文案例')}</h3>{preview.references.length?<ul>{preview.references.map(ref=><li key={ref.id}><a href={ref.url} target="_blank" rel="noreferrer">{ref.title} · {ref.figure}{ref.panels.length?`${ui('（子图')} ${ref.panels.join('、')}）`:''}</a></li>)}</ul>:<p>{preview.source==='journal'?ui('暂无其他同类论文案例。'):ui('暂无适合作为预览的同类论文案例。')}</p>}</section>
    </div>
    <footer><button type="button" onClick={()=>setPreviewTypeId(null)}>{ui('返回图型列表')}</button></footer>
   </>:null}
  </AccessibleDialog>
 </>,document.body)
}
