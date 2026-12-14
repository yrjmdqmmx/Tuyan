import type {LayoutStyle} from './publication-layout.js'
import { explicitVectorSource, TIKZ_UNAVAILABLE } from '../../../packages/api/src/smart-vector.js'
import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { extendedGraphPrompt, renderExtendedTopology, renderSequenceTopology } from './extended-topology.js'
import { normalizeSvgLayers } from './svg-semantic-layers.js'

const formats = {
  graphviz: ['dot', 'dot'],
  mermaid: ['mermaid', 'mmd'],
  smiles: ['smiles', 'smi'],
  elk: ['elk-json', 'json']
} as const
type Engine = keyof typeof formats
export function isDsl(engine: string): engine is Engine {
  return Object.hasOwn(formats, engine)
}
const prompts = {
  graphviz: 'Return a DOT digraph. No HTML, links or external resources.',
  smiles: 'Return SMILES, reactants>agents>products, or consecutive steps reactants>conditions | yield>product>conditions>product. Conditions may be plain text. Preserve reaction order and supplied yields.',
  elk: extendedGraphPrompt,
  mermaid:
    'Return Mermaid syntax for ELK layout. Use flowchart LR/TD (one node or labeled edge per line), stateDiagram-v2, erDiagram or sequenceDiagram. Use simple identifiers. No HTML, styling or directives.'
}
export function suppliedDsl(engine: string, original: string) {
  const direct = explicitVectorSource(original)
  if (direct?.engine === engine) return direct.content
  if (engine === 'smiles' && original.includes('>') && original.trim().split(/\r?\n/).every(line=>{
    const parts=line.split('>')
    return parts.length>=3&&parts.length%2===1&&parts.every((v,i)=>i%2===1||/^[\w@%=+#.\-:\[\]()\\/*]+$/.test(v.trim()))
  }))return original.trim()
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
  throw Error('Mermaid 兼容输入仅支持基础流程、状态、实体关系和顺序语句。请简化语法或改用 ELK JSON。')
}
function sequence(lines: string[],options:LayoutStyle) {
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
  return renderSequenceTopology(actors, messages,options)
}
async function mermaid(content: string,options:LayoutStyle) {
  const lines = content
    .split(/[\n;]/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('%%'))
  const header = lines.shift() || ''
  if (header === 'sequenceDiagram') return sequence(lines,options)
  if (!/^(?:(?:flowchart|graph)\s+(?:LR|RL|TB|TD|BT)|stateDiagram-v2|erDiagram)$/.test(header)) return bad()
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
    layoutOptions: {
      'elk.direction': /T[DB]$/.test(header)
        ? 'DOWN'
        : /BT$/.test(header)
          ? 'UP'
          : /RL$/.test(header)
            ? 'LEFT'
            : 'RIGHT'
    }
  },options)
}

export async function compileVectorDsl(engine: Engine | 'tikz', content: string,options:LayoutStyle={}) {
  if (engine === 'tikz') throw Error(TIKZ_UNAVAILABLE)
  if (!isDsl(engine)) throw Error('Unknown vector engine')
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    Buffer.byteLength(content) > 48000 ||
    content.split('\n').length > 500
  )
    throw Error('Vector source exceeds limits')
  const svg =
    engine === 'elk'
      ? await renderExtendedTopology(JSON.parse(content),options)
      : engine === 'mermaid'
        ? await mermaid(content,options)
        : await isolated(engine, content)
  const [language, ext] = formats[engine]
  return {
    ...(engine === 'mermaid' ? { vectorEngineUsed: 'elk', vectorInputSyntax: 'mermaid' } : {}),
    svg: normalizeSvgLayers(svg),
    sourceCode: { language, content, filename: 'figure.' + ext }
  }
}

export async function generateVectorDsl(
  engine: Engine | 'tikz',
  original: string,
  ask: (prompt: string) => Promise<string>,
  options:LayoutStyle={}
) {
  if (engine === 'tikz' || explicitVectorSource(original)?.engine === 'tikz') throw Error(TIKZ_UNAVAILABLE)
  const direct = suppliedDsl(engine, original)
  if (direct !== undefined) return compileVectorDsl(engine, direct,options)
  const raw = await ask(prompts[engine] + ' Return source only.')
  const source = raw.trim().replace(/^\x60{3}[^\n]*\n([\s\S]*)\n\x60{3}$/, '$1')
  return compileVectorDsl(engine, source,options)
}
