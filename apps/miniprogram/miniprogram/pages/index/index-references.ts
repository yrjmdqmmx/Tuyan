// Local validation for reference files picked on the workbench (no wx, no I/O).
import { REFERENCE_IMAGE_LIMITS } from '../../utils/constants'
import { buildReferenceImage, filenameFromPath, mimeTypeFromPath, normalizeReferenceFileMimeType, sanitizeLocalFilename, type ReferenceImage } from '../../utils/reference-files'

export type PickResult = { image: ReferenceImage; error?: undefined } | { image?: undefined; error: string }
const pickId = (tag: string) => `${Date.now()}-${tag}-${Math.random().toString(36).slice(2, 8)}`
const mib = (bytes: number) => `单张参考图不能超过 ${bytes / 1024 / 1024}MiB。`

// Cheap checks before reading image dimensions.
export function precheckImage(path: string, size: number, maxBytes: number): { mimeType: string; error?: undefined } | { error: string } {
  const mimeType = mimeTypeFromPath(path)
  if (REFERENCE_IMAGE_LIMITS.mimeTypes.indexOf(mimeType) < 0) return { error: '参考图仅支持 PNG、JPG、WebP 或 SVG。' }
  if (!size || size > maxBytes) return { error: mib(maxBytes) }
  return { mimeType }
}

// `ordinal` numbers fallback filenames after the images already selected.
export function acceptImage(path: string, size: number, pathMimeType: string, info: { width?: number; height?: number; type?: string }, index: number, ordinal: number): PickResult {
  const type = String(info.type || '').toLowerCase()
  const mimeType = !type ? pathMimeType : type === 'jpg' || type === 'jpeg' ? 'image/jpeg' : `image/${type}`
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) return { error: '请使用 PNG、JPG 或 WebP 静态图片。' }
  return { image: buildReferenceImage({ width: info.width, height: info.height, id: pickId(String(index)), path, filename: filenameFromPath(path, ordinal, mimeType), mimeType, size }) }
}

export function acceptSvg(file: { path?: string; size?: number; name?: string }, index: number, ordinal: number, maxSvgBytes: number): PickResult {
  const path = String(file.path || '')
  const size = Number(file.size || 0)
  const filename = sanitizeLocalFilename(String(file.name || ''), path, ordinal, 'image/svg+xml')
  const mimeType = normalizeReferenceFileMimeType('image/svg+xml', filename)
  if (!path || mimeType !== 'image/svg+xml') return { error: '请选择 .svg 文件。' }
  if (!size || size > maxSvgBytes) return { error: mib(maxSvgBytes) }
  return { image: buildReferenceImage({ id: pickId(`svg-${index}`), path, filename, mimeType, size }) }
}
