import { globalSite } from '../lib/siteEdition.js';
import { sci } from '../i18n/scientificTools.js';
import { TierBadge, useEntitlements } from '../plus/EntitlementContext.jsx'
import { useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, ExternalLink, Search, X } from 'lucide-react'
import { defaultJournalSelection, JOURNAL_SOURCES } from '@paperbanana/api/journal-rules'
import { getJournalStyleCard, filterJournalStyleCards, JOURNAL_STYLE_DISCIPLINES } from '../../../../packages/figure-taxonomy/src/journal-style-cards.js'
import { renderJournalStyleSpecimenSvg } from '../../../../packages/figure-taxonomy/src/journal-style-svg.js'
import AccessibleDialog from './AccessibleDialog.jsx'
import InfoTip from './InfoTip.jsx'
import './journalStyleGallery.css'

const filters = [{ id: 'all', label: sci("全部") }, ...JOURNAL_STYLE_DISCIPLINES]
const roles = { categorical: sci("分类"), softFill: sci("浅填充"), sequential: sci("顺序"), diverging: sci("分歧"), periodic: sci("周期") }
const schemeNames = {
  okabe_ito: 'Okabe–Ito', tol_high_contrast: 'Tol Contrast', tol_muted: 'Tol Muted', tol_bright: 'Tol Bright',
  tol_sunset: 'Tol Sunset', tol_burd: 'Tol BuRd', colorbrewer_rdbu: 'RdBu', colorbrewer_ylgnbu: 'YlGnBu',
  colorbrewer_set2: 'Set2', colorbrewer_dark2: 'Dark2', colorbrewer_blues: 'Blues', tuyan_academic: sci("图研学术"),
}
const previews = new Map()
function preview(card) {
  if (!previews.has(card.id)) {
    previews.set(card.id, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderJournalStyleSpecimenSvg(card)))
  }
  return previews.get(card.id)
}

function Specimen({ card }) {
  return <img className="jsg-specimen" src={preview(card)} width="420" height="240"
    alt={card.shortName + ' · ' + (globalSite ? card.specimen.captionEn : card.specimen.captionZh) + sci("（合成示例）")} />
}

function specs(anatomy) {
  const { columnWidthsMm, fontRangePt } = anatomy
  return [Object.values(columnWidthsMm).join(' / ') + ' mm', anatomy.panelLabelExample, fontRangePt.min + '–' + fontRangePt.max + ' pt']
}

function Palette({ palette, detail = false }) {
  return <div className={detail ? 'jsg-roles' : 'jsg-mini'} aria-hidden={!detail}>
    {Object.entries(roles).map(([role, label]) => {
      const source = palette.roleSources[role]
      const colors = palette[role + 'Colors']
      const id = palette[role === 'softFill' ? 'categoricalId' : role + 'Id']
      const name = schemeNames[id] || id.replace(/^(matplotlib|crameri)_/, '').replaceAll('_', ' ')
      return <div key={role} className="jsg-role">
        {detail && <span>{label}</span>}
        <span className={'jsg-swatches jsg-' + role} role="img" aria-label={label + sci("色阶 ") + colors.join(' ')}>
          {colors.map((color, i) => <i key={i} title={color} style={{ background: color }} />)}
        </span>
        {detail && <><a href={source.sourceUrl} title={source.citation + ' · ' + id} target="_blank" rel="noopener noreferrer">{name}</a>
          <small>{source.licenseId}</small></>}
      </div>
    })}
  </div>
}

export function JournalSpecimen({ journalId }) {
  const card = getJournalStyleCard(journalId)
  return card && <div className="jsg-entry">
    <Specimen card={card} />
    <Palette palette={card.palette} />
  </div>
}

function Anatomy({ anatomy }) {
  const [width, labels, font] = specs(anatomy)
  const rows = [
    [sci("栏宽"), width], [sci("推荐字体"), anatomy.preferredFonts.join(' / ')],
    [sci("字号 / 线宽"), font + ' / ≥ ' + anatomy.minStrokePt + ' pt'], [sci("面板编号"), labels],
    [sci("坐标轴"), sci(anatomy.axesNoteZh)],
  ]
  return <section>
    <h3>{sci("版式建议")}</h3>
    <table className="jsg-anatomy"><tbody>
      {rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td>{value}</td></tr>)}
    </tbody></table>
  </section>
}

