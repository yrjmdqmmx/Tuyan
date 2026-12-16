import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export const V3_MASK_HASHES = {
  a: 'cf32da3f5435e5d6c29e583df77810c21d790d2040655ad0d8b79060f499fdbe',
  b: 'f000fbbbc1b34048c08b006e53d7115f2bb9f23c8113bf29c6491678d1c23e17',
  c: 'c999a26b771207feaa0b733478680c85841a9062b55ab2f24952977264e9bafd',
}
export type V3Box = [number, number, number, number] // normalized x,y,width,height
export type V3Mask = Record<
  'targetRegions' | 'transitionRegions' | 'protectedRegions' | 'backgroundRegions',
  V3Box[]
>
export function readV3Source(key: keyof typeof V3_MASK_HASHES) {
  if (!Object.hasOwn(V3_MASK_HASHES, key)) throw Error('V3_UNKNOWN_SOURCE')
  function read(ext: string, expected: string) {
    const bytes = readFileSync(new URL(`../assets/scientific-v3-edit-${key}.${ext}`, import.meta.url))
    if (createHash('sha256').update(bytes).digest('hex') !== expected) throw Error('V3_EDIT_HASH')
    return bytes
  }
  const masks = JSON.parse(read('masks.json', V3_MASK_HASHES[key]).toString()) as {
    width: number
    height: number
    sourceHash: string
    svgHash: string
    tasks: Record<string, V3Mask>
  }
  return { ...masks, png: read('png', masks.sourceHash), svg: read('svg', masks.svgHash).toString() }
}
