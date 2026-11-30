// Historical picker counts include the previously compatible rows plus the exact
// reviewed additions whose disabled cards are now visible.
const cases = require('./fixtures/new-models-20261130.json')
const pending = new Set(cases.filter(row => !row.selectable).map(row => row.provider + '/' + row.id))
exports.listedModels = (provider, partition) => [
  ...partition.compatible,
  ...partition.incompatible.filter(model => pending.has(provider + '/' + model.id)),
]
