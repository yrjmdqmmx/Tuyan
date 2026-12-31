import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import {appPath} from '../appPaths.js'
import {FIGURE_GROUPS, getFigureType, figureTypePath} from '../../../../packages/figure-taxonomy/src/index.js'
import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import { BookOpen, Heart, Check, ChevronLeft, ChevronRight, Loader2, RefreshCcw, Search, Trash2, X } from 'lucide-react'
import { localizeReferences } from '../referenceLocalization'
import { paginationItems, referenceThumbnailPath, toggleReferenceSelection } from '../lib/referenceGallery'
import AccessibleDialog from './AccessibleDialog'
import ImagePreviewDialog from './ImagePreviewDialog'
import './referenceTaxonomy.css'
import './referenceLibrary.css'

// Full-resolution original, used by the large preview only.
const imageUrlFor = (item) => (item.localPreviewUrl ? appPath(item.localPreviewUrl) : '') || item.image_url || item.imageUrl || ''
const thumbnailUrlFor = (item) => {
  const path = referenceThumbnailPath(item.localPreviewUrl)
  return path ? appPath(path) : ''
}
const withId = (set, id) => new Set([...set, id])
const withoutId = (set, id) => {
  const next = new Set(set)
  next.delete(id)
  return next
}

const cleanTitle = text => text?.replace(/^(?:历史参考\s*[|｜]\s*)+/, '')
const localize = references => localizeReferences(references).map((record) => {
    const item = {...record, titleZh:cleanTitle(record.titleZh), title:cleanTitle(record.title)}
    if (/这是一则跨模态检索案例/.test(item.shortIntroZh || item.introZh)) {
      item.shortIntroZh = item.introZh = item.originalCaption || ''
    }
    const description = item.shortIntroZh || item.introZh
    const type = getFigureType(item.figureTypeId || item.visualCategory)
    if (globalSite) {
      // Prefer the original paper metadata over generated Chinese summaries.
      const title = item.title || item.paper?.title || [type?.en, item.figureNumber].filter(Boolean).join(' · ') || 'Figure'
      const summary = item.originalCaption || item.summary || ui(type?.definition) || ''
      return { ...item, titleZh: title, introZh: summary, shortIntroZh: summary, detailZh: item.originalCaption || summary }
    }
    // Some curated records reuse the design note as their title. Give the UI a
    // short figure label while keeping the original paper title in provenance.
    if (type && item.titleZh === description) {
      return { ...item, titleZh: [type.label, item.figureNumber].filter(Boolean).join(' · ') }
    }
    return item
  })

