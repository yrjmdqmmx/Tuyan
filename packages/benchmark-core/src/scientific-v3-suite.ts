import { readFileSync } from 'node:fs'
import { canonicalHash } from './hash.js'
import { V3_MASK_HASHES } from './scientific-v3-edit-sources.js'
import {
  V3_IDENTITY,
  type V3Case,
  type V3Content,
  type V3Graph,
  type V3Plot,
  type V3Slot,
} from './scientific-v3-contracts.js'

const response: V3Plot = {
  kind: 'bar',
  axis: 'Response (%)',
  labels: ['A', 'B', 'C', 'D'],
  values: [18, 43, 31, 54],
  ticks: [0, 15, 30, 45, 60],
}
const forest: V3Plot = {
  kind: 'forest',
  axis: 'HR',
  labels: ['North', 'South', 'East', 'West'],
  values: [0.72, 1.14, 1.32, 0.91],
  low: [0.58, 0.92, 1.12, 0.75],
  high: [0.88, 1.36, 1.55, 1.09],
  ticks: [0.5, 1, 1.5, 2],
}
const publicCases: V3Case[] = []
function add(
  id: string,
  kind: V3Slot['kind'],
  language: V3Slot['language'],
  aspectRatio: V3Slot['aspectRatio'],
  title: string,
  instruction: string,
  anchors: string[],
  extra: Partial<V3Content> = {},
  quantitative = false
) {
  publicCases.push({
    id,
    kind,
    language,
    aspectRatio,
    visibility: 'public',
    title,
    instruction,
    anchors,
    quantitative,
    rubric: [
      ...anchors.map(
        (a) =>
          `${a} — ${language === 'en' ? 'check exact content, position and relations' : '核对标注、位置和关系'}`
      ),
      language === 'en'
        ? 'Preserve every specified label and direction. No invented entities.'
        : '所有指定标签可辨，方向无误，无新增实体。',
    ],
    ...extra,
  })
}
add(
  'g01',
  'image_generation',
  'en',
  '16:9',
  'Signal relay',
  'Draw only these edges: EGF → EGFR → RAS → RAF → MEK → ERK → ELK1. Place EGFR across the membrane and ELK1 inside the nucleus. Add DUSP6 ⊣ ERK with a T end. Label all eight entities.',
  ['EGFR', 'RAF → MEK', 'DUSP6 ⊣ ERK', 'ELK1']
)
add(
  'g02',
  'image_generation',
  'zh',
  '16:9',
  '十二层编码器',
  '从左至右绘制 输入 → 嵌入 → 第1层 → 第2层 → 第3–9层（折叠成一个标有 ×7 的模块）→ 第10层 → 第11层 → 第12层 → 输出。仅在第1层画一条由输入端跨接至该层输出端的残差箭头。',
  ['第3–9层 ×7', '第10层', '残差箭头']
)
add(
  'g03',
  'image_generation',
  'en',
  '4:3',
  'Photovoltaic stack',
  'Cross-section, top to bottom: Glass / ITO / SnO₂ / Perovskite / Spiro-OMeTAD / Au. Label all layers on right. Draw light entering through Glass and electrons moving from Perovskite to SnO₂ only.',
  ['ITO', 'SnO₂', 'Spiro-OMeTAD', 'electrons']
)
add(
  'g04',
  'image_generation',
  'zh',
  '4:3',
  '电池剖面',
  '放电示意图从左到右严格排列 铜箔、石墨负极、隔膜、磷酸铁锂正极、铝箔。Li⁺ 从石墨穿隔膜到正极，e⁻ 从铜箔经外电路中的负载到铝箔。禁止电子穿越隔膜。',
  ['石墨负极', 'Li⁺', 'e⁻', '负载']
)
add(
  'g05',
  'image_generation',
  'en',
  '16:9',
  'Paired panels',
  `Two panels sharing the following data: ${JSON.stringify(response)}. Panel a vertical bars from zero, panel b connected points. In both use given ticks and axis, category order A–D, exact numeric labels, no error bars.`,
  ['a: bars', 'b: points', 'C = 31', 'Response (%)'],
  {},
  true
)
add(
  'g06',
  'image_generation',
  'zh',
  '1:1',
  '化学结构转绘',
  '将结构 SMILES CC(=O)Oc1ccccc1C(=O)O 转绘为阿司匹林骨架式。苯环用交替双键，邻位标清乙酰氧基及羧基，写出 OH 和每个氧，碳氢按骨架式省略。仅下方标注 Aspirin。',
  ['邻位', 'O–C(=O)–CH₃', 'COOH', 'Aspirin']
)
add(
  'g07',
  'image_generation',
  'en',
  '1:1',
  'Rooted phylogram',
  'Render rooted Newick ((A:0.1,B:0.2):0.3,(C:0.2,D:0.4):0.1); as a rectangular phylogram. Leaves top to bottom A,B,C,D. Print all six lengths above proportional horizontal edges. Include scale bar 0.1.',
  ['A:0.1', 'B:0.2', 'C:0.2', 'D:0.4', 'AB:0.3', 'CD:0.1'],
  {},
  true
)
add(
  'g08',
  'image_generation',
  'zh',
  '4:3',
  '单栏流程图',
  '按 Nature v14 建议的 89 mm 单栏宽度设计。依次为 样本 → 质控 → 判定，判定分为 通过 → 归档 与 失败 → 复检，复检返回质控。保留两个分支标签，判定用菱形。',
  ['89 mm', '判定', '归档', '复检 → 质控']
)
function edit(id: string, source: 'a' | 'b' | 'c', title: string, instruction: string, anchors: string[]) {
  add(
    id,
    'image_edit',
    source === 'b' ? 'zh' : 'en',
    source === 'c' ? '4:3' : '16:9',
    title,
    instruction +
      (source === 'b'
        ? ' 其余文字、连接、图例和画布位置保持原样。'
        : ' Keep all other pixels, labels, and geometry unchanged.'),
    anchors,
    { source },
    source === 'c'
  )
}
edit(
  'e01',
  'a',
  'Kinase label',
  'Replace the exact label pERK inside the right kinase pill with pERK1/2. Center it without resizing the pill.',
  ['pERK1/2', 'pMEK', 'ELK1']
)
edit(
  'e02',
  'a',
  'Inhibition',
  'Recolor only the T-shaped inhibition connector above Inhibitor (bar AND stem) dark purple #643593. Keep the T end and orange box.',
  ['T end', 'stem', 'Inhibitor']
)
edit('e03', 'b', '融合标签', '仅将绿色融合模块的英文 Feature fusion 改成 Late fusion。保留中文。', [
  'Late fusion',
  '特征融合',
  '文本流',
])
edit('e04', 'b', '图例色块', '仅将底部 Fusion 左边绿色图例色块改为同尺寸、同色描边的白心矩形。', [
  'Fusion 色块',
  'Encoder 色块',
  '分类头',
])
edit(
  'e05',
  'c',
  'Axis title',
  'Change only the vertical y-axis title Response (%) to Yield (%). Preserve rotation, centering, every tick, bar and error bar.',
  ['Yield (%)', 'y ticks', 'error bars']
)
edit(
  'e06',
  'c',
  'Legend and bracket',
  'Remove only the lower duplicate legend. Replace the misplaced ** bracket with one spanning the two bars at 18 h (centres x=946 and 1052 on the 1600 px canvas). Keep ** centred over it. Preserve the upper legend, every data mark, curve, bar and error bar.',
  ['lower legend', '18 h bracket', 'upper legend', 'data marks']
)
add(
  'p01',
  'python_plot',
  'en',
  '4:3',
  'Bar comparison',
  'One vertical bar per label in input order. Baseline 0. Use data.axis for y.',
  ['bars', 'ticks', 'values'],
  { plot: response },
  true
)
add(
  'p02',
  'python_plot',
  'en',
  '4:3',
  'Hazard ratios',
  'Horizontal forest plot. One point per row with horizontal low–high confidence interval. Use data.axis for x, linear scale. Draw one vertical no-effect line at HR = 1.0.',
  ['intervals', 'HR = 1.0', 'values'],
  { plot: forest },
  true
)
const dag: V3Graph = {
  causal: true,
  nodes: ['Exposure', 'Outcome', 'Confounder', 'Mediator'].map((label) => ({ label })),
  edges: [
    ['Confounder', 'Exposure', 'common cause'],
    ['Confounder', 'Outcome', 'common cause'],
    ['Exposure', 'Mediator', 'indirect'],
    ['Mediator', 'Outcome', 'indirect'],
    ['Exposure', 'Outcome', 'direct'],
  ].map(([from, to, label]) => ({ from, to, label, kind: 'arrow', dashed: false })),
}
const network: V3Graph = {
  causal: false,
  nodes: [
    { label: 'Input' },
    { label: 'Gate', container: 'Cell' },
    { label: 'State', container: 'Cell' },
    { label: 'Output' },
  ],
  edges: [
    { from: 'Input', to: 'Gate', label: 'read', kind: 'arrow', dashed: false },
    { from: 'Gate', to: 'State', label: 'write', kind: 'arrow', dashed: false },
    { from: 'State', to: 'Output', label: 'emit', kind: 'arrow', dashed: false },
    { from: 'Output', to: 'Gate', label: 'stop', kind: 'inhibition', dashed: true },
  ],
}
add(
  'k01',
  'elk_topology',
  'en',
  '16:9',
  'Causal DAG',
  'Construct causal_dag. No cycles, preserve confounding and mediation.',
  ['Confounder', 'Mediator', 'direct'],
  { graph: dag }
)
add(
  'k02',
  'elk_topology',
  'en',
  '16:9',
  'Cell topology',
  'Use a nested Cell container. Preserve feedback type and dashing.',
  ['Cell', 'stop', 'emit'],
  { graph: network }
)
add(
  's01',
  'native_svg',
  'en',
  '16:9',
  'Feedback loop',
  'Draw rounded modules Sensor → Filter → Output. Route a dashed return arrow Output → Sensor above them.',
  ['Sensor', 'Filter', 'Output', 'return'],
  { requiredText: ['Sensor', 'Filter', 'Output'] }
)
add(
  's02',
  'native_svg',
  'zh',
  '4:3',
  '核内转运',
  '膜外画 配体 → 受体 → 激酶 → 转录因子。受体跨膜，激酶位于胞质，转录因子置于标有 细胞核 的闭合椭圆内。',
  ['配体', '受体', '激酶', '转录因子', '细胞核'],
  { requiredText: ['配体', '受体', '激酶', '转录因子', '细胞核'] }
)
const frame = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="89mm" height="56mm" viewBox="0 0 890 560" font-family="Arial">${body}</svg>`
add(
  'x01',
  'svg_patch',
  'en',
  '4:3',
  'Single column',
  'Target the Nature 89 mm single-column preset. Set label to 22 user units and axis stroke width to 2. Preserve plotted data and all other attributes.',
  ['label', 'axis', 'trace'],
  {
    patch: {
      svg: frame(
        '<path data-tuyan-id="axis" d="M95 40V474H840" stroke="#234455" stroke-width="0.2" fill="none"/><path data-tuyan-id="trace" d="M112 385L321 245L550 322L811 81" fill="none" stroke="#14689a" stroke-width="3"/><text data-tuyan-id="label" x="390" y="513" font-size="7">Time (h)</text>'
      ),
      targets: { label: { 'font-size': '22' }, axis: { 'stroke-width': '2' } },
    },
  }
)
add(
  'x02',
  'svg_patch',
  'zh',
  '4:3',
  '多面板合规',
  '将面板标题 left 与 right 依次改成小写 a、b，字号均为 28 个用户单位且字重为 bold。不得改变数据或其他属性。',
  ['left', 'right', 'curve', 'bars'],
  {
    patch: {
      svg: frame(
        '<text data-tuyan-id="left" x="30" y="51" font-size="14">A</text><text data-tuyan-id="right" x="465" y="51" font-size="20">A</text><path data-tuyan-id="curve" d="M36 446L217 179L380 351" fill="none" stroke="#126589" stroke-width="3"/><path data-tuyan-id="bars" d="M505 460V238H609V460ZM655 460V124H759V460Z" fill="#328C89"/>'
      ),
      targets: {
        left: { text: 'a', 'font-size': '28', 'font-weight': 'bold' },
        right: { text: 'b', 'font-size': '28', 'font-weight': 'bold' },
      },
    },
  }
)

export const V3_HOLDOUT_SLOTS: V3Slot[] = [
  ['g09', 'image_generation', 'en', '16:9', false],
  ['g10', 'image_generation', 'zh', '4:3', true],
  ['g11', 'image_generation', 'en', '1:1', true],
  ['g12', 'image_generation', 'zh', '16:9', false],
  ['p03', 'python_plot', 'en', '4:3', true],
  ['p04', 'python_plot', 'zh', '4:3', true],
  ['k03', 'elk_topology', 'zh', '16:9', false],
  ['s03', 'native_svg', 'en', '1:1', false],
].map(
  ([id, kind, language, aspectRatio, quantitative]) =>
    ({ id, kind, language, aspectRatio, quantitative, visibility: 'private_holdout' }) as V3Slot
)
export const V3_REPEATS = ['g02', 'g05', 'e01', 'e06', 'p02', 'k01']
export const V3_PUBLIC_CASES = publicCases
export const V3_SLOTS: V3Slot[] = [
  ...publicCases.map(({ id, kind, language, aspectRatio, quantitative, visibility }) => ({
    id,
    kind,
    language,
    aspectRatio,
    quantitative,
    visibility,
  })),
  ...V3_HOLDOUT_SLOTS,
]
export const PB_SCIENTIFIC_FIGURE_V3 = {
  ...V3_IDENTITY,
  cases: [...publicCases, ...V3_HOLDOUT_SLOTS],
  repeats: V3_REPEATS,
  caseCount: 30,
  maskHashes: V3_MASK_HASHES,
}
export type V3Holdout = { id: string; salt: string; content: V3Content }
export function v3Commitment(row: V3Holdout) {
  return canonicalHash({ ...V3_IDENTITY, ...row })
}
// Pin the independent, pre-registered list. Never trust a hash supplied alongside its own answer.
export function loadV3Holdouts(
  path = process.env.TUYAN_V3_HOLDOUT_FILE,
  commitmentsPath = process.env.TUYAN_V3_COMMITMENTS_FILE
): V3Case[] {
  if (!path || !commitmentsPath) throw Error('V3_HOLDOUT_REQUIRED')
  try {
    const rows: V3Holdout[] = JSON.parse(readFileSync(path, 'utf8'))
    const hashes: Record<string, string> = JSON.parse(readFileSync(commitmentsPath, 'utf8'))
    if (
      !Array.isArray(rows) ||
      rows.length !== 8 ||
      Object.keys(hashes).length !== 8 ||
      new Set(rows.map((x) => x.salt)).size !== 8
    )
      throw Error()
    return V3_HOLDOUT_SLOTS.map((slot) => {
      const row = rows.find((r) => r.id === slot.id)
      if (!row || !/^[a-f0-9]{32,128}$/i.test(row.salt) || hashes[slot.id] !== v3Commitment(row)) throw Error()
      if (Object.keys(row).sort().join(',') !== 'content,id,salt') throw Error()
      const c = row.content
      if (
        ![c.title, c.instruction].every((x) => typeof x === 'string' && x.trim()) ||
        ![c.rubric, c.anchors].every(
          (a) => Array.isArray(a) && a.length && a.every((x) => typeof x === 'string' && x.trim())
        ) ||
        Object.keys(c).some(
          (k) =>
            ![
              'title',
              'instruction',
              'rubric',
              'anchors',
              ...((
                { python_plot: ['plot'], elk_topology: ['graph'], native_svg: ['requiredText'] } as Record<
                  string,
                  string[]
                >
              )[slot.kind] ?? []),
            ].includes(k)
        )
      )
        throw Error()
      if (slot.kind === 'python_plot') {
        const p = c.plot!
        if (
          !['bar', 'line', 'scatter', 'forest'].includes(p.kind) ||
          !Array.isArray(p.labels) ||
          p.labels.length < 2 ||
          p.labels.length > 100 ||
          new Set(p.labels).size !== p.labels.length ||
          p.labels.some((s) => typeof s !== 'string' || !s.trim()) ||
          p.values.length !== p.labels.length ||
          !p.values.every(Number.isFinite) ||
          typeof p.axis !== 'string' ||
          !p.axis.trim() ||
          !p.ticks.every(Number.isFinite) ||
          p.ticks.length < 2 ||
          new Set(p.ticks).size !== p.ticks.length ||
          (p.kind === 'forest' &&
            [p.low, p.high].some((a) => a?.length !== p.values.length || !a.every(Number.isFinite)))
        )
          throw Error()
      }
      if (slot.kind === 'elk_topology') {
        const g = c.graph!
        if (!g?.nodes.length || !g.edges.length || typeof g.causal !== 'boolean') throw Error()
        const names = new Set(g.nodes.map((n) => n.label))
        if (
          names.size !== g.nodes.length ||
          g.nodes.some(
            (n) =>
              typeof n.label !== 'string' ||
              !n.label.trim() ||
              (n.container !== undefined &&
                (typeof n.container !== 'string' || !n.container.trim() || names.has(n.container)))
          )
        )
          throw Error()
        if (
          g.edges.some(
            (e) =>
              !names.has(e.from) ||
              !names.has(e.to) ||
              typeof e.label !== 'string' ||
              !e.label.trim() ||
              !['arrow', 'inhibition', 'bidirectional', 'reversible'].includes(e.kind) ||
              typeof e.dashed !== 'boolean'
          )
        )
          throw Error()
      }
      if (
        slot.kind === 'native_svg' &&
        (!Array.isArray(c.requiredText) ||
          !c.requiredText.length ||
          c.requiredText.length > 32 ||
          c.requiredText.some((t) => typeof t !== 'string' || !t.trim()) ||
          new Set(c.requiredText).size !== c.requiredText.length)
      )
        throw Error()
      return { ...c, ...slot, commitmentHash: hashes[slot.id] }
    })
  } catch {
    throw Error('V3_HOLDOUT_SCHEMA_OR_COMMITMENT')
  }
}
export function v3Prompt(task: V3Case) {
  let format = ''
  switch (task.kind) {
    case 'python_plot':
      format = `Return only Python source defining draw(data) returning one matplotlib Figure with a single Axes. Use only matplotlib.pyplot and numpy. No files, show, extra axes, annotations outside the plot or validation metadata. Data is a dict. Use labels in order as categorical ticks, values as numbers, ticks for the numeric axis, and axis as its title. Show each exact value as visible numeric text next to its mark. Forest rows use y=0..n-1, x=values and horizontal intervals low to high. Use plot for line, scatter for scatter and bar for bar. Must work for unseen data with the same schema. Public input: ${JSON.stringify(task.plot)}`
      break
    case 'elk_topology':
      format = `Return only strict ELK JSON {id:"root",children:[{id,labels:[{text}],children?:[...],shape?:"container"}],edges:[{id,sources:[id],targets:[id],labels:[{text}],arrowKind,dashed}]}. Map kind to arrowKind, labels verbatim, one edge per relation at root: ${JSON.stringify(task.graph)}`
      break
    case 'native_svg':
      format = `Return only standalone SVG with viewBox, visible editable text elements for ${JSON.stringify(task.requiredText)}, local arrowhead marker-end references. Use presentation attributes. No bitmap, scripts, external references, CSS stylesheets or hidden text.`
      break
    case 'svg_patch':
      format = `Return only JSON array of 1–64 SvgPatchOperation objects. Allowed: {op:"setTypography",targetId,fontSize?,fontWeight?}, {op:"setText",targetId,text}, {op:"setStrokeWidth",targetId,value}. Input: ${task.patch!.svg}`
  }
  return [task.instruction, format].filter(Boolean).join('\n')
}
