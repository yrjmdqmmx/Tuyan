import sharp from 'sharp'
import { setTimeout as delay } from 'node:timers/promises'

export const understandingEdge = 1440
// Source format, animation, input pixels and provider limits are checked by
// normalizeReferenceForModel. Only the detached understanding raster uses this path.
export function visionPng(source: Buffer, maxInputPixels: number, maxDimension = understandingEdge) {
  const edge = Math.min(maxDimension, understandingEdge)
  return sharp(source, { failOn: 'warning', limitInputPixels: maxInputPixels, limitInputChannels: 4 })
    .rotate().resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 3 }).timeout({ seconds: 15 }).toBuffer({ resolveWithObject: true })
}

export type ImagePollPolicy = { intervalMs?: number; timeoutMs?: number; signal?: AbortSignal }
export const bailianInterval = (attempt: number) => [1200, 1800, 2500][Math.min(2, attempt)]
export async function waitForImagePoll(ms: number, signal?: AbortSignal) {
  signal?.throwIfAborted()
  await delay(ms, undefined, { signal })
}
