import { requestFalLayers } from './fal-layer-queue.js'
import sharp from 'sharp'
import { FigureExportError, resolveSource, type FigureStorage } from './figure-export.js'
import { readResponseWithLimit } from './bounded-asset-read.js'
import type { JobReadPrincipal } from './server.js'
import { escapeXml, svgElements, semanticLayerContent, connectorDefinitions } from './svg-semantic-layers.js'
import { extendedGraphPrompt, renderExtendedTopology } from './extended-topology.js'
import type { Ask } from './svg-patch.js'
import type { LayeredFigureLayer, LayeredFigureDocument } from '../../../packages/types/src/index.js'

const limit = 10 * 1024 * 1024,
  pixels = 12_000_000,
  magic = Buffer.from('89504e470d0a1a0a', 'hex')
const invalid = (message: string, status = 400): never => {
  throw new FigureExportError(message, status)
}
function document(width: number, height: number): LayeredFigureDocument {
  return { schemaVersion: 1, width, height, unit: 'px', layers: [] }
}
function layer(doc: LayeredFigureDocument, id: string, fields: Partial<LayeredFigureLayer>) {
  doc.layers.push({
    id,
    name: id,
    kind: 'svg',
    x: 0,
    y: 0,
    width: doc.width,
    height: doc.height,
    visible: true,
    locked: false,
    opacity: 1,
    zIndex: doc.layers.length,
    ...fields
  })
}
const wrapper = (doc: LayeredFigureDocument, content: string) =>
  '<svg xmlns="http://www.w3.org/2000/svg" width="' +
  doc.width +
  '" height="' +
  doc.height +
  '" viewBox="0 0 ' +
  doc.width +
  ' ' +
  doc.height +
  '">' +
  content +
  '</svg>'
