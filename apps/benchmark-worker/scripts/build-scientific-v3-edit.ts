// Run from benchmark-worker with node --import tsx scripts/build-scientific-v3-edit.ts
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Resvg, initWasm } from '@resvg/resvg-wasm'
await initWasm(readFileSync(createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')))
const fontBuffers = [
  'NotoSans-Regular.ttf',
  'NotoSans-Bold.ttf',
  'NotoSansCJKsc-Regular.otf',
  'NotoSansCJKsc-Bold.otf',
].map((name) =>
  readFileSync(new URL('../../../apps/paperbanana-api/assets/svg-review/fonts/' + name, import.meta.url))
)
const ink = '#183444',
  teal = '#007E83',
  blue = '#28639B',
  orange = '#C35021',
  pale = '#E4F4F2'
const rect = (x: number, y: number, w: number, h: number, fill: string, rx = 0, stroke = 'none') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`
const t = (x: number, y: number, s: string, size = 34, color = ink, bold = false, anchor = 'middle') =>
  `<text x="${x}" y="${y}" font-size="${size}" font-weight="${bold ? 700 : 400}" fill="${color}" text-anchor="${anchor}">${s}</text>`
const line = (d: string, stroke = ink, width = 5, attrs = '') =>
  `<path d="${d}" stroke="${stroke}" stroke-width="${width}" fill="none" ${attrs}/>`
const arrow = (d: string, dashed = false) =>
  line(d, ink, 6, `marker-end="url(#tip)" ${dashed ? 'stroke-dasharray="16 12"' : ''}`)
const circle = (x: number, y: number, r: number, fill: string) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
const series = (n: number, make: (i: number) => string) => Array.from({ length: n }, (_, i) => make(i)).join('\n')
const heading = (title: string, sub: string) =>
  t(90, 94, title, 50, ink, true, 'start') + t(92, 153, sub, 30, blue, false, 'start')
type Box = [number, number, number, number]
function generate(
  id: string,
  width: number,
  height: number,
  body: string,
  jobs: [string, Box[], Box[]][],
  bg: Box[]
) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Noto Sans, Noto Sans CJK SC, Liberation Sans, Arial, DejaVu Sans, sans-serif">
 <defs><marker id="tip" orient="auto" refX="8" refY="4" markerWidth="8" markerHeight="8" viewBox="0 0 8 8"><path d="M0 0L8 4L0 8Z" fill="${ink}"/></marker></defs>
 ${rect(0, 0, width, height, 'white')}${body}
</svg>`
  const renderer = new Resvg(svg, { font: { fontBuffers, defaultFontFamily: 'Noto Sans' } })
  const image = renderer.render(),
    png = Buffer.from(image.asPng())
  image.free()
  renderer.free()
  const normalize = ([x, y, w, h]: Box) => [x / width, y / height, w / width, h / height]
  const entries = jobs.map(([task, target, protectedBoxes]) => {
    const rings = target.flatMap(([x, y, w, h]): Box[] => [
      [x - 10, y - 10, w + 20, 10],
      [x - 10, y + h, w + 20, 10],
      [x - 10, y, 10, h],
      [x + w, y, 10, h],
    ])
    return [
      task,
      {
        targetRegions: target.map(normalize),
        transitionRegions: rings.map(normalize),
        protectedRegions: protectedBoxes.map(normalize),
        backgroundRegions: bg.map(normalize),
      },
    ]
  })
  const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
  const file = (ext: string) =>
    new URL(`../../../packages/benchmark-core/assets/scientific-v3-edit-${id}.${ext}`, import.meta.url)
  writeFileSync(file('svg'), svg)
  writeFileSync(file('png'), png)
  writeFileSync(
    file('masks.json'),
    JSON.stringify(
      { width, height, sourceHash: hash(png), svgHash: hash(svg), tasks: Object.fromEntries(entries) },
      null,
      2
    ) + '\n'
  )
}
generate(
  'a',
  2048,
  1152,
  heading('Growth factor signalling', 'Receptor activation and nuclear response') +
    rect(72, 207, 1904, 210, '#F0F7FA', 25) +
    t(112, 280, 'Extracellular space', 33, blue, false, 'start') +
    series(51, (i) => {
      let x = 102 + i * 37
      return (
        line(`M${x} 421v26 M${x} 492v-26`, '#8AAEBA', 9) +
        circle(x, 412, 14, '#5896AB') +
        circle(x, 500, 14, '#5896AB')
      )
    }) +
    t(110, 576, 'Cytoplasm', 33, blue, false, 'start') +
    rect(486, 336, 45, 238, teal, 22) +
    rect(561, 336, 45, 238, teal, 22) +
    line('M508 363 Q547 418 584 363', teal, 25) +
    circle(546, 271, 43, orange) +
    t(623, 283, 'EGF', 36, orange, true, 'start') +
    arrow('M546 321V367') +
    t(648, 387, 'EGFR', 36, teal, true, 'start') +
    line('M508 550L546 582L584 550', teal, 12) +
    arrow('M546 580V712') +
    rect(416, 715, 260, 106, pale, 53, teal) +
    t(546, 781, 'RAS–GTP', 35, teal, true) +
    arrow('M680 768H810') +
    rect(812, 715, 230, 106, pale, 53, teal) +
    t(927, 781, 'pMEK', 36, teal, true) +
    arrow('M1046 768H1172') +
    t(1108, 721, 'ATP', 27) +
    rect(1176, 715, 224, 106, pale, 53, teal) +
    t(1288, 781, 'pERK', 36, teal, true) +
    rect(800, 943, 254, 95, '#FFF0E6', 18, orange) +
    t(927, 1003, 'Inhibitor', 34, orange, true) +
    line('M927 941V850M892 850H962', orange, 9) +
    rect(1495, 563, 478, 520, '#EEF1FA', 140, blue) +
    t(1734, 643, 'Nucleus', 37, blue, true) +
    arrow('M1404 768H1620') +
    rect(1624, 716, 222, 102, 'white', 50, blue) +
    t(1735, 781, 'ELK1', 36, blue, true) +
    arrow('M1735 822V898') +
    line('M1570 919q41 -42 82 0t82 0t82 0t82 0', blue, 8) +
    line('M1570 919q41 42 82 0t82 0t82 0t82 0', teal, 8) +
    t(1734, 1011, 'Transcription', 32, ink, true),
  [
    [
      'e01',
      [[1207, 736, 162, 66]],
      [
        [396, 707, 672, 117],
        [1492, 560, 485, 525],
        [474, 222, 285, 362],
      ],
    ],
    [
      'e02',
      [[883, 839, 88, 104]],
      [
        [400, 708, 1002, 117],
        [1492, 560, 485, 525],
        [790, 955, 274, 86],
      ],
    ],
  ],
  [
    [80, 889, 290, 152],
    [1064, 260, 500, 98],
  ]
)

const moduleBox = (x: number, y: number, w: number, zh: string, en: string, color: string) =>
  rect(x, y, w, 154, color, 20) +
  t(x + w / 2, y + 68, zh, 36, 'white', true) +
  t(x + w / 2, y + 119, en, 29, 'white')
generate(
  'b',
  2048,
  1152,
  heading('双流表征学习', 'Dual-stream representation learning') +
    rect(65, 211, 1918, 656, '#F4F7FA', 26) +
    moduleBox(113, 299, 300, '图像', 'Image', ink) +
    moduleBox(113, 610, 300, '文本', 'Text', ink) +
    moduleBox(540, 299, 390, '视觉编码器', 'Vision encoder', blue) +
    moduleBox(540, 610, 390, '文本编码器', 'Text encoder', blue) +
    arrow('M414 376H535') +
    arrow('M414 687H535', true) +
    arrow('M931 376H1050V488H1156') +
    arrow('M931 687H1050V596H1156', true) +
    moduleBox(1161, 465, 332, '特征融合', 'Feature fusion', teal) +
    arrow('M1495 542H1622') +
    moduleBox(1627, 465, 309, '分类头', 'Classifier', ink) +
    line('M92 933H1956', '#CEDCE4', 3) +
    rect(112, 1003, 54, 35, blue, 6) +
    t(188, 1033, '编码器  Encoder', 30, ink, false, 'start') +
    rect(556, 1003, 54, 35, teal, 6) +
    t(632, 1033, '融合  Fusion', 30, ink, false, 'start') +
    arrow('M1000 1021H1090') +
    t(1113, 1033, '视觉流  Vision', 30, ink, false, 'start') +
    arrow('M1497 1021H1587', true) +
    t(1610, 1033, '文本流  Text', 30, ink, false, 'start'),
  [
    [
      'e03',
      [[1187, 546, 282, 58]],
      [
        [108, 282, 836, 501],
        [1610, 451, 341, 181],
        [106, 986, 1784, 70],
      ],
    ],
    [
      'e04',
      [[545, 990, 76, 61]],
      [
        [110, 292, 835, 475],
        [1152, 456, 790, 174],
        [645, 985, 1244, 66],
      ],
    ],
  ],
  [
    [1180, 270, 650, 115],
    [185, 501, 643, 65],
  ]
)

const legend = (x: number, y: number) =>
  rect(x, y, 42, 32, blue) +
  t(x + 60, y + 29, 'Control', 32, ink, false, 'start') +
  rect(x + 250, y, 42, 32, orange) +
  t(x + 310, y + 29, 'Treated', 32, ink, false, 'start')
const values = [
  [32, 51],
  [42, 61],
  [54, 76],
  [65, 81],
]
// Small protected windows prevent a damaged interval from being averaged away
// across the entire plotting area.
const intervals = values.flatMap((row, i) =>
  row.map((v, j): Box => [391 + i * 304 - 53 + j * 106 - 27, 1000 - 7 * v - 38, 54, 76])
)
generate(
  'c',
  1600,
  1200,
  heading('Response by time point', 'Mean ± standard error   /   n = 12 per group') +
    legend(962, 78) +
    legend(962, 184) +
    series(
      6,
      (i) =>
        line(`M215 ${1000 - 140 * i}H1500`, '#D6E1E7', 3) +
        t(180, 1012 - 140 * i, String(i * 20), 33, ink, false, 'end')
    ) +
    line('M215 289V1000H1500', ink, 5) +
    `<g transform="translate(82 650) rotate(-90)">${t(0, 0, 'Response (%)', 38, ink, true)}</g>` +
    series(4, (i) => {
      const x = 391 + i * 304
      return (
        t(x, 1055, String(6 * (i + 1)), 36) +
        series(2, (j) => {
          const cx = x - 53 + j * 106,
            y = 1000 - 7 * values[i][j],
            e = 21 + i * 3 + j * 3
          return (
            rect(cx - 45, y, 90, 1000 - y, j ? orange : blue) +
            line(`M${cx} ${y - e}v${2 * e}m-19 0h38M${cx - 19} ${y - e}h38`, ink, 5)
          )
        })
      )
    }) +
    t(860, 1143, 'Time (h)', 39, ink, true) +
    line('M949 389V363H1200V389', ink, 5) +
    t(1075, 345, '**', 43, ink, true),
  [
    ['e05', [[44, 440, 98, 414]], [[152, 277, 1368, 804], [954, 61, 496, 167], ...intervals]],
    [
      'e06',
      [
        [940, 162, 511, 82],
        [911, 303, 303, 103],
      ],
      [[216, 417, 1274, 662], [950, 61, 498, 68], [43, 458, 96, 397], ...intervals],
    ],
  ],
  [
    [265, 349, 530, 211],
    [344, 178, 450, 70],
  ]
)
