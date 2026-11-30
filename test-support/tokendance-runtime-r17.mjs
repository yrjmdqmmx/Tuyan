import assert from 'node:assert/strict'
import additions from './fixtures/new-models-20261130.json' with {type:'json'}
const pending = additions.filter(row => row.provider === 'tokendance').map(row => row.id).sort()
export function priorTokenDanceModels(models) {
  const directoryOnly = models.filter(model => pending.includes(model.id))
  assert.deepEqual(directoryOnly.map(model => model.id).sort(), pending)
  for (const model of directoryOnly) {
    assert.equal(model.selectable, false, model.id)
    assert.equal(model.disabledReason, '在线目录已发现；此型号的调用适配尚未核对', model.id)
  }
  return models.filter(model => !pending.includes(model.id))
}
// Gateway and compiled Mini tests run without a TS loader. Reuse Core's installed
// loader only for the real in-memory runtime, preserving each package's command.
import {createRequire} from 'node:module';
const require = createRequire(new URL('../apps/paperbanana-api/package.json', import.meta.url));
const {tsImport} = require('tsx/esm/api');
export async function tokenDanceTestRuntime(mode) {
  const {createRefineRuntime} = await tsImport('./refine-runtime.mjs', import.meta.url);
  return createRefineRuntime({startServer:false,tokenDanceCatalogMode:mode});
}
