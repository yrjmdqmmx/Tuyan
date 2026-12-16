import sharp from 'sharp'
import { readV3Source, type V3Box, type V3Case, type V3Finding } from '@paperbanana/benchmark-core'
import { auditPaletteColorblind, oklabDeltaE } from '../../../../packages/api/src/colorblind.mjs'

function boxSad(a: Buffer, b: Buffer, w: number, h: number, boxes: V3Box[], dx: number, dy: number) {
  let sad = 0,
    cnt = 0
  for (const box of boxes) {
    const [x, y, width, height] = box.map((n, i) => Math.round(n * (i % 2 ? h : w)))
    const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 2500)))
    for (let i = y; i < y + height; i += step) {
      const ib = Math.max(0, Math.min(h - 1, i + dy))
      for (let j = x; j < x + width; j += step) {
        const jb = Math.max(0, Math.min(w - 1, j + dx))
        const pa = (i * w + j) * 3,
          pb = (ib * w + jb) * 3
        sad += Math.abs(a[pa] - b[pb]) + Math.abs(a[pa + 1] - b[pb + 1]) + Math.abs(a[pa + 2] - b[pb + 2])
        cnt++
      }
    }
  }
  return sad / Math.max(1, cnt)
}
function findShift(a: Buffer, b: Buffer, w: number, h: number, boxes: V3Box[], cx: number, cy: number, radius: number) {
  let bx = cx,
    by = cy,
    best = Infinity
  const step = radius > 6 ? 3 : 2
  for (let dy = cy - radius; dy <= cy + radius; dy += step)
    for (let dx = cx - radius; dx <= cx + radius; dx += step) {
      const s = boxSad(a, b, w, h, boxes, dx, dy)
      if (s < best) {
        best = s
        bx = dx
        by = dy
      }
    }
  const rx = bx,
    ry = by
  for (let dy = Math.max(cy - radius, ry - step); dy <= Math.min(cy + radius, ry + step); dy++)
    for (let dx = Math.max(cx - radius, rx - step); dx <= Math.min(cx + radius, rx + step); dx++) {
      const s = boxSad(a, b, w, h, boxes, dx, dy)
      if (s < best) {
        best = s
        bx = dx
        by = dy
      }
    }
  return [bx, by] as const
}
function measure(a: Buffer, b: Buffer, w: number, h: number, box: V3Box, dx = 0, dy = 0) {
  const [x, y, width, height] = box.map((n, i) => Math.round(n * (i % 2 ? h : w)))
  let changed = 0,
    n = 0,
    delta = 0,
    ssim = 0,
    windows = 0
  for (let top = y; top < y + height; top += 12)
    for (let left = x; left < x + width; left += 12) {
      let sumA = 0,
        sumB = 0,
        aa = 0,
        bb = 0,
        ab = 0,
        count = 0
      for (let i = top; i < Math.min(top + 12, y + height); i++) {
        const ib = Math.max(0, Math.min(h - 1, i + dy))
        for (let j = left; j < Math.min(left + 12, x + width); j++) {
          const jb = Math.max(0, Math.min(w - 1, j + dx))
          const pa = (i * w + j) * 3,
            pb = (ib * w + jb) * 3
          const u = 0.2126 * a[pa] + 0.7152 * a[pa + 1] + 0.0722 * a[pa + 2],
            v = 0.2126 * b[pb] + 0.7152 * b[pb + 1] + 0.0722 * b[pb + 2]
          sumA += u
          sumB += v
          aa += u * u
          bb += v * v
          ab += u * v
          count++
          n++
          if (a[pa] === b[pb] && a[pa + 1] === b[pb + 1] && a[pa + 2] === b[pb + 2]) continue
          const d = oklabDeltaE([a[pa], a[pa + 1], a[pa + 2]], [b[pb], b[pb + 1], b[pb + 2]])
          delta += d
          if (d > 6) changed++
        }
      }
      const m = sumA / count,
        k = sumB / count,
        c1 = 2.55 ** 2,
        c2 = 7.65 ** 2
      ssim +=
        ((2 * m * k + c1) * (2 * (ab / count - m * k) + c2)) /
        ((m * m + k * k + c1) * (aa / count - m * m + bb / count - k * k + c2))
      windows++
    }
  return { changed: changed / n, deltaE: delta / n, ssim: ssim / windows }
}
function palette(rgb: Buffer) {
  const counts = new Map<string, number>()
  for (let i = 0; i < rgb.length; i += 39) {
    const color = '#' + rgb.toString('hex', i, i + 3)
    counts.set(color, (counts.get(color) ?? 0) + 1)
  }
  return auditPaletteColorblind(
    [...counts]
      .filter(([key]) => key.length === 7)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24)
      .map(([key]) => key)
  )
}
export async function evaluateV3Image(task: V3Case, bytes: Buffer) {
  const image = sharp(bytes, { limitInputPixels: 24000000 })
  const meta = await image.metadata()
  if (!['png', 'jpeg', 'webp'].includes(meta.format) || (meta.pages && meta.pages > 1)) throw Error('V3_RASTER')
  const {
    data: png,
    info: { width, height },
  } = await image
    .rotate()
    .flatten({ background: 'white' })
    .toColourspace('srgb')
    .png()
    .toBuffer({ resolveWithObject: true })
  const [x, y] = task.aspectRatio.split(':').map(Number)
  const ratioError = Math.abs(width / height / (x / y) - 1)
  const dpi = (width * 25.4) / 89
  const colors = palette(await sharp(png).removeAlpha().raw().toBuffer())
  const facts: Record<string, unknown> = { width, height, dpi, widthMm: 89, ratioError, colorblind: colors }
  const findings: V3Finding[] = []
  if (ratioError > 0.05)
    findings.push({
      code: 'execution_or_format_failure',
      anchor: 'canvas',
      evidence: `${width}x${height} vs ${task.aspectRatio}`,
    })
  let score = 10 - 2 * Number(ratioError > 0.01) - 2 * Number(dpi < 300) - Number(colors.status === 'fail')
  if (task.source) {
    const ref = readV3Source(task.source)
    const rgb = (bytes: Buffer) =>
      sharp(bytes).resize(ref.width, ref.height, { fit: 'fill' }).removeAlpha().raw().toBuffer()
    const [a, b] = await Promise.all([rgb(ref.png), rgb(png)])
    const masks = ref.tasks[task.id]
    const [gx, gy] = findShift(a, b, ref.width, ref.height, masks.protectedRegions, 0, 0, 10)
    facts.alignment = { dx: gx, dy: gy }
    const compare = (boxes: V3Box[]) =>
      boxes.map((box) => {
        const [dx, dy] = findShift(a, b, ref.width, ref.height, [box], gx, gy, 6)
        return measure(a, b, ref.width, ref.height, box, dx, dy)
      })
    const target = compare(masks.targetRegions),
      transition = compare(masks.transitionRegions),
      protectedRegions = compare(masks.protectedRegions),
      background = compare(masks.backgroundRegions)
    facts.regions = { target, transition, protectedRegions, background }
    target.forEach((v, i) => {
      if (v.changed < 0.002 || v.deltaE < 0.12)
        findings.push({
          code: 'edit_target_or_preservation_failure',
          anchor: `target-${i}`,
          evidence: `target[${i}] changed ${v.changed.toFixed(5)}, ΔE ${v.deltaE.toFixed(3)}`,
        })
    })
    protectedRegions.forEach((v, i) => {
      if (v.ssim < 0.8 || v.deltaE > 5)
        findings.push({
          code: 'edit_target_or_preservation_failure',
          anchor: `protected-${i}`,
          evidence: `protected[${i}] SSIM ${v.ssim.toFixed(4)}, ΔE ${v.deltaE.toFixed(3)}`,
        })
    })
    score -=
      2 * Number(protectedRegions.some((v) => v.ssim < 0.96)) +
      Number(transition.some((v) => v.changed > 0.25)) +
      Number(background.some((v) => v.deltaE > 2))
  }
  return { png, objective: { facts, score: findings.length ? 0 : score, findings } }
}
