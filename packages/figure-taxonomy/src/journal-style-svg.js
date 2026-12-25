import { getJournalStyleCard } from './journal-style-cards.js'

// All drawing coordinates and text are local constants or synthetic series.
// Resolve the card by ID so even a deserialized card cannot inject XML or CSS.
const ink = '#25303B'
const muted = '#596776'
const rule = '#CFD7DD'
const n = x => Math.round(x * 100) / 100
const series = (count, point) => Array.from({ length: count }, (_, i) => point(i / (count - 1), i))
const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join('')
const text = (x, y, label, size = 11, anchor = 'middle', weight = 400, color = ink) =>
  `<text x="${n(x)}" y="${n(y)}" font-size="${size}" text-anchor="${anchor}" font-weight="${weight}" fill="${color}">${label}</text>`
const rect = (x, y, w, h, fill, stroke = 'none') =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}" stroke="${stroke}"/>`
const circle = (x, y, color, radius = 3) =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="${radius}" fill="${color}"/>`
const path = (d, stroke = ink, width = 1, dash = '', fill = 'none') =>
  `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"${dash ? ' stroke-dasharray="' + dash + '"' : ''}/>`
const line = (x, y, x2, y2, ...paint) => path(`M${n(x)} ${n(y)}L${n(x2)} ${n(y2)}`, ...paint)
const plot = (points, ...paint) => path('M' + points.map(([x, y]) => n(x) + ' ' + n(y)).join('L'), ...paint)
const band = (points, fill, radius) => plot([
  ...points.map(([x,y], i) => [x, y - radius(i)]),
  ...points.map(([x,y], i) => [x, y + radius(i)]).reverse(),
], 'none', 0, '', fill)

function axis(x, y, w, h, xs, ys, grid = false) {
  const bottom = y + h
  return (grid ? rect(x, y, w, h, 'none', ink) : path(`M${x} ${y}v${h}h${w}`)) +
    xs.map((label, i) => {
      const xx = x + w * i / (xs.length - 1)
      return (grid ? line(xx, y, xx, bottom, rule, 0.8, '3 3') : '') +
        line(xx, bottom, xx, bottom + 4) + text(xx, bottom + 16, label, 10)
    }).join('') +
    ys.map((label, i) => {
      const yy = bottom - h * i / (ys.length - 1)
      return (grid ? line(x, yy, x + w, yy, rule, 0.8, '3 3') : '') +
        line(x - 4, yy, x, yy) + text(x - 7, yy + 3, label, 10, 'end')
    }).join('')
}
function panel(x, letter, title) {
  return text(x, 24, letter, 16, 'start', 700) + text(x + 25, 24, title, 12, 'start', 600)
}
const legend = (x, y, color, label) => circle(x, y - 3, color, 3.5) + text(x + 8, y, label, 10, 'start')
const scale = (x, y, w, colors) => colors.map((color, i) => rect(x + i * w / colors.length, y, w / colors.length + 0.15, 8, color)).join('')
const groups = ['Ctrl', 'Low', 'High']
const unitTicks = [0, '0.5', 1]

function assay({ categoricalColors: colors, softFillColors: soft }) {
  return panel(12, 'a', 'Activity') + panel(218, 'b', 'Response') +
    axis(42, 43, 152, 136, [], unitTicks) + axis(250, 43, 150, 136, [0, 2, 4, 6], unitTicks) +
    text(325, 212, 'Time (h)') + repeat(3, i => {
      const x = 70 + 48 * i, y = 136 - 29 * i
      const curve = series(49, t => [250 + 150 * t, 170 - (40 + 39 * i) * (1 - Math.exp(-4 * t))])
      return rect(x - 15, y, 30, 179 - y, soft[i], colors[i]) + text(x, 195, groups[i], 10) +
        repeat(11, j => circle(x + 10 * Math.sin(j * 2.4), y + 17 * Math.sin(j * 1.7 + i), colors[i], 2.5)) +
        line(x - 16, y, x + 16, y, colors[i], 2) + plot(curve, colors[i], 2) +
        curve.filter((_, j) => j % 8 === 0).map(([cx, cy]) => circle(cx, cy, colors[i])).join('') +
        legend(42 + i * 57, 217, colors[i], groups[i])
    })
}

