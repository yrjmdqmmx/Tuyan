type PackedThinkingProfiles = {
  fragments: string[]
  templates: number[][]
  idPatterns: [string, string][]
  urls: (string | [string, string])[]
  sources: number[][]
  ids: (string | number)[]
  models: (string | string[])[]
  sourceLists: number[]
  profileTemplates: number[]
}

function unpackThinkingProfiles(data: PackedThinkingProfiles): any[] {
  // Each template is private JSON in the original field order. Parse it anew
  // per profile so even deeply nested controls and defaults are independently owned.
  const templates = data.templates.map(parts =>
    '{' + parts.map(index => data.fragments[index]).join(',') + '}')
  function expand(text: string | [string, string], model: string) {
    return typeof text === 'string' ? text : text[0] + model + text[1]
  }
  return data.models.map((models, row) => {
    const profile = JSON.parse(templates[data.profileTemplates[row]])
    const modelIds = typeof models === 'string' ? [models] : models.slice()
    const id = data.ids[row]
    profile.id = typeof id === 'string' ? id : expand(data.idPatterns[id], modelIds[0])
    profile.modelIds = modelIds
    profile.sourceUrls = data.sources[data.sourceLists[row]].map(index => expand(data.urls[index], modelIds[0]))
    return profile
  })
}
