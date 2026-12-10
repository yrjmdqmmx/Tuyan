import { explicitVectorSource } from '../../../packages/api/src/smart-vector.js'
import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { extendedGraphPrompt, renderExtendedTopology } from './extended-topology.js'
import { normalizeSvgLayers, escapeXml as esc } from './svg-semantic-layers.js'

const formats = {
  graphviz: ['dot', 'dot'],
  mermaid: ['mermaid', 'mmd'],
  smiles: ['smiles', 'smi'],
  tikz: ['tikz', 'tex'],
  elk: ['elk-json', 'json']
} as const
type Engine = keyof typeof formats
export function isDsl(engine: string): engine is Engine {
  return Object.hasOwn(formats, engine)
}
const prompts = {
  graphviz: 'Return a DOT digraph. No HTML, links or external resources.',
  smiles: 'Return one SMILES string or reactants>agents>products reaction SMILES.',
  elk: extendedGraphPrompt,
  mermaid:
    'Return Mermaid source. Use flowchart LR/TD (one node or labeled edge per line), stateDiagram-v2, erDiagram or sequenceDiagram. Use simple identifiers. No HTML, styling or directives.',
  tikz: String.raw`Return a complete \begin{tikzpicture} ... \end{tikzpicture}. Use only \node[draw] (id) at (x,y) {plain label}; and \draw[->] (from) -- (to);. Coordinates in cm. No macros or external resources.`
}
export function suppliedDsl(engine: string, original: string) {
  const direct = explicitVectorSource(original)
  if (direct?.engine === engine) return direct.content
  if (
    engine === 'smiles' &&
    /^(?:Br|Cl|\[[A-Za-z0-9@+\-:]+\]|[BCNOPSFIbcnops0-9@%=+#.\-:()\\/*>])+$/.test(original.trim())
  )
    return original.trim()
}

async function isolated(engine: Engine, content: string): Promise<string> {
  const f = 'assets/vector-dsl-worker.cjs'
  const worker = new Worker(path.resolve(existsSync(f) ? f : 'apps/paperbanana-api/' + f), {
    workerData: { engine, content },
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 160, stackSizeMb: 4 }
  })
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Vector compilation timed out')), 6000)
      worker.once('message', (value) => {
        clearTimeout(timer)
        value.error ? reject(Error(value.error)) : resolve(value.svg)
      })
      worker.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      worker.once('exit', () => {
        clearTimeout(timer)
        reject(Error('Vector worker exited'))
      })
    })
  } finally {
    await worker.terminate()
  }
}
const bad = (): never => {
  throw Error('Unsupported vector syntax')
}
function sequence(lines: string[]) {
  const actors = new Map<string, string>(),
    messages: Array<[string, string, string, boolean]> = []
  for (const line of lines) {
    const actor = /^(?:participant|actor)\s+(\w+)(?:\s+as\s+(.+))?$/.exec(line)
    if (actor) {
      actors.set(actor[1], actor[2] || actor[1])
      continue
    }
    const m = /^(\w+)\s*(--?>>?)\s*(\w+)\s*:\s*(.+)$/.exec(line)
    if (!m) return bad()
    for (const id of [m[1], m[3]]) if (!actors.has(id)) actors.set(id, id)
    messages.push([m[1], m[3], m[4], m[2].startsWith('--')])
  }
  if (!actors.size || actors.size > 16 || messages.length > 60) return bad()
  const ids = [...actors.keys()],
    width = ids.length * 180,
    height = 90 + messages.length * 48
  const x = (id: string) => ids.indexOf(id) * 180 + 90
  const actorsSvg = ids.map(
    (id) =>
      '<rect x="' +
      (x(id) - 75) +
      '" y="4" width="150" height="36" fill="#e5eff5"/><text x="' +
      x(id) +
      '" y="28">' +
      esc(actors.get(id)!) +
      '</text><line x1="' +
      x(id) +
      '" y1="40" x2="' +
      x(id) +
      '" y2="' +
      height +
      '" stroke="#718699" stroke-dasharray="4 4"/>'
  )
  const msg = messages.map(([a, b, s, d], i) => {
    const y = 80 + i * 48,
      dir = x(b) > x(a) ? 1 : -1
    const points =
      a === b
        ? [
            [x(a), y - 16],
            [x(a) + 45, y - 16],
            [x(b) + 45, y],
            [x(b), y]
          ]
        : [
            [x(a), y],
            [x(b), y]
          ]
    return (
      '<polyline fill="none" stroke="#334455" ' +
      (d ? 'stroke-dasharray="5 3"' : '') +
      ' points="' +
      points.map((p) => p.join(',')).join(' ') +
      '"/><path d="M' +
      (x(b) - dir * 8) +
      ' ' +
      (y - 4) +
      ' L' +
      x(b) +
      ' ' +
      y +
      ' L' +
      (x(b) - dir * 8) +
      ' ' +
      (y + 4) +
      '" fill="none" stroke="#334455"/><text x="' +
      (x(a) + x(b)) / 2 +
      '" y="' +
      (y - (a === b ? 20 : 8)) +
      '">' +
      esc(s) +
      '</text>'
    )
  })
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    width +
    '" height="' +
    height +
    '" text-anchor="middle" font-size="14">' +
    actorsSvg.join('') +
    msg.join('') +
    '</svg>'
  )
}
async function mermaid(content: string) {
  const lines = content
    .split(/[\n;]/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'))
  const header = lines.shift() || ''
  if (header === 'sequenceDiagram') return sequence(lines)
  if (!/^(?:(?:flowchart|graph)\s+(?:LR|TB|TD)|stateDiagram-v2|erDiagram)$/.test(header)) return bad()
  const nodes = new Map<string, any>(),
    edges: any[] = [],
    groups: any[] = []
  let group: any
  let entity: { id: string; fields: string[] } | undefined
  function node(raw: string, endpoint?: 'source' | 'target') {
    const m = /^([\w-]+|\[\*\])(?:\[([^\]]+)\]|\{([^}]+)\}|\(([^)]+)\))?$/.exec(raw.trim())
    if (!m) return bad()
    const pseudo = header === 'stateDiagram-v2' && m[1] === '[*]'
    const id = pseudo ? (endpoint === 'source' ? '__mermaid_initial' : '__mermaid_final') : m[1]
    const n = nodes.get(id) || {
      id,
      labels: [{ text: pseudo ? (endpoint === 'source' ? 'Start' : 'End') : id }],
      shape: pseudo ? 'rounded' : 'rect'
    }
    if (m[2] || m[3] || m[4]) {
      n.labels = [{ text: (m[2] || m[3] || m[4]).replace(/^"|"$/g, '') }]
      n.shape = m[3] ? 'diamond' : m[4] ? 'rounded' : 'rect'
    }
    if (!nodes.has(id) && group) group.children.push(n)
    nodes.set(id, n)
    return id
  }
  for (const line of lines) {
    if (header === 'erDiagram') {
      if (entity) {
        if (line === '}') {
          nodes.get(entity.id).labels = [{ text: [entity.id, ...entity.fields].join('\n') }]
          entity = undefined
        } else {
          const field = /^([\w()[\]-]+)\s+(\w+)(?:\s+((?:(?:PK|FK|UK)(?:,\s*)?)+))?(?:\s+"([^"]*)")?$/.exec(
            line
          )
          if (!field || entity.fields.length >= 24) return bad()
          entity.fields.push([field[1], field[2], field[3], field[4]].filter(Boolean).join(' '))
        }
        continue
      }
      const block = /^(\w+)\s*\{$/.exec(line)
      if (block) {
        entity = { id: node(block[1]), fields: [] }
        continue
      }
    }
    if (line.startsWith('subgraph ') && !group) {
      const id = line.slice(9).trim()
      if (!/^\w+$/.test(id)) return bad()
      group = { id, shape: 'container', labels: [{ text: id }], children: [] }
      groups.push(group)
      continue
    }
    if (line === 'end' && group) {
      group = null
      continue
    }
    const state = /^state\s+"([^"]+)"\s+as\s+(\w+)$/.exec(line)
    if (state) {
      node(state[2] + '[' + state[1] + ']')
      continue
    }
    const er = /^(\w+)\s+([|o}{]{2}(?:--|\.\.)[|o}{]{2})\s+(\w+)\s*:\s*(.+)$/.exec(line)
    const m = /^(.+?)\s*-->\s*(?:\|([^|]+)\|)?\s*([^:]+?)(?:\s*:\s*(.+))?$/.exec(line)
    if (!m && !er) {
      node(line)
      continue
    }
    const from = node(er ? er[1] : m![1], 'source'),
      to = node(er ? er[3] : m![3], 'target'),
      label = er ? er[2] + ' ' + er[4] : m![2] || m![4] || ''
    edges.push({
      id: 'edge' + edges.length,
      sources: [from],
      targets: [to],
      labels: label ? [{ text: label }] : []
    })
  }
  if (group || entity) return bad()
  const grouped = new Set(groups.flatMap((g) => g.children))
  return renderExtendedTopology({
    children: [...groups, ...[...nodes.values()].filter((n) => !grouped.has(n))],
    edges,
    layoutOptions: { 'elk.direction': /TD|TB/.test(header) ? 'DOWN' : 'RIGHT' }
  })
}

