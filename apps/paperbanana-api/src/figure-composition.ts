import { SVG_SIZE_ERROR, validSvgSize } from './svg-source-limit.cjs'
import {SaxesParser} from 'saxes'
import {createHash} from 'node:crypto'
import {normalizeSvgLayers} from './svg-semantic-layers.js'
import {renderComposedSvg,renderProgrammaticSvg} from './programmatic-svg.js'
import {selectedPanels, type PANEL_LAYOUTS} from '../../../packages/api/src/figure-actions.js'
import {FigureExportError, resolveSource, type FigureStorage} from './figure-export.js'
import type {JobReadPrincipal} from './server.js'
import {figureRaster} from './figure-raster.js'
import {publicationLayout,type LayoutStyle} from './publication-layout.js'
import {inspectPanelReadability} from './panel-layout.js'

const escape=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
const sharedFont='Noto Sans'
// Normalize the actual declarations. A later stylesheet alone is insufficient
// for inline/shorthand declarations in the static SVG renderer.
const normalizedFonts=(css:string)=>css
 .replace(/font-family\s*:\s*[^;}]+/gi,'font-family:'+sharedFont)
 .replace(/(^|[;{])\s*font\s*:\s*([^;}]+)/gi,(_all,start,value)=>{
  const size=String(value).match(/^(.*?\b(?:\d*\.)?\d+(?:px|pt|em|rem|%)(?:\s*\/\s*[\d.]+(?:px|pt|em|rem|%)?)?)\s+.+$/i)
  if(!size)throw new Error('COMPOSITION_FONT_SHORTHAND: use explicit font-size and font-family')
  return start+'font:'+size[1]+' '+sharedFont
 })
export interface VectorPanel {label:string;typeId:string;svg:string;dataHash?:string;review?:unknown}
/** Parse, namespace and serialize every ID/reference; never concatenate unparsed
 * source documents or accept raster panels. The renderer checks the final tree. */
