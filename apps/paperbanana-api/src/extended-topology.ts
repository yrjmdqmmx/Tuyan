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
    // Accept the strict topology compiler's portable elk-json shape names.
    const shape =
        ({ process: 'rect', decision: 'diamond', terminal: 'rounded' } as Record<string, string>)[n.shape] ||
        n.shape ||
        'rect',
      width = Math.max(96, ...lines.map((line) => [...line].length * 12 + 40))
    if (!['rect', 'rounded', 'diamond', 'database', 'stack', 'container', 'initial'].includes(shape))
      throw Error('Unknown node shape')
    const out: any = {
      id,
      shape,
      labels: [{ text }],
      width: shape === 'initial' ? 16 : width,
      height: shape === 'initial' ? 16 : Math.max(shape === 'diamond' ? 84 : 58, lines.length * 22 + 20)
    }
    if (n.children?.length) {
      out.children = n.children.map((c: any) => node(c, depth + 1))
      out.shape = 'container'
      out.layoutOptions = {
        'elk.padding': '[top=' + (40 + (lines.length - 1) * 22) + ',left=18,bottom=18,right=18]',
        'elk.nodeSize.constraints': '[MINIMUM_SIZE]',
        'elk.nodeSize.minimum': '(' + width + ',40)'
      }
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
  const direction = input.layoutOptions?.['elk.direction']
  const graph: any = await new (ELK as any)().layout({
    id: '__root__',
    children,
    edges,
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': ['DOWN', 'UP', 'LEFT', 'RIGHT'].includes(direction) ? direction : 'RIGHT',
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
    if (n.shape === 'initial') geometry = '<circle cx="' + cx + '" cy="' + cy + '" r="8" fill="#355c53"/>'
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
    const lines: string[] = n.labels[0].text ? n.labels[0].text.split('\n') : []
    lines.forEach((line, i) =>
      texts.push(
        tx(
          cx,
          n.children ? y + 23 + i * 22 : cy + 5 + (i - (lines.length - 1) / 2) * 22,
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
    '"><g data-tuyan-layer="background"><rect width="' +
    w +
    '" height="' +
    h +
    '" fill="white"/></g><g data-tuyan-layer="shapes">' +
    shapes.join('') +
    '</g><g data-tuyan-layer="connectors">' +
    links.join('') +
    '</g><g data-tuyan-layer="labels">' +
    texts.join('') +
    '</g></svg>'
  )
}

// A sequence diagram needs ordered lifelines. A layout-only chain fixes the
// participant order in ELK. Messages are then placed in source order, so a
// return message or a self-loop cannot be reordered by graph layering.
export async function renderSequenceTopology(
  actors: Map<string, string>,
  messages: [string, string, string, boolean][]
) {
  const ids = [...actors.keys()]
  const children = ids.map((id) => ({
    id,
    width: Math.max(150, [...actors.get(id)!].length * 14 + 20),
    height: 36
  }))
  const graph: any = await new (ELK as any)().layout({
    id: '__sequence__',
    children,
    edges: ids.slice(1).map((id, i) => ({ id: 'order-' + i, sources: [ids[i]], targets: [id] })),
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.layered.spacing.nodeNodeBetweenLayers': '32'
    }
  })
  const width = Math.ceil(graph.width),
    height = 104 + messages.length * 48
  if (width > 4096 || width * height > 8_000_000) throw Error('Sequence exceeds supported canvas size')
  const xs = new Map<string, number>()
  const shapes: string[] = [],
    links: string[] = [],
    texts: string[] = []
  for (const n of graph.children) {
    const x = n.x + n.width / 2
    xs.set(n.id, x)
    shapes.push(`<rect x="${n.x}" y="8" width="${n.width}" height="36" fill="#e5eff5"/>`)
    links.push(
      `<line x1="${x}" x2="${x}" y1="44" y2="${height - 8}" stroke="#718699" stroke-dasharray="4 4"/>`
    )
    texts.push(`<text x="${x}" y="32">${esc(actors.get(n.id)!)}</text>`)
  }
  messages.forEach(([a, b, label, dashed], i) => {
    const y = 92 + i * 48,
      x = xs.get(a)!,
      end = xs.get(b)!,
      sign = end > x ? 1 : -1
    const points =
      x === end ? `${x},${y - 16} ${x + 45},${y - 16} ${x + 45},${y} ${x},${y}` : `${x},${y} ${end},${y}`
    links.push(
      `<polyline fill="none" stroke="#334455" ${dashed ? 'stroke-dasharray="5 3" ' : ''}points="${points}"/><path d="M${end - sign * 8} ${y - 4} L${end} ${y} L${end - sign * 8} ${y + 4}" fill="none" stroke="#334455"/>`
    )
    texts.push(`<text x="${(x + end) / 2}" y="${y - (x === end ? 20 : 8)}">${esc(label)}</text>`)
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" text-anchor="middle" font-size="14"><g data-tuyan-layer="shapes">${shapes.join('')}</g><g data-tuyan-layer="connectors">${links.join('')}</g><g data-tuyan-layer="labels">${texts.join('')}</g></svg>`
}
