import {createRequire} from 'node:module'
import {historicalSources} from './retired-card-evidence.mjs'
import {productBundle} from './execution-capability.mjs'
import {evidenceStatusLines} from '../packages/api/src/card-presentation.mjs'

export async function collectSourceReview() {
  const web = await productBundle(`
    import React from './apps/web/node_modules/react/index.js';
    import {renderToStaticMarkup} from './apps/web/node_modules/react-dom/server.node.js';
    import {ModelSpecifications} from './apps/web/src/components/ModelSpecifications.jsx';
    export {STATIC_MODEL_REGISTRY} from './apps/web/src/lib/staticModelCatalog.js';
    export {modelCardSpecifications} from './apps/web/src/lib/modelCardSpecifications.js';
    export {modelSourceRows} from './apps/web/src/lib/modelCardSources.js';
    export {sourceTitle} from './packages/api/src/card-presentation.mjs';
    export const markup=(provider,model)=>renderToStaticMarkup(React.createElement(ModelSpecifications,{provider,model}));
  `)
  const {JSDOM}=createRequire(new URL('../apps/web/package.json',import.meta.url))('jsdom')
  const current={web:[],mini:historicalSources(),notices:[]}
  globalThis.React=createRequire(new URL('../apps/web/package.json',import.meta.url))('react')
  const dom=new JSDOM('')
  for(const [provider,entry] of Object.entries(web.STATIC_MODEL_REGISTRY)) for(const model of entry.models) {
    const data=web.modelCardSpecifications(provider,model),card=provider+'/'+model.id,rows=web.modelSourceRows(data)
    dom.window.document.body.innerHTML=web.markup(provider,model)
    const tooltips=[...dom.window.document.querySelectorAll('.model-modality-icon')].map(el=>el.title)
    const text=evidenceStatusLines(tooltips.map(tooltip => ({tooltip})), data.fields, [data.context, data.maxOutput])
    current.web.push({card,name:data.sourceModel.displayName,rows,text,tooltips})
    if(data.lifecycle?.state==='scheduled') current.notices.push({card,name:data.sourceModel.displayName,rows:data.lifecycle.sourceUrl ? [{url:data.lifecycle.sourceUrl,label:'下线公告 · '+web.sourceTitle(data.lifecycle.sourceUrl)}] : []})
  }
  dom.window.close()
  return current
}