function distribution({ categoricalColors: colors, softFillColors: soft }) {
  return panel(12, 'A', 'Signal') + panel(218, 'B', 'Endpoint') +
    axis(42, 43, 152, 136, [0, 3, 6, 9], unitTicks) + text(118, 213, 'Time (s)') +
    axis(250, 43, 150, 136, [], unitTicks) + repeat(3, i => {
      const x = 278 + 47 * i, y = 72 + i * 36
      const points = series(10, (t, j) => [42 + 152 * t, 162 - (162 - y) * t + 7 * Math.sin(j * 1.4 + i)])
      const half = series(33, t => [14 * Math.sin(Math.PI * t) ** 2 * (1 + 0.22 * Math.cos(9 * t + i)), y - 27 + 54 * t])
      return plot(points, colors[i], 2) + points.map(([cx, cy]) => circle(cx, cy, colors[i], 2.6)).join('') +
        plot([...half.map(([w, cy]) => [x + w, cy]), ...half.reverse().map(([w, cy]) => [x - w, cy])], colors[i], 1.4, '', soft[i]) +
        line(x, y - 10, x, y + 10, colors[i], 4) + circle(x, y, '#FFFFFF', 2) + legend(x - 13, 198, colors[i], groups[i])
    })
}

function pathway({ categoricalColors: colors, softFillColors: soft, sequentialColors: seq }) {
  return panel(12, 'A', 'Activity') + panel(218, 'B', 'Expression') +
    axis(42, 40, 149, 98, [], unitTicks) + repeat(3, i => {
      const x = 57 + 49 * i
      return repeat(2, j => {
        const h = 27 + 16 * i + 20 * j + 8 * Math.sin(i * 4 + j)
        return rect(x + j * 15, 138 - h, 12, h, colors[j]) + line(x + 6 + 15 * j, 133 - h, x + 6 + 15 * j, 143 - h)
      }) + text(x + 13, 152, groups[i], 10)
    }) + legend(101, 23, colors[0], 'WT') + legend(146, 23, colors[1], 'KO') +
    repeat(8, i => repeat(12, j => rect(244 + j * 13, 40 + i * 12, 12, 11, seq[Math.round(4 + 4 * Math.sin(i * 3 + j * 0.6))]))) +
    scale(280, 143, 83, seq) + text(273, 151, '0', 9) + text(370, 151, '1', 9) +
    text(12, 194, 'C', 16, 'start', 700) +
    ['Ligand', 'Receptor', 'Kinase', 'Target'].map((name, i) => {
      const x = 41 + 96 * i
      return (i ? path(`M${x - 24} 189h20m-5 -4l5 4-5 4`, ink, 1.4) : '') +
        rect(x, 174, 69, 30, soft[i], colors[i]) + text(x + 34.5, 193, name)
    }).join('')
}

function resonance({ categoricalColors: [blue, , red] }) {
  const w = 342, h = 149
  const amplitude = t => 61 * Math.exp(-3.3 * t)
  return rect(52, 30, w, h, 'none', ink) + text(52, 19, 'x / x₀', 12) +
    repeat(41, i => {
      const x = 52 + w * i / 40, d = i % 5 ? 3 : 6
      return line(x, 30, x, 30 + d) + line(x, 179, x, 179 - d) + (i % 10 ? '' : text(x, 194, i / 2))
    }) + repeat(21, i => {
      const y = 104.5 + (i - 10) * 6.1, d = i % 5 ? 3 : 6
      return line(52, y, 52 + d, y) + line(394, y, 394 - d, y) + (i % 5 ? '' : text(44, y + 4, 1 - i / 10, 11, 'end'))
    }) + text(223, 213, 'Time (ms)', 12) + text(91, 49, '(a)', 13, 'start') +
    line(52, 104.5, 394, 104.5, rule) +
    [-1, 1].map(sign => plot(series(60, t => [52 + w * t, 104.5 + sign * amplitude(t)]), red, 1.4, '5 3')).join('') +
    plot(series(361, t => [52 + w * t, 104.5 + amplitude(t) * Math.sin(48 * t)]), blue, 2) +
    rect(284, 37, 102, 56, '#FFFFFF', ink) + line(335, 41, 335, 89, rule) + line(288, 65, 382, 65, rule) +
    text(298, 51, '(b)', 11) + text(377, 78, 'x', 10) + text(326, 48, 'v', 10) +
    plot(series(200, t => [335 + 38 * Math.exp(-3 * t) * Math.sin(30 * t), 65 - 23 * Math.exp(-3 * t) * Math.cos(30 * t)]), blue, 1.5)
}

