import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

type FontOptions = { fontSize: number; bold?: boolean; italic?: boolean; family?: string }
type FontSet = {
  resolve(
    code: number,
    bold?: boolean,
    italic?: boolean,
    family?: string
  ): {
    glyph: number
    face: { advance(glyph: number): number }
  }
}

let fonts: FontSet | undefined
function loadFonts(): FontSet {
  if (fonts) return fonts
  // The Docker build bundles TS before the static worker assets are copied.
  const paths = [resolve('assets/svg-review'), resolve('apps/paperbanana-api/assets/svg-review')]
  if (import.meta.url?.startsWith('file:'))
    paths.push(fileURLToPath(new URL('../assets/svg-review', import.meta.url)))
  const file = paths.map((dir) => resolve(dir, 'locked-fonts.cjs')).find((path) => existsSync(path))
  if (!file) throw Error('FONT_UNAVAILABLE: packaged font metrics missing')
  return (fonts = createRequire(file)(file).lockedFonts() as FontSet)
}

const widths = new Map<string, number>()
/** Unkerned hmtx advances in SVG user units. No system font or canvas fallback. */
export function measureText(text: string, options: FontOptions) {
  const { fontSize, bold, italic, family } = options
  if (!Number.isFinite(fontSize) || fontSize < 0) throw Error('Invalid font size')
  const preferred = family?.split(',')[0].trim().replace(/['"]/g, '').toLowerCase()
  const prefix =
    (bold ? 'b' : '-') +
    (italic ? 'i' : '-') +
    (preferred === 'noto sans cjk sc' ? 'c' : preferred === 'noto sans math' ? 'm' : 'l')
  let width = 0,
    longest = 0
  for (const ch of text) {
    if (ch === '\n') {
      longest = Math.max(longest, width)
      width = 0
      continue
    }
    if (ch === '\r') continue
    const key = prefix + ch
    let advance = widths.get(key)
    if (advance === undefined) {
      const { face, glyph } = loadFonts().resolve(ch === '\t' ? 32 : ch.codePointAt(0)!, bold, italic, family)
      advance = face.advance(glyph)
      if (widths.size >= 8192) widths.clear()
      widths.set(key, advance)
    }
    width += advance
  }
  return Math.max(longest, width) * fontSize
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })
/** Keep explicit lines, words and graphemes. Only break an individual word
 * when it cannot fit on an empty line. Keep closing punctuation with its word. */
export function wrapText(text: string, maxWidth: number, options: FontOptions): string[] {
  if (!(Number.isFinite(maxWidth) && maxWidth > 0)) throw Error('Invalid wrap width')
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    const tokens: string[] = []
    for (const { segment } of words.segment(paragraph)) {
      if (
        tokens.length &&
        (/^[，。！？、；：,.!?:;）】》”’)\]]/u.test(segment) || /[（【《“‘(]$/u.test(tokens.at(-1)!))
      )
        tokens[tokens.length - 1] += segment
      else tokens.push(segment)
    }
    let line = '',
      width = 0
    const append = (piece: string, advance: number) => {
      if (line && width + advance > maxWidth + 1e-6) {
        lines.push(line.trimEnd())
        line = ''
        width = 0
      }
      if (!line && !piece.trim()) return
      line += piece
      width += advance
    }
    for (const token of tokens) {
      const size = measureText(token, options)
      if (size <= maxWidth) append(token, size)
      else for (const { segment } of graphemes.segment(token)) append(segment, measureText(segment, options))
    }
    if (line || !paragraph.trim()) lines.push(line.trimEnd())
  }
  return lines
}
