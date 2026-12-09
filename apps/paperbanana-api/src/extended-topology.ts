import ELK from 'elkjs/lib/elk.bundled.js'
import { escapeXml as esc } from './svg-semantic-layers.js'
export const extendedGraphPrompt =
  'Return strict ELK JSON {id:"root",children:[{id,labels:[{text}],shape:"rect|rounded|diamond|database|stack|container",children?:[...]}],edges:[{id,sources:[nodeId],targets:[nodeId],labels:[{text}]}]}. Use containers for swimlanes. Preserve the supplied names, direction and relationships; do not invent entities.'
export async function renderExtendedTopology(input: any) {
  const ids = new Set<string>(),
    leaves = new Set<string>()
  const add = (id: unknown) => {
    if (typeof id !== 'string' || !/^[-\w]{1,64}$/.test(id) || ids.has(id) || ids.size >= 160)
      throw Error('Invalid or duplicate graph ID')
    ids.add(id)
    return id
  }
  const label = (v: any) => {
    if (
      typeof v !== 'string' ||
      v.length > 2400 ||
      v.split('\n').some((line) => line.length > 180) ||
      v.split('\n').length > 25
    )
      throw Error('Invalid graph label')
    return v
  }
  const node = (n: any, depth: number): any => {
    const id = add(n.id),
      text = label(n.labels?.[0]?.text ?? id)
    if (depth > 3) throw Error('Group nesting limit')
    const lines = text.split('\n')
    const shape = n.shape || 'rect',
      width = Math.max(96, ...lines.map((line) => [...line].length * 12 + 40))
    if (!['rect', 'rounded', 'diamond', 'database', 'stack', 'container'].includes(shape))
      throw Error('Unknown node shape')
    const out: any = {
      id,
      shape,
      labels: [{ text }],
      width,
      height: Math.max(shape === 'diamond' ? 84 : 58, lines.length * 22 + 20)
    }
    if (n.children?.length) {
      out.children = n.children.map((c: any) => node(c, depth + 1))
      out.shape = 'container'
      out.layoutOptions = { 'elk.padding': '[top=40,left=18,bottom=18,right=18]' }
    } else leaves.add(id)
    return out
  }
  if (
    !Array.isArray(input.children) ||
    !input.children.length ||
    !Array.isArray(input.edges) ||
    input.edges.length > 200
  )
    throw Error('Invalid ELK graph')
  const children = input.children.map((n: any) => node(n, 0))
  const edges = input.edges.map((e: any) => {
    const id = add(e.id),
      text = label(e.labels?.[0]?.text ?? '')
    if (
      text.includes('\n') ||
      e.sources?.length !== 1 ||
      e.targets?.length !== 1 ||
      !leaves.has(e.sources[0]) ||
      !leaves.has(e.targets[0])
    )
      throw Error('Invalid edge label or endpoint')
    return {
      id,
      sources: e.sources,
      targets: e.targets,
      labels: text ? [{ text, width: text.length * 10 + 10, height: 20 }] : []
    }
  })
  const graph: any = await new (ELK as any)().layout({
    id: '__root__',
    children,
    edges,
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': input.layoutOptions?.['elk.direction'] === 'DOWN' ? 'DOWN' : 'RIGHT',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.spacing.nodeNode': '30',
      'elk.layered.spacing.nodeNodeBetweenLayers': '56',
      'elk.padding': '[top=24,left=24,bottom=24,right=24]'
    }
  })
  const shapes: string[] = [],
    links: string[] = [],
    texts: string[] = []
  const origins = new Map<string, { x: number; y: number }>([[graph.id, { x: 0, y: 0 }]])
  const tx = (x: number, y: number, text: string, id: string) =>
    '<text data-tuyan-id="' +
    esc(id) +
    '" x="' +
    x +
    '" y="' +
    y +
    '" font-size="16" text-anchor="middle" fill="#182535">' +
    esc(text) +
    '</text>'
  function paint(n: any, ox: number, oy: number) {
    const x = ox + n.x,
      y = oy + n.y,
      w = n.width,
      h = n.height,
      cx = x + w / 2,
      cy = y + h / 2
    origins.set(n.id, { x, y })
    const rect = (rx: number, dy = 0) =>
      '<rect x="' + x + '" y="' + (y + dy) + '" width="' + w + '" height="' + (h - dy) + '" rx="' + rx + '"/>'
    let geometry = rect(n.shape === 'rounded' ? 14 : 2)
    if (n.shape === 'diamond')
      geometry =
        '<polygon points="' +
        cx +
        ',' +
        y +
        ' ' +
        (x + w) +
        ',' +
        cy +
        ' ' +
        cx +
        ',' +
        (y + h) +
        ' ' +
        x +
        ',' +
        cy +
        '"/>'
    if (n.shape === 'database')
      geometry =
        '<path d="M' +
        x +
        ' ' +
        (y + 7) +
        ' a' +
        w / 2 +
        ' 7 0 0 1 ' +
        w +
        ' 0 v' +
        (h - 14) +
        ' a' +
        w / 2 +
        ' 7 0 0 1 -' +
        w +
        ' 0 Z"/><ellipse cx="' +
        cx +
        '" cy="' +
        (y + 7) +
        '" rx="' +
        w / 2 +
        '" ry="7"/>'
    if (n.shape === 'stack') geometry = rect(3) + rect(3, 4) + rect(3, 8)
    shapes.push(
      '<g data-tuyan-id="shape-' +
        esc(n.id) +
        '" fill="' +
        (n.children ? '#f7f9fc' : '#e8f2fa') +
        '" stroke="#557188">' +
        geometry +
        '</g>'
    )
    const lines: string[] = n.labels[0].text.split('\n')
    lines.forEach((line, i) =>
      texts.push(
        tx(
          cx,
          n.children ? y + 23 : cy + 5 + (i - (lines.length - 1) / 2) * 22,
          line,
          'label-' + n.id + (i ? '-line-' + i : '')
        )
      )
    )
    for (const c of n.children || []) paint(c, x, y)
  }
  for (const n of graph.children) paint(n, 0, 0)
  for (const e of graph.edges) {
    if (!e.sections?.length) throw Error('Unrouted graph edge')
    const base = origins.get(e.container || graph.id)!
    for (const s of e.sections) {
      const points = [s.startPoint, ...(s.bendPoints || []), s.endPoint].map((p) => [
        base.x + p.x,
        base.y + p.y
      ])
      const [ax, ay] = points.at(-2)!,
        [bx, by] = points.at(-1)!,
        angle = Math.atan2(by - ay, bx - ax)
      links.push(
        '<polyline fill="none" stroke="#405469" points="' +
          points.map((p) => p.join(',')).join(' ') +
          '"/><path fill="#405469" transform="translate(' +
          bx +
          ' ' +
          by +
          ') rotate(' +
          (angle * 180) / Math.PI +
          ')" d="M0 0 L-9 -4 L-9 4 Z"/>'
      )
    }
    for (const l of e.labels || [])
      texts.push(tx(base.x + l.x + l.width / 2, base.y + l.y + 15, l.text, 'label-' + e.id))
  }
  const w = Math.ceil(graph.width),
    h = Math.ceil(graph.height)
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '" viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '"><rect data-tuyan-layer="background" width="' +
    w +
    '" height="' +
    h +
    '" fill="white"/><g data-tuyan-layer="shapes">' +
    shapes.join('') +
    '</g><g data-tuyan-layer="connectors">' +
    links.join('') +
    '</g><g data-tuyan-layer="labels">' +
    texts.join('') +
    '</g></svg>'
  )
}