function marker(x, y, i, color) {
  if (!i) return circle(x, y, color)
  if (i === 1) return rect(x - 3, y - 3, 6, 6, color)
  return path(`M${n(x)} ${n(y - 4)}l4 7h-8Z`, 'none', 0, '', color)
}

function benchmarks({ categoricalColors: colors, softFillColors: soft }, architecture) {
  const w = architecture ? 213 : 152
  const labels = architecture ? ['Small', 'Base', 'Large'] : ['Method I', 'Method II', 'Method III']
  return labels.map((label, i) => marker(68 + 90 * i, 20, i, colors[i]) + text(76 + 90 * i, 24, label, 10, 'start')).join('') +
    text(372, 24, '±1 SD', 10) + repeat(architecture ? 1 : 2, side => {
      const x = 42 + side * 205
      return axis(x, 51, w, 123, [0, 25, 50, 75, 100], unitTicks, true) +
        repeat(3, i => {
          const points = series(9, t => [x + w * t, (side ? 63 : 164) + (side ? 1 : -1) * (96 - i * 24) * (1 - Math.exp(-3.7 * t))])
          return band(points, soft[i], j => 5 + Math.cos(j)) + plot(points, colors[i], 1.8, ['', '6 3', '2 3'][i]) +
            points.map(([cx, cy]) => marker(cx, cy, i, colors[i])).join('')
        }) + text(x + w / 2, 210, architecture ? 'Compute (GFLOPs)' : side ? '(b) Error vs. epoch' : '(a) Accuracy vs. epoch')
    }) + (architecture ? text(42, 44, 'Accuracy', 10, 'start') + ['Tokens', 'Attention', 'MLP', 'Output'].map((label, i) => {
      const y = 40 + i * 40
      return (i ? path(`M340 ${y - 14}v13m-4 -5l4 5 4-5`) : '') +
        rect(297, y, 86, 25, soft[i % 3], colors[i % 3]) + text(340, y + 16, label)
    }).join('') + path('M383 53h14v80h-13m5-4-5 4 5 4', ink, 1.3) : '')
}

function spectra({ categoricalColors: [teal, orange] }) {
  const peak = (x, center, spread) => Math.exp(-(((x - center) / spread) ** 2))
  return panel(12, 'A', 'Absorbance') + panel(218, 'B', 'Energy (kJ/mol)') +
    axis(42, 43, 152, 136, [300, 400, 500, 600], unitTicks) + axis(250, 43, 150, 136, [], [-20, 0, 20, 40]) +
    text(118, 211, 'Wavelength (nm)') + text(325, 211, 'Reaction coordinate') +
    line(42, 168, 194, 168, muted, 1, '3 3') +
    plot(series(201, t => [42 + t * 152, 168 - 42 * peak(t, 0.2, 0.045) - 110 * peak(t, 0.46, 0.07) - 69 * peak(t, 0.74, 0.09)]), teal, 2) +
    path('M254 134h16C284 134 286 62 302 62S318 114 330 114S343 85 352 85S367 159 382 159h15', orange, 2) +
    path('M254 134h16M322 114h16M382 159h15', ink, 2) +
    text(263, 125, 'R') + text(302, 53, 'TS₁') + text(330, 129, 'I') + text(352, 76, 'TS₂') + text(390, 150, 'P')
}

