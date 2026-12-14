import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { FigureExportError } from './figure-export.js'

const png = Buffer.from('89504e470d0a1a0a', 'hex')
const MiB = 1024 * 1024
const bad = (message: string): never => { throw new FigureExportError(message) }

// The PNG decoder can ignore animation chunks, trailing bytes and ancillary
// CRC failures. The exact preview is sent to the model, so reject them here.
function checkPng(input: Buffer) {
  let offset = 8
  for (let i = 0; i < 8192 && offset + 12 <= input.length; i++) {
    const length = input.readUInt32BE(offset)
    const type = input.toString('latin1', offset + 4, offset + 8)
    const end = offset + length + 12
    if (end > input.length || (i === 0 && (type !== 'IHDR' || length !== 13)) ||
        crc32(input.subarray(offset + 4, end - 4)) !== input.readUInt32BE(end - 4)) bad('PNG 文件不完整。')
    if (['acTL','fcTL','fdAT'].includes(type)) bad('仅支持单帧 PNG。')
    if (type === 'IEND') {
      if (!length && end === input.length) return
      break
    }
    offset = end
  }
  bad('PNG 文件不完整或数据块过多。')
}

/** Strict base64 and a full decode. Metadata alone accepts truncated data.
 * Normalize panel pixels to a single, metadata-free, non-animated PNG. */
export async function figureRaster(value: unknown, preview = false) {
  const bytes = (preview ? 2 : 10) * MiB
  const edge = preview ? 1024 : 8192
  const pixels = preview ? 1024 ** 2 : 24_000_000
  if (typeof value !== 'string' || !value.length || value.length > 4 * Math.ceil(bytes / 3))
    throw new FigureExportError(preview ? '预览 PNG 上限为 2 MiB。' : '位图面板上限为 10 MiB。')
  const input = Buffer.from(value, 'base64')
  if (input.length > bytes || input.toString('base64') !== value) bad('无效的 Base64 位图。')
  const format = input.subarray(0, 8).equals(png) ? 'png'
    : input[0] === 0xff && input[1] === 0xd8 && input[2] === 0xff ? 'jpeg'
    : input.toString('ascii', 0, 4) === 'RIFF' && input.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null
  if (!format || (preview && format !== 'png')) bad(preview ? '预览必须是 PNG。' : '仅支持 PNG、JPEG 或 WebP 面板。')
  if (format === 'png') checkPng(input)
  try {
    const image = sharp(input, {limitInputPixels: pixels, failOn: 'warning'})
    const meta = await image.metadata()
    if (meta.format !== format || !meta.width || !meta.height || meta.width > edge || meta.height > edge ||
        meta.width * meta.height > pixels || (meta.pages ?? 1) !== 1) bad('位图尺寸超限或含多帧。')
    if (preview) {
      await image.raw().toBuffer()
      return {format, base64: value, width: meta.width, height: meta.height}
    }
    const {data, info} = await image.autoOrient().png().toBuffer({resolveWithObject: true})
    if (data.length > bytes) bad('位图转换为无损 PNG 后超过 10 MiB，请减小面板。')
    return {format, base64: data.toString('base64'), width: info.width, height: info.height}
  } catch {
    return bad(preview ? '预览需要完整的静态 PNG，宽高均不得超过 1024 px。'
      : '请检查位图内容、大小和帧数。每边最多 8192 px，总计不超过 2400 万像素。')
  }
}