function panelBody(svg:string,prefix:string) {
 if(!validSvgSize(svg))throw new Error('COMPOSITION_INVALID_SOURCE: '+SVG_SIZE_ERROR)
 if(/<!\s*(DOCTYPE|ENTITY)\b/i.test(svg))throw new Error('COMPOSITION_INVALID_SOURCE')
 const parser=new SaxesParser({xmlns:true}),parts:string[]=[]
 // An imported panel may itself contain repeated legacy editor IDs. Keep
 // the first spelling and deterministically disambiguate later occurrences.
 const editorIds=new Set<string>(), nextSuffix=new Map<string,number>()
 function editorId(raw:string) {
  const stem=prefix+raw
  let candidate=stem, suffix=nextSuffix.get(stem) || 2
  while(editorIds.has(candidate))candidate=stem+'-'+suffix++
  nextSuffix.set(stem,suffix)
  editorIds.add(candidate)
  return candidate
 }
 let depth=0,count=0,viewBox='',skip=0,styleDepth=0,styleText='',sourceRoot=prefix+'sourceRoot'
 const refs=(value:string)=>value.replace(/url\(\s*(['"]?)#([^)'"\s]+)\1\s*\)/g,(_,q,id)=>`url(#${prefix}${id})`)
 const scopedCss=(value:string)=>normalizedFonts(refs(value)).replace(/(^|})\s*([^{}]+)\{/g,(_,boundary,selectors)=>boundary+selectors.split(',').map((selector:string)=>`#${prefix}scope `+selector.trim().replace(/:root\b/g,'#'+sourceRoot.slice(prefix.length)).replace(/#([A-Za-z_][\w:.-]*)/g,(_s,id)=>'#'+prefix+id)).join(',')+'{')
 parser.on('error',e=>{throw e})
 parser.on('processinginstruction',()=>{throw new Error('COMPOSITION_ACTIVE_CONTENT')})
 parser.on('opentag',tag=>{
  if(++count>20000||++depth>64)throw new Error('COMPOSITION_COMPLEXITY')
  if(skip){skip++;return}
  if(tag.local==='metadata'){skip=1;return}
  if(tag.uri!=='http://www.w3.org/2000/svg'||['image','script','foreignObject'].includes(tag.local))throw new Error('COMPOSITION_NON_VECTOR')
  if(depth===1){
   if(tag.local!=='svg')throw new Error('COMPOSITION_INVALID_SOURCE')
   sourceRoot=prefix+String(tag.attributes.id?.value || 'sourceRoot')
   viewBox=String(tag.attributes.viewBox?.value || '')
   if(!viewBox){const width=parseFloat(String(tag.attributes.width?.value)),height=parseFloat(String(tag.attributes.height?.value));viewBox=`0 0 ${width} ${height}`}
   const b=viewBox.trim().split(/[\s,]+/).map(Number)
   if(b.length!==4||!b.every(Number.isFinite)||b[2]<=0||b[3]<=0)throw new Error('COMPOSITION_VIEWBOX')
   viewBox=b.join(' ')
  }
  const attrs=Object.values(tag.attributes).filter(a=>!a.name.startsWith('xmlns')&&!(depth===1&&['viewBox','width','height','x','y','preserveAspectRatio'].includes(a.local))).map(a=>{
   if(/^on/i.test(a.local)||['src','base'].includes(a.local))throw new Error('COMPOSITION_ACTIVE_CONTENT')
   let value=a.value
   if(a.local==='font-family')value=sharedFont
   if(a.local==='style')value=normalizedFonts(value)
   if(a.local==='id')value=prefix+value
   if(a.local==='data-tuyan-id')value=editorId(value)
   if(['data-tuyan-node','data-tuyan-edge','data-tuyan-for-edge','data-tuyan-from','data-tuyan-to'].includes(a.local))value=prefix+value
   if(a.local==='href'){if(!value.startsWith('#'))throw new Error('COMPOSITION_EXTERNAL_REFERENCE');value='#'+prefix+value.slice(1)}
   value=refs(value)
   return ` ${a.name}="${escape(value)}"`
  }).join('')
  parts.push(`<${tag.local}${attrs}${depth===1?` width="100%" height="100%" viewBox="${viewBox}"${tag.attributes.id?'':` id="${sourceRoot}"`}`:''}>`)
  if(tag.local==='style'){styleDepth=depth;styleText=''}
 })
 const text=(value:string)=>{if(!skip&&depth>1){if(styleDepth)styleText+=value;else parts.push(escape(value))}}
 parser.on('text',text)
 parser.on('cdata',text)
 parser.on('closetag',tag=>{if(skip)skip--;else{if(depth===styleDepth){parts.push(escape(scopedCss(styleText)));styleDepth=0}parts.push(`</${tag.local}>`)}depth--})
 parser.write(svg).close()
 return {body:parts.join(''),viewBox}
}

export type CompositionOptions=LayoutStyle & {aspectRatio?:string;imageSize?:string;title?:string;independentScales?:boolean;semanticLayers?:boolean}
export function figureOutputViewport(options:CompositionOptions={}) {
 const ratio=(options.aspectRatio||'16:9').split(':').map(Number),aspect=ratio.length===2&&ratio.every(n=>n>0)?ratio[0]/ratio[1]:16/9
 const edge=options.imageSize==='4K'?4096:options.imageSize==='2K'?2048:options.imageSize==='3K'?3072:options.imageSize==='1.5K'?1536:1024
 let width=Math.round(aspect>=1?edge:edge*aspect),height=Math.round(aspect>=1?edge/aspect:edge)
 if(width*height>8_000_000){const scale=Math.sqrt(8_000_000/(width*height));width=Math.floor(width*scale);height=Math.floor(height*scale)}
 const {style,minFontPx,minStrokePx}=publicationLayout(options,width,Math.max(14,edge/1024*14))
 return {width,height,minFontPx,minStrokePx,...style}
}
/** Allocated before child planning; every child renderer receives its real final viewport. */
export function allocateVectorPanels(count:number,options:CompositionOptions={}) {
 if(count<2||count>12)throw new Error('COMPOSITION_PANELS: 2–12 panels required')
 const {width,height,minFontPx,minStrokePx,...style}=figureOutputViewport(options),aspect=width/height
 const columns=Math.min(count,Math.max(1,Math.round(Math.sqrt(count*aspect))))
 const rows=Math.ceil(count/columns),gap=width*.018,margin=width*.025,labelHeight=Math.max(22,width*.025,minFontPx/.7)
 const cellW=(width-2*margin-gap*(columns-1))/columns,cellH=(height-2*margin-gap*(rows-1))/rows
 const panelWidth=style.widthMm?style.widthMm*cellW/width:undefined
 if(panelWidth!==undefined&&panelWidth<10)throw new Error('COMPOSITION_DENSITY: 目标幅宽下每个面板不足 10 mm，请减少面板或增加幅宽。')
 if(cellW<110||cellH-labelHeight<100)throw new Error('COMPOSITION_DENSITY: 面板过多或画幅过窄，请增大清晰度或调整比例。')
 return {width,height,columns,rows,cellW,cellH,gap,margin,labelHeight,minFontPx,minStrokePx,panels:Array.from({length:count},(_,i)=>({x:margin+(i%columns)*(cellW+gap),y:margin+Math.floor(i/columns)*(cellH+gap)+labelHeight,width:cellW,height:cellH-labelHeight,minFontPx,minStrokePx,...style,...(panelWidth?{widthMm:panelWidth}:{})}))}
}
export async function composeVectorPanels(panels:VectorPanel[],options:CompositionOptions={}) {
 if(panels.length<2||panels.length>12||new Set(panels.map(p=>p.label)).size!==panels.length)throw new Error('COMPOSITION_PANELS: 2–12 uniquely labelled panels required')
 const allocation=allocateVectorPanels(panels.length,options)
 const {width,height,columns,rows,cellW,cellH,gap,margin,labelHeight}=allocation
 const layoutChecks=panels.map((p,i)=>({label:p.label,svgHash:createHash('sha256').update(p.svg).digest('hex'),...inspectPanelReadability(p.svg,allocation.panels[i])}))
 const bodies=panels.map((p,i)=>{
  const parsed=panelBody(p.svg,`panel${i}_`),x=margin+(i%columns)*(cellW+gap),y=margin+Math.floor(i/columns)*(cellH+gap)
  return `<g data-panel="${escape(p.label)}" data-figure-type="${escape(p.typeId)}"><text x="${x}" y="${y+labelHeight*.75}" font-size="${labelHeight*.7}" font-weight="700" font-family="Noto Sans">${escape(p.label)}${options.independentScales?' · Independent scale':''}</text><svg id="panel${i}_scope" x="${x}" y="${y+labelHeight}" width="${cellW}" height="${cellH-labelHeight}" viewBox="${parsed.viewBox}" preserveAspectRatio="xMidYMid meet">${parsed.body}</svg></g>`
 })
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><title>${escape(options.title||'Scientific multi-panel figure')}</title><rect width="100%" height="100%" fill="white"/>${bodies.join('')}<style>text,tspan{font-family:Noto Sans !important;}</style></svg>`
 const rendered=await renderProgrammaticSvg(options.semanticLayers?normalizeSvgLayers(svg):svg)
 return {...rendered,composition:{renderer:'independent-vector-panels-v2',layout:{svgHash:rendered.svgHash,passed:layoutChecks.every(p=>p.passed),allocation,panels:layoutChecks,limitations:['Pinned Noto glyph advances; final raster still requires visual review.','Uniform panel scaling preserves numeric geometry; no post-validation glyph or mark relocation.']},columns,rows,sharedFont:'Noto Sans',legendPolicy:'per-panel; never merge different units or encodings',panels:panels.map(p=>({label:p.label,typeId:p.typeId,dataHash:p.dataHash,svgHash:createHash('sha256').update(p.svg).digest('hex'),review:p.review}))}}
}

type PanelLayout = keyof typeof PANEL_LAYOUTS
const sheetWidth = 1600, inset = 32, gutter = 24, heading = 50
// Fixed slots are independent of all source aspect ratios. Replacing one
// original cannot move or rescale any other panel, even in a sparse grid.
function panelSlots(layout: PanelLayout) {
  const columns = layout === '1+2' ? 3 : layout === '2+1' ? 2 : Number(layout[2])
  const rows = layout === '1x2' ? 1 : 2
  const w = (sheetWidth - 2 * inset - (columns - 1) * gutter) / columns
  const h = Math.round(w * .72) + heading
  const slot = (row: number, col: number, spanX = 1, spanY = 1) => ({
    x: inset + col * (w + gutter), y: inset + row * (h + gutter) + heading,
    width: w * spanX + gutter * (spanX - 1), height: h * spanY + gutter * (spanY - 1) - heading
  })
  const cells = layout === '1+2' ? [slot(0,0,2,2), slot(0,2), slot(1,2)]
    : layout === '2+1' ? [slot(0,0,2), slot(1,0), slot(1,1)]
    : Array.from({length: rows * columns}, (_,i) => slot(Math.floor(i / columns), i % columns))
  return {height: 2 * inset + h * rows + gutter * (rows - 1) + 36, cells}
}

let composing = 0
export async function composeFigurePanels(body: any, principal: JobReadPrincipal, storage: FigureStorage) {
  const {layout, widthMm = 175, labelStyle = 'lower', independentScales = true, sharedLegend = false} = body
  if (!Number.isFinite(widthMm) || widthMm < 10 || widthMm > 500 ||
      !['lower','upper','paren'].includes(labelStyle) || typeof independentScales !== 'boolean' ||
      typeof sharedLegend !== 'boolean') throw new FigureExportError('请选择 10–500 mm 栏宽和有效的标号、坐标与图例设置。')
  let panels: any[]
  try { panels = selectedPanels(body) } catch { throw new FigureExportError('请选择有效版式、2–6 个面板和正确的替换位置。') }
  if (composing >= 2) throw new FigureExportError('拼版繁忙，请稍后重试。', 429)
  composing++
  try {
    const {height,cells} = panelSlots(layout)
    const parts: string[] = [], degradations: string[] = [], evidence = []
    let pixels = 0, bytes = 0, rasters = 0
    for (const [index,panel] of panels.entries()) {
      if (!panel || typeof panel !== 'object' || Array.isArray(panel)) throw new FigureExportError('无效面板。')
      const source = await resolveSource(panel, {...principal, isAdmin:false}, storage, true)
      const letter = String.fromCharCode(97 + index)
      const label = labelStyle === 'paren' ? '(' + letter + ')' : labelStyle === 'upper' ? letter.toUpperCase() : letter
      const {x, y, width, height: h} = cells[index]
      const prefix = 'panel' + index + '_'
      let content: string, raster
      if (typeof source.svg === 'string') {
        const {viewBox, body: inner} = panelBody(source.svg, prefix)
        content = `<svg id="${prefix}scope" x="${x}" y="${y}" width="${width}" height="${h}" viewBox="${viewBox}" preserveAspectRatio="xMidYMid meet">${inner}</svg>`
      } else {
        const image = await figureRaster(source.pngBase64)
        pixels += image.width * image.height
        if (pixels > 32_000_000) throw new FigureExportError('拼版位图合计超过 3200 万像素。', 413)
        const fittedWidthMm = Math.min(width, h * image.width / image.height) * widthMm / sheetWidth
        const dpi = Math.floor(image.width * 25.4 / fittedWidthMm + 1e-8)
        if (dpi < 300) degradations.push(`面板 ${label} 有效分辨率 ${dpi} DPI，低于 300 DPI。`)
        raster = {format:image.format, widthPx:image.width, heightPx:image.height, widthMm:fittedWidthMm, effectiveDpi:dpi}
        content = `<image x="${x}" y="${y}" width="${width}" height="${h}" preserveAspectRatio="xMidYMid meet" xlink:href="data:image/png;base64,${image.base64}"/>`
        rasters++
      }
      bytes += Buffer.byteLength(content)
      if (bytes > 5 * 1024 * 1024) throw new FigureExportError(SVG_SIZE_ERROR,413)
      evidence.push({index, label, slot:cells[index], format:'svg', ...raster,
        panelHash:createHash('sha256').update(content).digest('hex')})
      parts.push(`<g data-panel="${label}" data-tuyan-id="panel-${index}"><text x="${x}" y="${y-12}" font-size="36" font-family="Noto Sans" font-weight="700">${label}</text>${content}</g>`)
    }
    const note = (independentScales ? 'Independent scales' : 'Shared scale') + (sharedLegend ? ' · Shared legend' : '')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${widthMm}mm" height="${widthMm*height/sheetWidth}mm" viewBox="0 0 ${sheetWidth} ${height}"><title>Scientific multi-panel figure</title><rect width="100%" height="100%" fill="white"/>${parts.join('')}<text x="${inset}" y="${height-inset}" font-family="Noto Sans" font-size="24">${note}</text></svg>`
    if (!validSvgSize(svg)) throw new FigureExportError(SVG_SIZE_ERROR,413)
    const rendered = await renderComposedSvg(svg)
    if (rasters) degradations.unshift('含内嵌位图，位图内部元素不可矢量编辑。')
    const warnings = [...degradations, ...rendered.codeIssues]
    if (!independentScales || sharedLegend) warnings.push('共享坐标或图例仅作标注，请核对各原图的单位、刻度和图例。')
    if (Buffer.byteLength(svg) > 2 * 1024 * 1024) warnings.push('超过 Web 编辑器 2 MiB 上限，可下载 SVG 原件。')
    return {svg, warnings, degradations, composition:{layout,widthMm,labelStyle,independentScales,sharedLegend,
      kind:!rasters?'vector':rasters===panels.length?'raster':'mixed',panels:evidence,svgHash:rendered.svgHash}}
  } catch (error: any) {
    if (error instanceof FigureExportError) throw error
    if (error.message?.includes('PROGRAMMATIC_SVG_BUSY')) throw new FigureExportError('预渲染繁忙，请稍后重试。',429)
    throw Object.assign(new FigureExportError('面板无法安全拼版，请检查 SVG 结构、字体和画布尺寸。',422),{cause:error})
  } finally {
    composing--
  }
}