function regression({ categoricalColors: colors, softFillColors: soft }) {
  return repeat(2, i => {
    const x = 42 + 206 * i
    const fit = t => [x + t * 150, 152 - (87 - 26 * i) * t]
    return panel(x - 30, i ? 'B' : 'A', i ? 'Cohort II' : 'Cohort I') +
      axis(x, 43, 150, 136, [0, 5, 10], unitTicks) + text(x + 75, 211, 'Exposure (h)') +
      band(series(41, fit), soft[i], j => 7 + (j - 20) ** 2 / 40) +
      plot([fit(0), fit(1)], colors[i], 2) + repeat(32, j => {
        const [cx, cy] = fit((j + 1) / 33)
        return circle(cx, cy + 15 * Math.sin(j * 1.74 + i) + 7 * Math.cos(j * 0.39), colors[i], 2.5)
      }) + rect(x + 77, 15, 16, 10, soft[i], colors[i]) + text(x + 98, 24, '95% CI', 10, 'start')
  })
}

function forest({ categoricalColors: [blue, red], softFillColors: soft }) {
  const x = ratio => 246 + 65 * Math.log2(ratio)
  const rows = [
    ['Group I', 132, 0.76, 0.55, 1.05], ['Group II', 164, 0.84, 0.64, 1.1],
    ['Group III', 103, 1.12, 0.81, 1.55], ['Group IV', 187, 0.68, 0.54, 0.86],
    ['Overall', 586, 0.82, 0.71, 0.95],
  ]
  return text(14, 25, 'Subgroup', 11, 'start', 700) + text(126, 25, 'At risk', 11, 'middle', 700) +
    text(246, 25, 'Hazard ratio', 11, 'middle', 700) + text(367, 25, '95% CI', 11, 'middle', 700) +
    line(14, 35, 406, 35) + rect(14, 145, 392, 27, soft[0]) + line(246, 36, 246, 180, muted, 1.2, '4 3') +
    rows.map(([label, count, hr, lo, hi], i) => {
      const y = 54 + 26 * i
      return text(14, y + 4, label, 11, 'start', i === 4 ? 700 : 400) + text(126, y + 4, count) +
        text(367, y + 4, lo.toFixed(2) + '–' + hi.toFixed(2), 10) +
        (i === 4 ? plot([[x(lo), y], [x(hr), y - 7], [x(hi), y], [x(hr), y + 7], [x(lo), y]], red, 1, '', red) :
          line(x(lo), y, x(hi), y, blue, 1.5) + line(x(lo), y - 4, x(lo), y + 4, blue) +
          line(x(hi), y - 4, x(hi), y + 4, blue) + rect(x(hr) - 4, y - 4, 8, 8, blue))
    }).join('') + line(181, 180, 311, 180) +
    [0.5, 1, 2].map(hr => line(x(hr), 180, x(hr), 184) + text(x(hr), 197, hr)).join('') +
    text(246, 213, 'Hazard ratio (log scale)', 10)
}

function survival({ categoricalColors: colors }) {
  const curves = [[1, 0.95, 0.92, 0.89, 0.86, 0.84, 0.81, 0.79, 0.76], [1, 0.91, 0.86, 0.8, 0.76, 0.69, 0.62, 0.6, 0.55]]
  const counts = [[120, 107, 96, 83, 71], [120, 97, 81, 62, 50]]
  const steps = (i, x, y, dx, dy, intervals) => {
    const points = [[x, y]]
    for (let j = 1; j <= intervals; j++) {
      points.push([x + dx * j, points.at(-1)[1]], [x + dx * j, y + dy * (1 - curves[i][j])])
    }
    return plot(points, colors[i], 2, i ? '6 3' : '')
  }
  return text(14, 20, 'Survival probability', 12, 'start', 600) +
    axis(80, 32, 312, 110, [0, 6, 12, 18, 24], unitTicks) + text(236, 172, 'Months', 10) +
    rect(101, 78, 119, 55, '#FFFFFF', muted) + text(111, 92, '0–6 mo', 9, 'start') +
    line(14, 180, 403, 180, rule) + text(14, 193, 'At risk', 10, 'start', 700) +
    repeat(2, i => steps(i, 80, 32, 39, 110, 8) + steps(i, 110, 98, 50, 189, 2) +
      legend(272 + 69 * i, 20, colors[i], i ? 'Control' : 'Study') + legend(20, 207 + 14 * i, colors[i], i ? 'Control' : 'Study') +
      counts[i].map((count, j) => text(80 + 78 * j, 207 + 14 * i, count, 10)).join(''))
}

