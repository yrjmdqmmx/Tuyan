// Intern ordered JSON values. Object key order is part of the published data.
function dictionary() {
  const values = [], indices = new Map()
  function index(value) {
    const key = JSON.stringify(value)
    if (!indices.has(key)) {
      indices.set(key, values.length)
      values.push(value)
    }
    return indices.get(key)
  }
  return { values, index }
}

const defaultFields = {
  checkedAt: '2026-09-22',
  transport: {},
  clearFields: [],
  samplingFields: ['temperature', 'top_p', 'top_k'],
  disabledEffortValues: ['none', 'off'],
}
const identityFields = new Set(['id', 'sourceUrls', 'modelIds'])

// Audited IDs and source URLs often contain the exact API model ID. Preserve
// the literal prefix and suffix (including case and punctuation) around it.
function textPattern(text, model) {
  const offset = model ? text.indexOf(model) : -1
  return offset < 0 ? text : [text.slice(0, offset), text.slice(offset + model.length)]
}

export function packThinkingProfiles(profiles) {
  const fragments = dictionary(), templates = dictionary()
  const idPatterns = dictionary(), urls = dictionary(), sources = dictionary()
  const ids = [], models = [], sourceLists = [], profileTemplates = []
  for (const profile of profiles) {
    const parts = [], defaults = []
    function flushDefaults() {
      if (defaults.length) parts.push(fragments.index(defaults.join(',')))
      defaults.length = 0
    }
    // Store runs of default fields once. Each nondefault field (including an
    // entire controls array) is one ordered JSON fragment shared by templates.
    // The identity placeholders retain their positions when filled at runtime.
    for (const [key, value] of Object.entries(JSON.parse(JSON.stringify(profile)))) {
      const identity = identityFields.has(key)
      const json = identity ? 'null' : JSON.stringify(value)
      const fragment = JSON.stringify(key) + ':' + json
      if (identity || value === false || json === JSON.stringify(defaultFields[key])) {
        defaults.push(fragment)
      } else {
        flushDefaults()
        parts.push(fragments.index(fragment))
      }
    }
    flushDefaults()
    const model = profile.modelIds[0]
    const id = textPattern(profile.id, model)
    ids.push(typeof id === 'string' ? id : idPatterns.index(id))
    models.push(profile.modelIds.length === 1 ? model : profile.modelIds)
    sourceLists.push(sources.index(profile.sourceUrls.map(url => urls.index(textPattern(url, model)))))
    profileTemplates.push(templates.index(parts))
  }
  return {
    fragments: fragments.values, templates: templates.values,
    // Keep identifiers and model names adjacent within the gzip window.
    ids, idPatterns: idPatterns.values, models,
    urls: urls.values, sources: sources.values, sourceLists, profileTemplates,
  }
}
