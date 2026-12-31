import additions from './fixtures/new-models-20261130.json' with {type:'json'}
import december from './fixtures/catalog-20261207.json' with {type:'json'}
import december31 from './fixtures/catalog-20261231.json' with {type:'json'}
import december28 from './fixtures/catalog-20261228.json' with {type:'json'}
import december21 from './fixtures/catalog-20261221.json' with {type:'json'}
const laterIds = [...additions, ...december.models, ...december21.models, ...december28.models, ...december31.models].filter(row => row.provider === 'tokendance').map(row => row.id).sort()
export function priorTokenDanceModels(models) {
  return models.filter(model => !laterIds.includes(model.id))
}
// Gateway tests run without a TS loader. Reuse Core's installed
// loader only for the real in-memory runtime, preserving each package's command.
import {createRequire} from 'node:module';
const require = createRequire(new URL('../apps/paperbanana-api/package.json', import.meta.url));
const {tsImport} = require('tsx/esm/api');
export async function tokenDanceTestRuntime(mode) {
  const {createRefineRuntime} = await tsImport('./refine-runtime.mjs', import.meta.url);
  return createRefineRuntime({startServer:false,tokenDanceCatalogMode:mode});
}