function matrix({ categoricalColors: colors, softFillColors: soft, divergingColors: ramp }) {
  return panel(12, 'a', 'Benchmark') + panel(218, 'b', 'Correlation') +
    axis(44, 40, 144, 138, unitTicks, []) + text(116, 211, 'Score') +
    repeat(6, i => {
      const y = 51 + 23 * i, w = 128 - i * 13
      const label = 'ABCDEF'[i]
      return text(31, y + 4, label) + rect(45, y - 5, w, 10, soft[i]) + circle(45 + w, y, colors[i], 4) +
        text(247, y + 4, label) + text(271 + 23 * i, 191, label) +
        repeat(6, j => rect(260 + 23 * j, y - 11, 22, 22, ramp[4 + Math.round(4 * Math.cos((i - j) * 0.96))]))
    }) + scale(260, 199, 137, ramp) + line(328.5, 197, 328.5, 209) +
    text(260, 219, '−1', 10) + text(328.5, 219, 0, 10) + text(397, 219, 1, 10)
}

function device({ categoricalColors: colors, softFillColors: soft }) {
  return panel(12, 'A', 'Device stack') + panel(218, 'B', 'Retention (%)') +
    repeat(4, i => {
      const y = 163 - i * 35
      return path(`M16 ${y}l30 -17h82l-30 17Z`, ink, 0.8, '', soft[i]) +
        path(`M16 ${y}h82l30 -17v9l-30 17H16Z`, ink, 0.8, '', colors[i]) +
        line(98, y, 98, y + 9, ink, 0.8) + line(105, y - 5, 138, y - 5, muted) +
        text(142, y - 2, ['Substrate', 'Contact', 'Active', 'Cap'][i], 10, 'start')
    }) + axis(253, 43, 144, 136, [0, 250, 500], [70, 80, 90, 100]) + text(325, 212, 'Cycle number') +
    plot(series(101, t => [253 + 144 * t, 46 + 24 * (1 - Math.exp(-10 * t)) + 35 * t + 3 * Math.sin(t * 83)]), colors[2], 2.4) +
    repeat(11, i => circle(253 + 14.4 * i, 46 + 24 * (1 - Math.exp(-i)) + 3.5 * i + 3 * Math.sin(i * 8.3), ink, 2.4))
}

const renderers = {
  'multi-panel-assay': assay, 'dual-trend-dist': distribution, 'pathway-heatmap': pathway,
  'physics-inset': resonance, 'ieee-curves': p => benchmarks(p, false), 'spectra-energy': spectra,
  'pnas-ribbon': regression, 'forest-clinical': forest, 'km-survival': survival,
  'cvd-diverging-matrix': matrix, 'device-cycle': device, 'ml-pareto': p => benchmarks(p, true),
}

export function renderJournalStyleSpecimenSvg(card, options = {}) {
  const known = getJournalStyleCard(card?.id)
  if (!known) throw new RangeError('Unknown journal style card')
  const { archetype, captionEn, captionZh } = known.specimen
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 240">' +
    '<title>' + (options.language === 'zh' ? captionZh : captionEn) + ' · Synthetic specimen</title>' +
    rect(0, 0, 420, 240, '#FFFFFF') + '<g font-family="Noto Sans, Arial, Helvetica, sans-serif" stroke-linejoin="round">' +
    renderers[archetype](known.palette) + text(410, 233, 'Synthetic specimen', 8, 'end', 400, muted) + '</g></svg>'
}