async function inspectPng(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(magic)) invalid('Expected PNG image')
  const meta = await sharp(bytes, { limitInputPixels: pixels }).metadata()
  if (!meta.width || !meta.height || meta.width * meta.height > pixels || (meta.pages || 1) > 1)
    invalid('Unsupported PNG dimensions')
  return meta
}
export async function extractTextLayers(input: Buffer, items: any[]) {
  const { data, info } = await sharp(input, { limitInputPixels: pixels })
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { width, height } = info,
    doc = document(width, height),
    out = Buffer.from(data),
    texts: string[] = []
  if (!Array.isArray(items) || items.length > 512) invalid('Invalid OCR label count', 422)
  let area = 0
  for (const item of items) {
    if (
      !Array.isArray(item.box) ||
      item.box.length !== 4 ||
      !item.box.every((v: any) => Number.isFinite(v) && v >= 0 && v <= 1) ||
      typeof item.text !== 'string' ||
      !item.text ||
      item.text.length > 4000 ||
      !/^#[0-9a-f]{6}$/i.test(item.color) ||
      !['start', 'middle', 'end'].includes(item.align) ||
      !(item.fontSize > 0 && item.fontSize <= 1)
    )
      invalid('Invalid OCR label', 422)
    const [x, y, w, h] = item.box
    if (w <= 0 || h <= 0 || x + w > 1.000001 || y + h > 1.000001) invalid('OCR box outside canvas', 422)
    const x0 = Math.floor(x * width),
      y0 = Math.floor(y * height),
      x1 = Math.min(width, Math.ceil((x + w) * width)),
      y1 = Math.min(height, Math.ceil((y + h) * height))
    area += (x1 - x0) * (y1 - y0)
    if (area > width * height * 2) invalid('OCR box area exceeds canvas budget', 422)
    const offset = (x: number, y: number) =>
      4 * (Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x)))
    // Sample a 3x3 ring patch at each corner. Per-channel medians suppress
    // isolated ink pixels; bilinear interpolation retains smooth gradients.
    const sample = (px: number, py: number) =>
      Array.from({ length: 4 }, (_, c) => {
        const values: number[] = []
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) values.push(data[offset(px + dx, py + dy) + c])
        return values.sort((a, b) => a - b)[4]
      })
    const corners = [
      sample(x0 - 2, y0 - 2),
      sample(x1 + 1, y0 - 2),
      sample(x0 - 2, y1 + 1),
      sample(x1 + 1, y1 + 1)
    ]
    for (let iy = y0; iy < y1; iy++)
      for (let ix = x0; ix < x1; ix++) {
        const u = (ix - x0 + 0.5) / (x1 - x0),
          v = (iy - y0 + 0.5) / (y1 - y0)
        for (let c = 0; c < 4; c++)
          out[(iy * width + ix) * 4 + c] = Math.round(
            (1 - v) * ((1 - u) * corners[0][c] + u * corners[1][c]) +
              v * ((1 - u) * corners[2][c] + u * corners[3][c])
          )
      }
    const anchor = item.align === 'start' ? x0 : item.align === 'end' ? x1 : (x0 + x1) / 2
    texts.push(
      '<text data-tuyan-id="label-' +
        texts.length +
        '" x="' +
        anchor +
        '" y="' +
        (y1 - (y1 - y0) * 0.12) +
        '" text-anchor="' +
        item.align +
        '" font-size="' +
        item.fontSize * height +
        '" fill="' +
        item.color +
        '">' +
        escapeXml(item.text) +
        '</text>'
    )
  }
  layer(doc, 'background', {
    semanticRole: 'background',
    kind: 'raster',
    imageMimeType: 'image/png',
    imageBase64: (
      await sharp(out, { raw: { width, height, channels: 4 } })
        .png()
        .toBuffer()
    ).toString('base64')
  })
  layer(doc, 'labels', {
    semanticRole: 'labels',
    kind: 'text',
    svgContent: wrapper(doc, texts.join(''))
  })
  return doc
}
async function falLayers(input: string, key: string, n: number, fetcher: typeof fetch) {
  if (!Number.isInteger(n) || n < 2 || n > 8) invalid('num_layers must be 2 to 8')
  const signal = AbortSignal.timeout(85_000)
  const data = await requestFalLayers(input, key, n, fetcher, signal)
  if (!Array.isArray(data.images) || data.images.length < 2 || data.images.length > 8)
    invalid('Unexpected fal layer count', 502)
  let doc: LayeredFigureDocument | undefined,
    total = 0
  for (const item of data.images) {
    const url = new URL(item.url)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      !/^([a-z0-9-]+\.)*fal\.media$/.test(url.hostname)
    )
      invalid('Unexpected fal asset origin', 502)
    const r = await fetcher(url, { signal, redirect: 'error' })
    if (!r.ok) {
      await r.body?.cancel()
      invalid('Layer download failed', 502)
    }
    const bytes = await readResponseWithLimit(r, Math.min(limit, 24 * 1024 * 1024 - total), 'fal PNG')
    const meta = await inspectPng(bytes)
    if (!meta.hasAlpha) invalid('fal returned opaque layer format', 502)
    doc ??= document(meta.width, meta.height)
    if (meta.width !== doc.width || meta.height !== doc.height) invalid('Layer canvas mismatch', 502)
    total += bytes.length
    layer(doc, 'layer-' + (doc.layers.length + 1), {
      kind: 'raster',
      imageMimeType: 'image/png',
      imageBase64: bytes.toString('base64')
    })
  }
  return doc!
}
let active = 0
export async function decomposeImageLayers(
  body: any,
  principal: JobReadPrincipal | undefined,
  storage: FigureStorage,
  ask: Ask,
  fetcher: typeof fetch
) {
  if (!principal?.guestOwner && !principal?.userId) invalid('Sign in required', 401)
  const mode = body.mode
  if (!['text-extract', 'diagram-vectorize', 'ai-rgba-layers'].includes(mode))
    invalid('Unknown layering mode')
  if (mode === 'ai-rgba-layers' && !(typeof body.apiKeys?.fal === 'string' && body.apiKeys.fal.trim()))
    throw Object.assign(new FigureExportError('BYOK fal credential required'), {
      businessCode: 'FAL_CREDENTIAL_REQUIRED'
    })
  if (active >= 2) invalid('Layering busy', 429)
  active++
  try {
    const source = await resolveSource(body, principal!, storage),
      input = source.pngBase64
    if (
      typeof input !== 'string' ||
      input.length > 4 * Math.ceil(limit / 3) ||
      !input.length ||
      !/^[a-z0-9+/]+={0,2}$/i.test(input)
    )
      invalid('Expected base64 PNG up to 10 MiB')
    const bytes = Buffer.from(input, 'base64')
    if (bytes.length > limit || bytes.toString('base64') !== input) invalid('Invalid PNG encoding or size')
    await inspectPng(bytes)
    let layeredDocument: LayeredFigureDocument
    const degradations: string[] = [],
      warnings: string[] = []
    if (mode === 'ai-rgba-layers') {
      layeredDocument = await falLayers(input, body.apiKeys.fal, body.num_layers ?? 4, fetcher)
      if (layeredDocument.layers.length !== (body.num_layers ?? 4))
        warnings.push('供应商返回的图层数与请求值不同。')
    } else if (mode === 'text-extract') {
      const raw = await ask(
        'Return strict JSON {labels:[{text,box:[x,y,width,height],fontSize,color,align}]}. Read all visible text and formulas without inventing missing glyphs. Coordinates and fontSize are normalized to canvas dimensions (fontSize relative to height). Use #RRGGBB and start|middle|end.',
        'Extract editable labels.',
        input
      )
      layeredDocument = await extractTextLayers(bytes, JSON.parse(raw).labels)
      degradations.push('文字和公式经过识别，字体与位置为估计值。覆盖文字的区域以边缘颜色插值修补。')
    } else {
      const graph = JSON.parse(
        await ask(
          extendedGraphPrompt,
          'Reconstruct visible nodes, containers, arrows and labels from this image.',
          input
        )
      )
      const svg = await renderExtendedTopology(graph),
        elements = svgElements(svg),
        definitions = connectorDefinitions(svg,elements),
        root = elements[0]
      if(definitions===undefined)throw Error('Invalid semantic connector definitions')
      layeredDocument = document(Number(root.attributes.width), Number(root.attributes.height))
      for (const el of elements.filter((el) => el.parent === root)) {
        const role = el.attributes['data-tuyan-layer'] as LayeredFigureLayer['semanticRole']
        const content=role?semanticLayerContent(svg,el):''
        if (role&&content.trim())
          layer(layeredDocument, role, {
            semanticRole: role,
            svgContent: wrapper(layeredDocument,(role==='connectors'?definitions:'')+content)
          })
      }
      degradations.push('节点、文字和连线由模型识别，ELK 重新布局。原始位置、纹理和细节可能发生变化。')
    }
    return { mode, layeredDocument, degradations, warnings }
  } catch (error) {
    if (error instanceof FigureExportError) throw error
    throw new FigureExportError('PNG processing or layer generation failed', 422)
  } finally {
    active--
  }
}
