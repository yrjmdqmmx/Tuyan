import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import {appPath} from '../appPaths.js'
import {FIGURE_GROUPS, getFigureType, figureTypePath} from '../../../../packages/figure-taxonomy/src/index.js'
import { useEffect, useLayoutEffect, useId, useMemo, useRef, useState } from 'react'
import { BookOpen, Check, ChevronLeft, ChevronRight, Loader2, RefreshCcw, Search, Trash2, X } from 'lucide-react'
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

export default function ReferenceLibraryPanel({ references, selectedIds, pageInfo, isLoading, error, onToggle, onClear, onRequest, backdropClassName }) {
  const [showGallery, setShowGallery] = useState(false)
  const [previewIndex, setPreviewIndex] = useState(-1)
  const [query, setQuery] = useState('')
  const [visualCategory, setVisualCategory] = useState('')
  const [figureGroup, setFigureGroup] = useState('')
  const [researchDomain, setResearchDomain] = useState('')
  const [selectedItems, setSelectedItems] = useState([])
  const [failedImages, setFailedImages] = useState(() => new Set())
  const [failedThumbnails, setFailedThumbnails] = useState(() => new Set())
  const requestRef = useRef(onRequest)
  const galleryWasOpenRef = useRef(false)
  const gridRef = useRef(null)
  requestRef.current = onRequest
  const galleryTitleId = useId()
  const galleryDescriptionId = useId()
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const localizedReferences = useMemo(() => localizeReferences(references).map((item) => {
    const description = item.shortIntroZh || item.introZh
    const type = getFigureType(item.figureTypeId || item.visualCategory)
    // Some curated records reuse the design note as their title. Give the UI a
    // short figure label while keeping the original paper title in provenance.
    if (type && item.titleZh === description) {
      return { ...item, titleZh: [type.label, item.figureNumber].filter(Boolean).join(' · ') }
    }
    return item
  }), [references])
  const resultKey = references.map((item) => item.id).join('|')

  useLayoutEffect(() => {
    if (showGallery && gridRef.current) gridRef.current.scrollTop = 0
  }, [showGallery, pageInfo?.page, resultKey])

  useEffect(() => {
    setSelectedItems((current) => {
      const cache = new Map(current.map((item) => [item.id, item]))
      localizedReferences.forEach((item) => cache.set(item.id, item))
      return selectedIds.map((id) => cache.get(id) || { id, titleZh: id })
    })
  }, [localizedReferences, selectedIds])

  useEffect(() => {
    const openedNow = showGallery && !galleryWasOpenRef.current
    galleryWasOpenRef.current = showGallery
    if (!showGallery || openedNow) return undefined
    const timer = window.setTimeout(() => requestRef.current?.({ page: 1, query, visualCategory, figureGroup, researchDomain }), 320)
    return () => window.clearTimeout(timer)
  }, [query, visualCategory, figureGroup, researchDomain, showGallery])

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
    <div className="reference-library-panel">
      <div className="reference-library-head">
        <div><strong><BookOpen size={15} /> 手动参考案例</strong><span>最多选择 10 个候选案例；实际使用数量按当前模型预算和去重结果确定，不必选满。</span></div>
        <span className="reference-library-count">已选 {selected.size}/10</span>
      </div>
      <button type="button" className="reference-gallery-launcher" onClick={() => setShowGallery(true)}>
        <span><BookOpen size={17} /> 打开参考图库</span><small>{pageInfo?.totalItems ? `${pageInfo.totalItems} 个案例` : '浏览案例'}</small>
      </button>
      {error ? <p className="reference-upload-error">{error}</p> : null}

      <AccessibleDialog backdropClassName={backdropClassName} open={showGallery} onClose={() => setShowGallery(false)} labelledBy={galleryTitleId} describedBy={galleryDescriptionId} className="reference-gallery-dialog">
        <header className="reference-gallery-dialog-head">
          <div><span className="reference-gallery-eyebrow">图研 Tuyan · 论文插图参考</span><h2 id={galleryTitleId}>参考案例图库</h2><p id={galleryDescriptionId}>点击图片查看大图与论文出处，点击“选用”添加参考。切换页面或筛选后，已选案例会保留。</p></div>
          <button type="button" className="reference-gallery-close" aria-label="关闭参考图库" onClick={() => setShowGallery(false)}><X size={20} /></button>
        </header>

        <div className="reference-gallery-toolbar">
          <ControlField className="reference-gallery-search" label={<><Search size={17} /><span className="sr-only">搜索参考案例</span></>}><input data-autofocus type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索中英文标题、说明或关键词" /></ControlField>
          <ControlField className="reference-facet" label={<span>图类大类</span>}><MenuSelect value={figureGroup} onChange={e=>{setFigureGroup(e.target.value);setVisualCategory('')}}><option value="">全部大类</option>{FIGURE_GROUPS.map(g=><option value={g.id} key={g.id}>{g.label}</option>)}</MenuSelect></ControlField><ControlField className="reference-facet" label={<span>具体图型</span>}><MenuSelect value={visualCategory} onChange={(event) => setVisualCategory(event.target.value)}><option value="">全部</option>{(pageInfo?.facets?.visualCategories || []).filter(facet=>!figureGroup||getFigureType(facet.value)?.group===figureGroup).map((facet) => <option key={facet.value} value={facet.value}>{getFigureType(facet.value)?.label || facet.value}（{facet.count}）</option>)}</MenuSelect></ControlField>
          <ControlField className="reference-facet" label={<span>研究领域</span>}><MenuSelect value={researchDomain} onChange={(event) => setResearchDomain(event.target.value)}><option value="">全部</option>{(pageInfo?.facets?.researchDomains || []).map((facet) => <option key={facet.value} value={facet.value}>{facet.value}（{facet.count}）</option>)}</MenuSelect></ControlField>
          <button type="button" className="reference-refresh" aria-label="刷新图库" onClick={() => requestPage(pageInfo?.page || 1)} disabled={isLoading}>{isLoading ? <Loader2 className="spin" size={16} /> : <RefreshCcw size={16} />}</button>
        </div>
        <div className="reference-gallery-results" aria-live="polite"><span>总计 <strong>{pageInfo?.totalItems || 0}</strong> 个案例 · 第 {pageInfo?.page || 1}/{pageInfo?.totalPages || 1} 页 · 每页 12 个</span>{query || visualCategory || figureGroup || researchDomain ? <button type="button" onClick={() => { setQuery(''); setVisualCategory(''); setFigureGroup(''); setResearchDomain('') }}>清除筛选</button> : null}</div>
        {error ? <p className="reference-upload-error">{error}</p> : null}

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
                {imageUrl && !imageFailed ? <button type="button" className="reference-card-image-button" aria-label={`预览 ${item.titleZh} 大图`} onClick={() => setPreviewIndex(index)}><img src={thumbnailUrl || imageUrl} alt={item.titleZh} loading="lazy" decoding="async" onError={handleImageError} /><span className="sr-only">预览大图</span></button> : <button type="button" className="reference-card-placeholder" onClick={retryImage}><RefreshCcw size={17} /> 图片加载失败，重试</button>}
                <div className="reference-card-copy"><strong>{item.titleZh}</strong>{(item.shortIntroZh || item.introZh) !== item.titleZh ? <p>{item.shortIntroZh || item.introZh}</p> : null}{item.paper?.journal ? <small className="reference-card-source">{[item.paper.journal, item.paper.year].filter(Boolean).join(' · ')}</small> : null}<div className="reference-card-tags"><span>{figureTypePath(item.figureTypeId || item.visualCategory) || '未分类'}</span><span>{item.researchDomain || '通用研究'}</span></div>{item.license?.status === 'verified' ? <p className="reference-license-tag">{item.license.id} · 逐图许可已核验</p> : null}</div>
                <button type="button" className="reference-card-select" aria-pressed={isSelected} disabled={!isSelected && selected.size >= 10} onClick={() => toggleItem(item)}>{isSelected ? <><Check size={16} /> 已选用，点击取消</> : <>选用</>}</button>
              </article>
            )
          })}
        </div>
        {!isLoading && !localizedReferences.length ? <p className="reference-empty">此类别暂无通过许可核验的参考案例；可以不采用参考图，不使用无关图片补位。</p> : null}
        <nav className="reference-pagination" aria-label="参考图库分页">
          <button type="button" aria-label="上一页" onClick={() => requestPage((pageInfo?.page || 1) - 1)} disabled={(pageInfo?.page || 1) <= 1}><ChevronLeft size={17} /></button>
          {paginationItems(pageInfo?.page, pageInfo?.totalPages).map((page, index, pages) => <span key={page} className="pagination-fragment">{index > 0 && page - pages[index - 1] > 1 ? <i>…</i> : null}<button type="button" aria-current={page === pageInfo?.page ? 'page' : undefined} onClick={() => requestPage(page)}>{page}</button></span>)}
          <button type="button" aria-label="下一页" onClick={() => requestPage((pageInfo?.page || 1) + 1)} disabled={(pageInfo?.page || 1) >= (pageInfo?.totalPages || 1)}><ChevronRight size={17} /></button>
        </nav>
        <div className="reference-selection-tray"><div><strong>已选 {selectedItems.length}/10</strong><span>跨页选择会保留</span></div><div className="reference-selection-list">{selectedItems.map((item) => <button type="button" key={item.id} title={`移除 ${item.titleZh}`} onClick={() => onToggle(item.id)}>{item.titleZh}<X size={13} /></button>)}</div><div className="reference-selection-actions"><button type="button" onClick={onClear} disabled={!selectedItems.length}><Trash2 size={15} /> 清空</button><button type="button" className="primary-button" onClick={() => setShowGallery(false)}><Check size={16} /> 确认选择</button></div></div>
      </AccessibleDialog>

      <ImagePreviewDialog backdropClassName={backdropClassName?"tw-nested-preview":undefined} item={currentPreview} imageUrl={currentPreview ? imageUrlFor(currentPreview) : ''} isSelected={Boolean(currentPreview && selected.has(currentPreview.id))} selectionDisabled={Boolean(currentPreview && !selected.has(currentPreview.id) && selected.size >= 10)} hasPrevious={previewIndex > 0} hasNext={previewIndex >= 0 && previewIndex < localizedReferences.length - 1} onPrevious={() => setPreviewIndex((index) => Math.max(0, index - 1))} onNext={() => setPreviewIndex((index) => Math.min(localizedReferences.length - 1, index + 1))} onToggle={() => currentPreview && toggleItem(currentPreview)} onClose={() => setPreviewIndex(-1)} />
    </div>
  )
}