export default function ReferenceLibraryPanel({ references, selectedIds, pageInfo, isLoading, error, onRetryPage, storageWarning, onToggle, onClear, onRequest, backdropClassName,
  tab = 'papers', readOnly, onTab, templates, infographics, journalStyles, favorites = [], onFavorite, onClose, returnFocusRef, restored, lookupError, onRetry }) {
  const [showGallery, setShowGallery] = useState(Boolean(templates))
  const close = onClose || (() => setShowGallery(false))
  const papers = tab === 'papers'
  const [previewIndex, setPreviewIndex] = useState(-1)
  const [query, setQuery] = useState('')
  const [visualCategory, setVisualCategory] = useState('')
  const [figureGroup, setFigureGroup] = useState('')
  const [researchDomain, setResearchDomain] = useState('')
  const [selectedItems, setSelectedItems] = useState([])
  const [failedImages, setFailedImages] = useState(() => new Set())
  const [failedThumbnails, setFailedThumbnails] = useState(() => new Set())
  const requestRef = useRef(onRequest)
  const searchKey = JSON.stringify([query, visualCategory, figureGroup, researchDomain])
  const lastSearch = useRef(searchKey)
  const searching = papers && searchKey !== lastSearch.current
  if (!papers || searching) error = ''
  isLoading ||= searching
  const gridRef = useRef(null)
  requestRef.current = onRequest
  const galleryTitleId = useId()
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const localizedReferences = useMemo(() => (papers && (error || isLoading)) ? [] : localize(references), [papers, error, isLoading, references])
  const resultKey = references.map((item) => item.id).join('|')

  useLayoutEffect(() => {
    if (showGallery && gridRef.current) gridRef.current.scrollTop = 0
  }, [showGallery, pageInfo?.page, resultKey])

  useEffect(() => {
    setSelectedItems((current) => {
      const cache = new Map(current.map((item) => [item.id, item]))
      if (restored) localize(selectedIds.map(id => restored.get(id)).filter(Boolean)).forEach(item => cache.set(item.id, item))
      localizedReferences.forEach((item) => cache.set(item.id, item))
      return selectedIds.map((id) => cache.get(id) || { id, titleZh: restored?.has(id) ? ui("参考图已下架") : ui("正在读取参考图…") })
    })
  }, [localizedReferences, selectedIds, restored])

  useEffect(() => {
    if (!showGallery || !papers || lastSearch.current === searchKey) return undefined
    const timer = window.setTimeout(() => {
      lastSearch.current = searchKey
      requestRef.current?.({ page: 1, query, visualCategory, figureGroup, researchDomain })
    }, 320)
    return () => window.clearTimeout(timer)
  }, [query, visualCategory, figureGroup, researchDomain, showGallery, papers, searchKey])

  const requestPage = (page) => requestRef.current?.({ page, query, visualCategory, figureGroup, researchDomain })
  const toggleItem = (item) => {
    try {
      toggleReferenceSelection(selectedItems, item)
      onToggle(item.id)
    } catch {
      // Buttons are disabled at the limit; this protects keyboard races.
    }
  }
  const currentPreview = previewIndex >= 0 ? localizedReferences[previewIndex] : null

  return (
    <div className={templates ? "reference-hub" : "reference-library-panel"}>
      {!templates && <><div className="reference-library-head">
        <div><strong><BookOpen size={15} /> {ui('手动参考案例')}</strong><span>{ui('最多选择 10 张')}</span></div>
        <span className="reference-library-count">{ui('已选')} {selected.size}/10</span>
      </div>
      <button type="button" className="reference-gallery-launcher" onClick={() => setShowGallery(true)}>
        <span><BookOpen size={17} /> {ui('打开参考图库')}</span><small>{pageInfo?.totalItems ? `${pageInfo.totalItems} ${ui('个案例')}` : ui('浏览案例')}</small>
      </button>
      {error ? <p className="reference-upload-error">{error}</p> : null}

      </>}
      <AccessibleDialog backdropClassName={backdropClassName} open={showGallery} onClose={close} returnFocusRef={returnFocusRef} labelledBy={galleryTitleId} className="reference-gallery-dialog">
        <header className="reference-gallery-dialog-head">
          <h2 id={galleryTitleId} title={ui("图研 Tuyan · 论文插图参考")}>{ui('参考图库')}</h2>
          {templates && <div role="tablist" aria-label={ui("图库分类")} className="reference-tabs" style={{flexWrap:'wrap'}}>
            {Object.entries({
              templates: ui('结构模板'),
              ...(infographics ? { infographics: ui('信息图模板') } : {}),
              ...(journalStyles ? { journalStyles: ui('顶刊风格') } : {}),
              papers: ui('论文参考'), favorites: ui('我的收藏'),
            }).map(([key,label],index,entries) =>
              <button type="button" key={key} role="tab" aria-selected={tab===key} tabIndex={tab===key?0:-1}
                onClick={() => onTab(key)} onKeyDown={event => {
                  if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return
                  event.preventDefault()
                  const next = event.key==='Home'?0:event.key==='End'?entries.length-1:(index+(event.key==='ArrowRight'?1:-1)+entries.length)%entries.length
                  event.currentTarget.parentElement.children[next].focus()
                  onTab(entries[next][0])
                }}>{label}</button>)}
          </div>}
          <button type="button" className="reference-gallery-close" aria-label={ui("关闭参考图库")} onClick={close}><X size={20} /></button>
        </header>
        {tab === 'templates' ? templates : tab === 'infographics' ? infographics : tab === 'journalStyles' ? journalStyles : <>
        {papers && <>
        <div className="reference-gallery-toolbar">
          <ControlField className="reference-gallery-search" label={<><Search size={17} /><span className="sr-only">{ui('搜索参考案例')}</span></>}><input data-autofocus type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={ui("搜索中英文标题、说明或关键词")} /></ControlField>
          <ControlField className="reference-facet" label={<span>{ui('图型分组')}</span>}><MenuSelect value={figureGroup} onChange={e=>{setFigureGroup(e.target.value);setVisualCategory('');setResearchDomain('')}}><option value="">{ui('全部大类')}</option>{FIGURE_GROUPS.filter(g=>figureGroup||!pageInfo||pageInfo.facets?.visualCategories?.some(f=>f.count && getFigureType(f.value)?.group===g.id)).map(g=><option value={g.id} key={g.id}>{globalSite ? g.en : g.label}</option>)}</MenuSelect></ControlField><ControlField className="reference-facet" label={<span>{ui('具体图型')}</span>}><MenuSelect value={visualCategory} onChange={(event) => setVisualCategory(event.target.value)}><option value="">{ui('全部')}</option>{(pageInfo?.facets?.visualCategories || []).filter(facet=>facet.value===visualCategory||(facet.count>0&&(!figureGroup||getFigureType(facet.value)?.group===figureGroup))).map((facet) => <option key={facet.value} value={facet.value}>{getFigureType(facet.value)?.[globalSite ? 'en' : 'label'] || facet.value}（{facet.count}）</option>)}</MenuSelect></ControlField>
          <ControlField className="reference-facet" label={<span>{ui('研究领域')}</span>}><MenuSelect value={researchDomain} onChange={(event) => setResearchDomain(event.target.value)}><option value="">{ui('全部')}</option>{(pageInfo?.facets?.researchDomains || []).map((facet) => <option key={facet.value} value={facet.value}>{ui(facet.value)}（{facet.count}）</option>)}</MenuSelect></ControlField>
          <button type="button" className="reference-refresh" aria-label={ui("刷新图库")} onClick={() => requestPage(pageInfo?.page || 1)} disabled={isLoading}>{isLoading ? <Loader2 className="spin" size={16} /> : <RefreshCcw size={16} />}</button>
        </div>
        <div className="reference-gallery-results" aria-live="polite">{!error && !isLoading && pageInfo && <span>{ui('总计')} <strong>{pageInfo?.totalItems || 0}</strong> {ui('个案例 · 第')} {pageInfo?.page || 1}/{pageInfo?.totalPages || 1} {ui('页 · 每页 12 个')}</span>}{query || visualCategory || figureGroup || researchDomain ? <button type="button" onClick={() => { setQuery(''); setVisualCategory(''); setFigureGroup(''); setResearchDomain('') }}>{ui('清除筛选')}</button> : null}</div>
        </>}
        {storageWarning && <p role="status">{storageWarning}</p>}
        {error && <p role="alert" className="reference-upload-error">{error} <button type="button" onClick={onRetryPage}>{ui('重试读取')}</button></p>}
        {lookupError && <p role="alert">{lookupError} <button type="button" onClick={onRetry}>{ui('重试读取')}</button></p>}
        <div ref={gridRef} className="reference-library-grid" aria-busy={isLoading}>
          {isLoading && !localizedReferences.length ? Array.from({ length: 6 }, (_, index) => <div key={index} className="reference-card-skeleton" aria-hidden="true" />) : null}
          {localizedReferences.map((item, index) => {
            const imageUrl = imageUrlFor(item)
            // Cards load the small WebP first; if it is missing or broken the
            // same <img> falls back to the original before showing retry.
            const thumbnailUrl = imageUrl && !failedThumbnails.has(item.id) ? thumbnailUrlFor(item) : ''
            const isSelected = selected.has(item.id)
            const imageFailed = failedImages.has(item.id)
            const handleImageError = () => thumbnailUrl
              ? setFailedThumbnails((current) => withId(current, item.id))
              : setFailedImages((current) => withId(current, item.id))
            const retryImage = () => {
              setFailedThumbnails((current) => withoutId(current, item.id))
              setFailedImages((current) => withoutId(current, item.id))
              requestPage(pageInfo?.page || 1)
            }
            return (
              <article key={item.id} className={isSelected ? 'reference-library-card active' : 'reference-library-card'}>
                {imageUrl && !imageFailed ? <button type="button" className="reference-card-image-button" aria-label={`${ui('预览')} ${item.titleZh} ${ui('大图')}`} onClick={() => setPreviewIndex(index)}><img src={thumbnailUrl || imageUrl} alt={item.titleZh} loading="lazy" decoding="async" onError={handleImageError} /><span className="sr-only">{ui('预览大图')}</span></button> : <button type="button" className="reference-card-placeholder" onClick={retryImage}><RefreshCcw size={17} /> {ui('图片加载失败，重试')}</button>}
                <div className="reference-card-copy"><strong>{item.titleZh}</strong>{(item.originalCaption || item.shortIntroZh || item.introZh) !== item.titleZh ? <p className="tw-reference-caption">{item.originalCaption || item.shortIntroZh || item.introZh}</p> : null}{item.paper?.journal ? <small className="reference-card-source">{[item.paper.journal, item.paper.year].filter(Boolean).join(' · ')}</small> : null}<div className="reference-card-tags"><span>{ui(figureTypePath(item.figureTypeId || item.visualCategory)) || ui('未分类')}</span><span>{ui(item.researchDomain) || ui('通用研究')}</span></div>{item.license?.status === 'verified' ? <p className="reference-license-tag">{item.license.id} {ui('· 逐图许可已核验')}</p> : null}</div>
                <button type="button" className="reference-card-select" aria-pressed={isSelected} disabled={readOnly || (!isSelected && selected.size >= 10)} onClick={() => toggleItem(item)}>{isSelected ? <><Check size={16} /> {ui('已选用，点击取消')}</> : globalSite ? 'Use' : <>选用</>}</button>
                {onFavorite && <button type="button" className="reference-favorite" aria-label={(favorites.includes(item.id) ? ui('取消收藏 ') : ui('收藏 ')) + item.titleZh} aria-pressed={favorites.includes(item.id)} onClick={() => onFavorite(item.id)}><Heart size={17} fill={favorites.includes(item.id)?'currentColor':'none'} /></button>}
              </article>
            )
          })}
        </div>
        {!error && !lookupError && !isLoading && !localizedReferences.length ? <p className="reference-empty">{papers ? ui('暂无匹配的参考图') : ui('还没有收藏的参考图')}</p> : null}
        {papers && !error && pageInfo && <nav className="reference-pagination" aria-label={ui("参考图库分页")}>
          <button type="button" aria-label={ui("上一页")} onClick={() => requestPage((pageInfo?.page || 1) - 1)} disabled={(pageInfo?.page || 1) <= 1}><ChevronLeft size={17} /></button>
          {paginationItems(pageInfo?.page, pageInfo?.totalPages).map((page, index, pages) => <span key={page} className="pagination-fragment">{index > 0 && page - pages[index - 1] > 1 ? <i>…</i> : null}<button type="button" aria-current={page === pageInfo?.page ? 'page' : undefined} onClick={() => requestPage(page)}>{page}</button></span>)}
          <button type="button" aria-label={ui("下一页")} onClick={() => requestPage((pageInfo?.page || 1) + 1)} disabled={(pageInfo?.page || 1) >= (pageInfo?.totalPages || 1)}><ChevronRight size={17} /></button>
        </nav>}
        {!readOnly && <div className="reference-selection-tray"><div><strong>{ui('已选')} {selectedItems.length}/10</strong></div><div className="reference-selection-list">{selectedItems.map((item) => <button type="button" key={item.id} title={`${ui('移除')} ${item.titleZh}`} onClick={() => onToggle(item.id)}>{imageUrlFor(item) && <img src={thumbnailUrlFor(item) || imageUrlFor(item)} width="28" height="22" alt="" />}{item.titleZh}<X size={13} /></button>)}</div><div className="reference-selection-actions"><button type="button" onClick={onClear} disabled={!selectedItems.length}><Trash2 size={15} /> {ui('清空')}</button><button type="button" className="primary-button" onClick={close}><Check size={16} /> {ui('确认选择')}</button></div></div>}
        </>}
      </AccessibleDialog>

      <ImagePreviewDialog backdropClassName={backdropClassName?"tw-nested-preview":undefined} item={currentPreview} imageUrl={currentPreview ? imageUrlFor(currentPreview) : ''} isSelected={Boolean(currentPreview && selected.has(currentPreview.id))} selectionDisabled={readOnly || Boolean(currentPreview && !selected.has(currentPreview.id) && selected.size >= 10)} hasPrevious={previewIndex > 0} hasNext={previewIndex >= 0 && previewIndex < localizedReferences.length - 1} onPrevious={() => setPreviewIndex((index) => Math.max(0, index - 1))} onNext={() => setPreviewIndex((index) => Math.min(localizedReferences.length - 1, index + 1))} onToggle={() => currentPreview && toggleItem(currentPreview)} onClose={() => setPreviewIndex(-1)} />
    </div>
  )
}