function tikz(source: string) {
  const body = /^\s*\\begin\{tikzpicture\}([\s\S]+)\\end\{tikzpicture\}\s*$/.exec(source)?.[1]
  if (!body || !body.trimEnd().endsWith(';')) return bad()
  const nodes = new Map<string, { x: number; y: number; text: string }>(),
    edges: string[][] = []
  for (const s of body
    .trim()
    .slice(0, -1)
    .split(';')
    .map((s) => s.trim())) {
    const n =
      /^\\node\[draw\]\s*\((\w+)\)\s*at\s*\(([-\d.]+)\s*,\s*([-\d.]+)\)\s*\{([^\\{}$%&#^_~]+)\}$/.exec(s)
    const e = /^\\draw\[->\]\s*\((\w+)\)\s*--\s*\((\w+)\)$/.exec(s)
    if (n && !nodes.has(n[1]) && [n[2], n[3]].every((v) => Number.isFinite(+v) && Math.abs(+v) < 100))
      nodes.set(n[1], { x: +n[2] * 52, y: -n[3] * 52, text: n[4] })
    else if (e && nodes.has(e[1]) && nodes.has(e[2])) edges.push(e.slice(1))
    else return bad()
  }
  if (!nodes.size || nodes.size > 100) return bad()
  const points = [...nodes.values()],
    half = (n: (typeof points)[number]) => Math.max(26, n.text.length * 5 + 8)
  const left = Math.min(...points.map((n) => n.x - half(n))) - 12,
    top = Math.min(...points.map((n) => n.y)) - 32
  const w = Math.max(...points.map((n) => n.x + half(n))) - left + 12,
    h = Math.max(...points.map((n) => n.y)) - top + 32
  const links = edges.map(([a, b]) => {
    const from = nodes.get(a)!,
      to = nodes.get(b)!,
      dx = to.x - from.x,
      dy = to.y - from.y
    if (!dx && !dy) return bad()
    const t = Math.min(half(to) / Math.abs(dx || 1e-9), 16 / Math.abs(dy || 1e-9)),
      x = to.x - dx * t,
      y = to.y - dy * t
    return (
      '<path d="M' +
      from.x +
      ' ' +
      from.y +
      ' L' +
      x +
      ' ' +
      y +
      '" stroke="#444"/><path transform="translate(' +
      x +
      ' ' +
      y +
      ') rotate(' +
      (Math.atan2(dy, dx) * 180) / Math.PI +
      ')" d="M0 0 L-7 -3 L-7 3Z"/>'
    )
  })
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '" viewBox="' +
    [left, top, w, h].join(' ') +
    '">' +
    links.join('') +
    points
      .map(
        (n) =>
          '<rect x="' +
          (n.x - half(n)) +
          '" y="' +
          (n.y - 16) +
          '" width="' +
          half(n) * 2 +
          '" height="32" fill="white" stroke="#444"/><text x="' +
          n.x +
          '" y="' +
          (n.y + 5) +
          '" text-anchor="middle">' +
          esc(n.text) +
          '</text>'
      )
      .join('') +
    '</svg>'
  )
}

export async function compileVectorDsl(engine: Engine, content: string) {
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    Buffer.byteLength(content) > 48000 ||
    content.split('\n').length > 500
  )
    throw Error('Vector source exceeds limits')
  const svg =
    engine === 'elk'
      ? await renderExtendedTopology(JSON.parse(content))
      : engine === 'mermaid'
        ? await mermaid(content)
        : engine === 'tikz'
          ? tikz(content)
          : await isolated(engine, content)
  const [language, ext] = formats[engine]
  return { svg: normalizeSvgLayers(svg), sourceCode: { language, content, filename: 'figure.' + ext } }
}

export async function generateVectorDsl(
  engine: Engine,
  original: string,
  ask: (prompt: string) => Promise<string>
) {
  const direct = suppliedDsl(engine, original)
  if (direct !== undefined) return compileVectorDsl(engine, direct)
  const raw = await ask(prompts[engine] + ' Return source only.')
  const source = raw.trim().replace(/^\x60{3}[^\n]*\n([\s\S]*)\n\x60{3}$/, '$1')
  return compileVectorDsl(engine, source)
}