function Details({ locked, card, onClose, onApply, returnFocusRef }) {
  const heading = useId()
  return createPortal(<AccessibleDialog open onClose={onClose} labelledBy={heading}
    className="jsg-detail" backdropClassName="tw-nested-preview jsg-backdrop" returnFocusRef={returnFocusRef}>
    <header>
      <h2 id={heading}>{card.name}</h2>
      <button type="button" onClick={onClose} aria-label={sci("关闭风格详情")}><X size={20} /></button>
    </header>
    <div className="jsg-content">
      <div>
        <Specimen card={card} />
        <Anatomy anatomy={card.visualAnatomy} />
      </div>
      <div>
        <section>
          <h3>{sci("科研配色 ")}<InfoTip label={sci("配色与应用范围")}>{sci(card.visualAnatomy.colorNoteZh)}{sci(" 分歧色阶的竖线标记零点。应用时更新期刊、栏宽、风格和兼容色板，已生成的图件保持原样。")}</InfoTip></h3>
          <Palette palette={card.palette} detail />
        </section>
        <section className="jsg-sources">
          <h3>{sci("官方图件指南")}</h3>
          {card.officialGuidelineSourceIds.map(id => {
            const { url, title } = JOURNAL_SOURCES[id]
            return <a key={id} href={url} target="_blank" rel="noopener noreferrer">{title} <ExternalLink size={13} aria-hidden="true" /></a>
          })}
        </section>
        <section className="jsg-papers">
          <h3>{sci("代表论文 DOI 索引")}</h3>
          {card.referenceDois.map(paper => <div key={paper.doi}>
            <strong>{paper.citation}</strong>
            <a href={paper.url} target="_blank" rel="noopener noreferrer">{paper.doi} <ExternalLink size={13} aria-hidden="true" /></a>
            <p>{sci(paper.designTakeawayZh)}</p>
          </div>)}
        </section>
      </div>
    </div>
    <footer>
      <a className="jsg-action" download={card.id + '-synthetic.svg'} href={preview(card)}><Download size={16} />{sci("下载示例 SVG")}</a>
      <button className="jsg-action jsg-apply" type="button" disabled={!onApply} onClick={() => onApply(card)}>{sci("应用到当前图件")}{locked && <TierBadge tier="pro"/>}</button>
    </footer>
  </AccessibleDialog>, document.body)
}

export default function JournalStyleGallery({ tier, onUpgrade, onApplyJournalStyle }) {
  const access = useEntitlements(tier,onUpgrade)
  const locked = !access.entitlements.journalStyleCards
  const [discipline, setDiscipline] = useState('all')
  const [query, setQuery] = useState('')
  const [detail, setDetail] = useState(null)
  const trigger = useRef(null)
  const grid = useRef(null)
  const cards = filterJournalStyleCards({ discipline, query })
  const apply = onApplyJournalStyle && (card => {
    if (locked) return access.onUpgrade('pro','journal_style_cards')
    const selection = { ...defaultJournalSelection(card.journalId), widthMm: card.applyPreset.widthMm }
    setDetail(null)
    onApplyJournalStyle(card, selection)
  })
  function show(card, event) {
    trigger.current = event.currentTarget
    setDetail(card)
  }
  return <div className="jsg-gallery">
    <div className="jsg-tools">
      <div role="group" aria-label={sci("按学科筛选")}>
        {filters.map(({ id, label }) => <button type="button" key={id} aria-pressed={discipline === id}
          onClick={() => { setDiscipline(id); grid.current.scrollTop = 0 }}>{sci(label)}</button>)}
      </div>
      <label><Search size={16} aria-hidden="true" /><input type="search" aria-label={sci("搜索期刊、图型或 DOI")}
        placeholder={sci("搜索期刊、图型或 DOI")} value={query} onChange={event => { setQuery(event.target.value); grid.current.scrollTop = 0 }} /></label>
      <InfoTip label={sci("版权与来源说明")}>{sci("所有示例图均为图研原创程序化合成矢量图，配色采用 MIT / BSD / Apache-2.0 / CC0 开源科研色表，论文链接仅提供 DOI 元数据跳转。")}</InfoTip>
    </div>
    <div className="jsg-grid" ref={grid}>
      {cards.map(card => <article className="jsg-card" key={card.id} aria-label={card.shortName}>
        <header><h3>{card.shortName}</h3><span>{card.publisher}</span></header>
        <button type="button" className="jsg-preview" aria-label={sci("查看 ") + card.shortName + sci(" 风格详情")}
          onClick={event => show(card, event)}><Specimen card={card} /></button>
        <div className="jsg-specs">{specs(card.visualAnatomy).map(value => <span key={value}>{value}</span>)}</div>
        <Palette palette={card.palette} />
        <footer>
          <button type="button" className="jsg-action" onClick={event => show(card, event)}>{sci("详情")}</button>
          <button type="button" className="jsg-action jsg-apply" disabled={!apply} onClick={() => apply(card)}>{sci("应用风格")}{locked && <TierBadge tier="pro"/>}</button>
        </footer>
      </article>)}
      {!cards.length && <div className="jsg-empty" role="status">{sci("没有匹配的期刊\n        ")}<button type="button" className="jsg-action" onClick={() => { setQuery(''); setDiscipline('all') }}>{sci("清除筛选")}</button>
      </div>}
    </div>
    {detail && <Details locked={locked} card={detail} onApply={apply} onClose={() => setDetail(null)} returnFocusRef={trigger} />}
  </div>
}
