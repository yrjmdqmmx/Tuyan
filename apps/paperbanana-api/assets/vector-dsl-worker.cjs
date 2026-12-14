const { parentPort, workerData } = require('node:worker_threads')
async function compile({ engine, content, options, style }) {
  if (engine === 'elk' || engine === 'mermaid') {
    // Production ships the bundled module. Source checkouts exercise exactly
    // the same implementation without requiring a prior build.
    const source = require('node:path').resolve(__dirname, '../src/vector-dsl-engines.ts')
    const topology = require('node:fs').existsSync(source)
      ? require('tsx/cjs/api').require(source, __filename)
      : require('../dist/vector-dsl-engines.cjs')
    return topology.compileTopologySource(engine, content, options)
  }
  if (engine === 'graphviz') {
    const { instance } = await import('@viz-js/viz')
    const viz = await instance()
    const type = style && {fontname: style.typography.family, fontcolor: style.text}
    const result = viz.render(content, { format: 'svg', engine: 'dot', ...(style ? {
      graphAttributes: {...type, bgcolor: style.background},
      nodeAttributes: {...type, style: 'filled', fillcolor: style.primary, color: style.roles.module.stroke, penwidth: style.strokes.thin},
      edgeAttributes: {...type, color: style.strokes.color, penwidth: style.strokes.thin}
    } : {}) })
    if (result.status !== 'success') {
      const line = Number(result.errors?.[0]?.message?.match(/line\s+(\d+)/i)?.[1])
      throw Object.assign(Error('Invalid DOT'), { line })
    }
    const svg = result.output.slice(result.output.indexOf('<svg'))
    if (/<(?:a|image|script|foreignObject)\b|\b(?:xlink:href|href|on\w+)\s*=/i.test(svg))
      throw Error('External or interactive DOT content')
    return svg
  }
  if (engine !== 'smiles' || !content.trim() || content.length > 4096) throw Error('Invalid SMILES')
  const { Molecule } = await import('openchemlib')
  const sourceRows = content.split(/\r?\n/).map((text,i) => ({text,line:i+1})).filter(row => row.text.trim())
  const rows = sourceRows.map(({text}) => text.split('>').map((s) => s.trim()))
  const single = rows.length === 1 && rows[0].length === 1
  const badRow = rows.findIndex(parts => parts.length < 3 || parts.length % 2 !== 1 ||
    parts.some((part, i) => i % 2 === 0 && !part))
  if (!single && badRow >= 0)
    throw Object.assign(Error('Each reaction requires a reactant and product'), {line:sourceRows[badRow].line})
  const steps = rows.reduce((n, row) => n + (row.length - 1) / 2, 0)
  if (steps > 12) throw Error('Too many reaction steps')
  const escape = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const molecule = (s, id) => {
    if (!/^[\w@%=+#.\-:\[\]()\\/*]+$/.test(s)) throw Error('Invalid SMILES')
    const m = Molecule.fromSmiles(s)
    if (!m.getAllAtoms() || m.getAllAtoms() > 220) throw Error('Molecule size out of range')
    // Only OCL's static visible primitives are exported. Its pointer targets
    // and document-wide CSS are not part of an editable chemical structure.
    const svg = m.toSVG(340, 210, id, { suppressChiralText: true })
    const body = svg
      .slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'))
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '')
      .replace(/<\w+\b[^>]*\bclass="event"[^>]*\/>/g, '')
    const texts = []
    const shapes = body.replace(/<text\b[^>]*>[\s\S]*?<\/text>/g, (t) => {
      texts.push(t)
      return ''
    })
    return { shapes: shapes.trim(), labels: texts.join('') }
  }
  let fonts
  const widthOf = (s) => {
    if (!s) return 0
    fonts ??= require('./svg-review/locked-fonts.cjs').lockedFonts()
    let w = 0
    for (const c of s) {
      const { face, glyph } = fonts.resolve(c.codePointAt(0))
      w += face.advance(glyph) * 16
    }
    return Math.ceil(w)
  }
  const condition = (text, id) => {
    // A valid molecule in the middle field is still a legacy agent drawing.
    // An explicit "|" always denotes text, even when the first field is SMILES.
    if (text && !text.includes('|') && /^[\w@%=+#.\-:\[\]()\\/*]+$/.test(text)) {
      try {
        return { agent: molecule(text, id), span: 270 }
      } catch {}
    }
    const fields = text.split('|').map((s) => s.trim())
    if (fields.length > 2 || fields.some((s) => s.length > 120 || /[\x00-\x08\x0b-\x1f]/.test(s)))
      throw Error('Invalid reaction conditions')
    return { above: fields[0], below: fields[1], span: Math.max(270, ...fields.map((s) => widthOf(s) + 52)) }
  }
  const lines = []
  let next = 0
  function layoutRow(parts) {
    // A > cond1 > B > cond2 > C is also accepted as an explicitly symbolic
    // schematic. Never mix a placeholder with inferred atomic structures.
    const species = parts.filter((_, i) => i % 2 === 0)
    const symbolic =
      !single && species.every((s) => /^[A-Z]$/.test(s)) && species.some((s) => !/[BCNOFPSI]/.test(s))
    const speciesAt = (i) =>
      symbolic
        ? {
            shapes: '',
            labels: '<text x="170" y="112" font-size="22" text-anchor="middle">' + species[i] + '</text>'
          }
        : molecule(species[i], single ? 'mol' : 'species' + next + '_' + i)
    let row = { start: speciesAt(0), steps: [], width: 340 }
    for (let i = 1; i < species.length; i++) {
      const id = next++,
        cond = condition(parts[2 * i - 1], 'agent' + id),
        end = speciesAt(i)
      if (row.width + cond.span + 340 > 3600) {
        if (!row.steps.length) throw Error('Condition too long')
        lines.push(row)
        row = { start: row.steps.at(-1).end, steps: [], width: 340 }
      }
      row.steps.push({ id, cond, end })
      row.width += cond.span + 340
    }
    lines.push(row)
  }
  for (const [i,parts] of rows.entries()) {
    try { layoutRow(parts) }
    catch { throw Object.assign(Error('Invalid SMILES reaction or molecule'), {line:sourceRows[i].line}) }
  }
  const w = Math.max(...lines.map((row) => row.width)) + (single ? 0 : 10),
    h = single ? 210 : 240 * lines.length
  if (w > 4096 || h > 4096 || w * h > 8000000) throw Error('Reaction layout exceeds limits')
  const shapes = [],
    connectors = [],
    labels = [],
    annotations = []
  const place = (m, id, x, y, scale = 1) => {
    const base =
      ' data-tuyan-node="' + id + '" transform="translate(' + x + ' ' + y + ') scale(' + scale + ')"'
    if (m.shapes)
      shapes.push(
        '<g' +
          base +
          ' data-tuyan-part="shape" stroke-linecap="round" stroke-linejoin="round">' +
          m.shapes +
          '</g>'
      )
    if (m.labels) labels.push('<g' + base + ' data-tuyan-part="label">' + m.labels + '</g>')
  }
  lines.forEach((row, line) => {
    const y = line * 240
    let x = (w - row.width - (single ? 0 : 10)) / 2,
      from = 'mol' + line + '_0'
    place(row.start, from, x, y)
    row.steps.forEach(({ id, cond, end }, j) => {
      const to = 'mol' + line + '_' + (j + 1),
        edge = 'reaction' + id
      const start = x + 350,
        finish = x + 340 + cond.span - 20,
        mid = (start + finish) / 2
      connectors.push(
        '<path id="edge_' +
          edge +
          '" data-tuyan-edge="' +
          edge +
          '" data-tuyan-from="' +
          from +
          '" data-tuyan-to="' +
          to +
          '" data-tuyan-arrow-kind="arrow" data-tuyan-part="shaft" d="M' +
          start +
          ' ' +
          (y + 145) +
          ' L' +
          finish +
          ' ' +
          (y + 145) +
          '" fill="none" stroke="#333333" stroke-width="2" marker-end="url(#marker_reaction)"/>'
      )
      if (cond.agent) place(cond.agent, 'agents' + id, mid - 93.5, y, 0.55)
      for (const [str, dy, side] of [
        [cond.above, 128, 'above'],
        [cond.below, 171, 'below']
      ])
        if (str)
          annotations.push(
            '<text x="' +
              mid +
              '" y="' +
              (y + dy) +
              '" fill="#242424" text-anchor="middle" font-size="16" data-tuyan-edge="' +
              edge +
              '" data-tuyan-part="label" data-tuyan-condition="' +
              side +
              '">' +
              escape(str) +
              '</text>'
          )
      x += 340 + cond.span
      place(end, to, x, y)
      from = to
    })
  })
  const defs = single
    ? ''
    : '<defs><marker id="marker_reaction" markerUnits="strokeWidth" markerWidth="8" markerHeight="8" viewBox="0 0 8 8" refX="7" refY="4" orient="auto" overflow="visible"><polygon id="arrow_reaction" points="7,4 1,1.5 1,6.5" fill="#333333"/></marker></defs>'
  const layers = { background: [], shapes, connectors, labels, annotations }
  // Keep OCL atom colours. Only style the reaction arrows and annotations.
  const paint = value => style ? value.replaceAll('#333333', style.strokes.color).replaceAll('#242424', style.text) : value
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '" viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '" font-family="Noto Sans">' +
    paint(defs) +
    Object.entries(layers)
      .map(([name, body]) => '<g data-tuyan-layer="' + name + '">' +
        (name === 'connectors' || name === 'annotations' ? paint(body.join('')) : body.join('')) + '</g>')
      .join('') +
    '</svg>'
  )
}
compile(workerData)
  .then((result) => {
    const output = typeof result === 'string' ? {svg: result} : result
    if (Buffer.byteLength(output.svg) > 2 * 1024 * 1024) throw Error('Vector result too large')
    parentPort.postMessage(output)
  })
  .catch((error) => {
    const line = error.line || Number(error.message?.match(/\bline\s+(\d+)/i)?.[1])
    const businessCode = error.businessCode
    const detail = /^(FIGURE_|CAUSAL_DAG_|DIAGRAM_LAYOUT_|Mermaid |Invalid ELK |Unknown node |Invalid edge |Invalid graph )/.test(error.message)
      ? error.message.slice(0, 300) : 'Invalid or unsupported vector source'
    parentPort.postMessage({ error: detail, ...(Number.isSafeInteger(line) && line > 0 ? {line} : {}), businessCode })
  })
