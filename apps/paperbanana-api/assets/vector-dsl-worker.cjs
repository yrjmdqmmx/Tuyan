const { parentPort, workerData } = require('node:worker_threads')
async function compile({ engine, content }) {
  if (engine === 'graphviz') {
    const { instance } = await import('@viz-js/viz')
    const viz = await instance()
    const result = viz.render(content, { format: 'svg', engine: 'dot' })
    if (result.status !== 'success') throw Error('Invalid DOT')
    const svg = result.output.slice(result.output.indexOf('<svg'))
    if (/<(?:a|image|script|foreignObject)\b|\b(?:xlink:href|href|on\w+)\s*=/i.test(svg))
      throw Error('External or interactive DOT content')
    return svg
  }
  const { Molecule } = await import('openchemlib')
  const parts = content.split('>')
  if (![1, 3].includes(parts.length) || !parts[0] || !parts.at(-1) || content.length > 4096)
    throw Error('Invalid SMILES')
  const molecule = (s, id) => {
    if (!/^[\w@%=+#.\-:\[\]()\\/*]+$/.test(s)) throw Error('Invalid SMILES')
    const m = Molecule.fromSmiles(s)
    if (!m.getAllAtoms() || m.getAllAtoms() > 220) throw Error('Molecule size out of range')
    return m.toSVG(340, 210, id, { suppressChiralText: true })
  }
  if (parts.length === 1) return molecule(parts[0], 'mol')
  const a = molecule(parts[0], 'reactants'),
    b = molecule(parts[2], 'products')
  const agents = parts[1] ? molecule(parts[1], 'agents') : ''
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="240" viewBox="0 0 960 240"><g>' +
    a +
    '</g><path d="M350 145 H590 M578 139 L590 145 L578 151" fill="none" stroke="#333"/><g transform="translate(610 0)">' +
    b +
    '</g>' +
    (agents ? '<g transform="translate(380 0) scale(0.55)">' + agents + '</g>' : '') +
    '</svg>'
  )
}
compile(workerData)
  .then((svg) => {
    if (Buffer.byteLength(svg) > 2 * 1024 * 1024) throw Error('Vector result too large')
    parentPort.postMessage({ svg })
  })
  .catch(() => parentPort.postMessage({ error: 'Invalid or unsupported vector source' }))
