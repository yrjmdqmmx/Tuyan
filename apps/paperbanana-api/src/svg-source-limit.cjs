'use strict'

const MAX_SVG_BYTES = 5 * 1024 * 1024
const SVG_SIZE_ERROR =
  'SVG 原文件不能为空，UTF-8 编码后最多 5 MiB（5242880 字节）。请简化路径或移除内嵌位图。'
const validSvgSize = (source) =>
  typeof source === 'string' && !!source.trim() && Buffer.byteLength(source) <= MAX_SVG_BYTES

module.exports = { MAX_SVG_BYTES, SVG_SIZE_ERROR, validSvgSize }
