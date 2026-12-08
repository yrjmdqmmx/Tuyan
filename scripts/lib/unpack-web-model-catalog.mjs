// This function is embedded verbatim in the standalone Web module. Resolve delta
// chains on reference lists, before allocating any of the public containers.
export function __unpackModelCatalog(data) {
  const { isArray } = Array
  const { parseInt: parseInteger } = Number
  function references(text) {
    return text ? text.split('.').map(value => parseInteger(value, 36)) : []
  }
  const nodes = data.nodes.map(node => {
    if (typeof node !== 'string') return node
    if (node.startsWith('~:')) {
      const end = node.indexOf(':', 2)
      return [3, parseInteger(node.slice(2, end), 36), node.slice(end + 1)]
    }
    if (node.startsWith('^')) {
      const [base, positions, values] = node.slice(1).split(':')
      return [5, parseInteger(base, 36), references(positions), references(values)]
    }
    return node.startsWith('~') ? references(node.slice(1)) : node
  })
  function resolveDelta(index) {
    const node = nodes[index]
    if (!isArray(node) || node[0] !== 5) return node
    const [, base, positions, values] = node
    const resolved = resolveDelta(base).slice()
    const start = resolved[0] === 1 ? 1 : 2
    for (let i = 0; i < positions.length; i++) resolved[start + positions[i]] = values[i]
    nodes[index] = resolved
    return resolved
  }
  for (let i = 0; i < nodes.length; i++) resolveDelta(i)

  const keyLists = []
  function decode(index) {
    const node = nodes[index]
    if (!isArray(node)) return node
    if (node[0] === 3) return nodes[index] = decode(node[1]) + node[2]
    if (node[0] === 6) return node[1]
    if (node[0] === 1) {
      const array = []
      for (let i = 1; i < node.length; i++) array.push(decode(node[i]))
      return array
    }
    // Key lists are private. A public array with the same wire index still
    // takes the fresh allocation above, including when it belongs to a model.
    const keys = keyLists[node[1]] ??= decode(node[1])
    const object = {}
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i], value = decode(node[i + 2])
      if (key === '__proto__') Object.defineProperty(object, key, { value, enumerable: true, writable: true, configurable: true })
      else object[key] = value
    }
    return object
  }
  return decode(data.root)
}
