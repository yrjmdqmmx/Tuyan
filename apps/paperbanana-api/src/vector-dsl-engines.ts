import type {LayoutStyle} from './publication-layout.js'
import type { FigureScene } from './figure-compiler.js'
import { resolveFigureStyle } from '../../../packages/figure-taxonomy/src/figure-style.js'
import { explicitVectorSource, TIKZ_UNAVAILABLE } from '../../../packages/api/src/smart-vector.js'
import { Worker } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { extendedGraphPrompt, renderExtendedTopology, renderSequenceTopology, validateCausalGraph, type TopologyOptions } from './extended-topology.js'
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

type VectorOutput = { svg: string; layoutEvidence?: FigureScene['layoutEvidence'] }
type CompileOptions = Omit<TopologyOptions, 'onLayoutEvidence'> & { isolated?: boolean }

async function isolated(engine: Engine, content: string, options: CompileOptions): Promise<VectorOutput> {
  const f = 'assets/vector-dsl-worker.cjs'
  const worker = new Worker(path.resolve(existsSync(f) ? f : 'apps/paperbanana-api/' + f), {
    workerData: { tuyanDslWorker:true, engine, content, options, style: options.figureStyle && Object.keys(options.figureStyle).length
      ? resolveFigureStyle(options.figureStyle) : undefined },
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 160, stackSizeMb: 4 }
  })
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Vector compilation timed out')), 6000)
      worker.once('message', (value) => {
        clearTimeout(timer)
        value.error ? reject(Object.assign(Error(value.error), { line: value.line, businessCode: value.businessCode })) : resolve(value)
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
const bad = (line?: number): never => {
  throw Object.assign(Error('Mermaid 兼容输入仅支持基础流程、状态、实体关系和顺序语句。请简化语法或改用 ELK JSON。'), {line})
}
function sequence(lines: {text:string;number:number}[],options:LayoutStyle) {
  const actors = new Map<string, string>(),
    messages: Array<[string, string, string, boolean]> = []
  for (const {text:line,number} of lines) {
    const actor = /^(?:participant|actor)\s+(\w+)(?:\s+as\s+(.+))?$/.exec(line)
    if (actor) {
      actors.set(actor[1], actor[2] || actor[1])
      continue
    }
    const m = /^(\w+)\s*(--?>>?)\s*(\w+)\s*:\s*(.+)$/.exec(line)
    if (!m) return bad(number)
    for (const id of [m[1], m[3]]) if (!actors.has(id)) actors.set(id, id)
    messages.push([m[1], m[3], m[4], m[2].startsWith('--')])
  }
  if (!actors.size || actors.size > 16 || messages.length > 60) return bad()
  return renderSequenceTopology(actors, messages,options)
}
function mermaidGraph(content: string) {
  const entries = content.split('\n').flatMap((row, i) =>
    row.split(';').map(l => ({ text: l.trim(), number: i + 1 }))
  ).filter(({ text }) => text && !text.startsWith('%%'))
  const first = entries.shift()
  const header = first?.text || ''
  let currentLine = first?.number ?? 1
  const invalid = () => bad(currentLine)
  if (header === 'sequenceDiagram') return { sequence: entries }
  if (!/^(?:(?:flowchart|graph)\s+(?:LR|RL|TB|TD|BT)|stateDiagram-v2|erDiagram)$/.test(header)) return invalid()
  const nodes = new Map<string, any>(),
    edges: any[] = [],
    groups: any[] = []
  let group: any
  let entity: { id: string; fields: string[] } | undefined
  function node(raw: string, endpoint?: 'source' | 'target') {
    const m = /^([\w-]+|\[\*\])(?:\[([^\]]+)\]|\{([^}]+)\}|\(([^)]+)\))?$/.exec(raw.trim())
    if (!m) return invalid()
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
  for (const { text: line, number } of entries) {
    currentLine = number
    if (header === 'erDiagram') {
      if (entity) {
        if (line === '}') {
          nodes.get(entity.id).labels = [{ text: [entity.id, ...entity.fields].join('\n') }]
          entity = undefined
        } else {
          const field = /^([\w()[\]-]+)\s+(\w+)(?:\s+((?:(?:PK|FK|UK)(?:,\s*)?)+))?(?:\s+"([^"]*)")?$/.exec(
            line
          )
          if (!field || entity.fields.length >= 24) return invalid()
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
      if (!/^\w+$/.test(id)) return invalid()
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
  if (group || entity) return invalid()
  const grouped = new Set(groups.flatMap((g) => g.children))
  return { graph: {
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
  } }
}

export function checkCausalSource(engine: string, content: string) {
  if (engine === 'elk') return validateCausalGraph(parseElk(content))
  if (engine === 'mermaid') {
    const {graph} = mermaidGraph(content)
    if (graph) return validateCausalGraph(graph)
  }
  throw Object.assign(Error('因果图须使用可核验关系的 ELK JSON 或 Mermaid 流程图。'), {
    businessCode: 'VECTOR_ENGINE_CONFLICT', requestState: 'not_sent'
  })
}

function parseElk(content:string) {
  try { return JSON.parse(content) }
  catch (error:any) {
    // V8 sometimes reports the token without a position. Find the first
    // complete line prefix that produces that token. Never expose the source
    // excerpts that JSON.parse includes in the native exception.
    const lines = content.split('\n')
    const token = /^Unexpected token '[^]*?',/.exec(error.message)?.[0]
    let line = Number(/\bline (\d+) column/.exec(error.message)?.[1]) || lines.length
    if (token) {
      let low = 1, high = lines.length
      while (low < high) {
        const mid = (low + high) >>> 1
        let found = false
        try { JSON.parse(lines.slice(0,mid).join('\n')) }
        catch (partial:any) { found = partial.message.startsWith(token) }
        if (found) high = mid
        else low = mid + 1
      }
      line = low
    }
    throw Object.assign(Error('Invalid ELK JSON'),{line})
  }
}

/** Also used by the isolated Web compiler. No provider routes enter the worker. */
export async function compileTopologySource(engine: 'elk' | 'mermaid', content: string, options: CompileOptions) {
  let layoutEvidence: VectorOutput['layoutEvidence']
  const scoped = { ...options, onLayoutEvidence: (value: NonNullable<typeof layoutEvidence>) => { layoutEvidence = value } }
  const parsed = engine === 'elk' ? {graph: parseElk(content), sequence: undefined} : mermaidGraph(content)
  if (parsed.sequence && options.figureTypeId === 'causal_dag') return bad(1)
  const svg = parsed.sequence ? await sequence(parsed.sequence, scoped) : await renderExtendedTopology(parsed.graph, scoped)
  return { svg, ...(layoutEvidence ? { layoutEvidence } : {}) }
}

export async function compileVectorDsl(engine: Engine | 'tikz', content: string, options: CompileOptions = {}) {
  if (engine === 'tikz') throw Error(TIKZ_UNAVAILABLE)
  if (!isDsl(engine)) throw Error('Unknown vector engine')
  if (
    typeof content !== 'string' ||
    !content.trim() ||
    Buffer.byteLength(content) > 48000 ||
    content.split('\n').length > 500
  )
    throw Error('Vector source exceeds limits')
  const { svg, layoutEvidence }: VectorOutput =
    !options.isolated && (engine === 'elk' || engine === 'mermaid')
      ? await compileTopologySource(engine, content, options)
      : await isolated(engine, content, { figureStyle: options.figureStyle, figureTypeId: options.figureTypeId,
          generationPath: options.generationPath, aspectRatio: options.aspectRatio })
  const [language, ext] = formats[engine]
  return {
    ...(engine === 'mermaid' ? { vectorEngineUsed: 'elk', vectorInputSyntax: 'mermaid' } : {}),
    ...(layoutEvidence ? { layoutEvidence } : {}),
    svg: normalizeSvgLayers(svg),
    sourceCode: { language, content, filename: 'figure.' + ext }
  }
}

export async function generateVectorDsl(
  engine: Engine | 'tikz',
  original: string,
  ask: (prompt: string) => Promise<string>,
  options: CompileOptions = {}
) {
  if (engine === 'tikz' || explicitVectorSource(original)?.engine === 'tikz') throw Error(TIKZ_UNAVAILABLE)
  const direct = suppliedDsl(engine, original)
  if (direct !== undefined) return compileVectorDsl(engine, direct,options)
  const raw = await ask(prompts[engine] + ' Return source only.')
  const source = raw.trim().replace(/^\x60{3}[^\n]*\n([\s\S]*)\n\x60{3}$/, '$1')
  try {
    return await compileVectorDsl(engine,source,options)
  } catch (error:any) {
    if (error?.businessCode === 'CAUSAL_DAG_CYCLE') error.modelResponded = true
    throw error
  }
}
