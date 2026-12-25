import { ui } from '../lib/siteText.js';
// Pure vector admission used by both BYOK submission and managed requotes.
// Keep this independent of credentials, execution, catalog and network code.
import {explicitVectorSource,smartPlot,TIKZ_UNAVAILABLE} from '../../../../packages/api/src/smart-vector.js';
import {getFigureType} from '../../../../packages/figure-taxonomy/src/index.js';
import {VECTOR_ENGINES,ADVANCED_VECTOR_ENGINES} from './workspaceVector.js';
import {normalizePublicationPaletteId} from './publicationPalettes.js';
import {vectorStyle} from './vectorStyle.js';
import {vectorErrorMessage} from './vectorErrors.js';

const ENGINE_IDS=new Set([...VECTOR_ENGINES,...ADVANCED_VECTOR_ENGINES].map(([id])=>id));
/** Phase 1B `figureData.options` the user chose, limited to values the plot contract accepts. */
export function publicationOptions(style,figureTypeId) {
  if(!style||typeof style!=='object')return null;
  const out={};
  const palette=normalizePublicationPaletteId(style.palette);
  if(palette)out.palette=palette;
  if(figureTypeId==='bar'&&['vertical','horizontal'].includes(style.orientation))out.orientation=style.orientation;
  for(const key of ['showGrid','showValues','transparent'])if(typeof style[key]==='boolean')out[key]=style[key];
  if([300,600].includes(style.dpi))out.dpi=style.dpi;
  if(Number.isFinite(style.widthMm)&&style.widthMm>=10&&style.widthMm<=1000)out.widthMm=style.widthMm;
  return Object.keys(out).length?out:null;
}
/**
 * Generation path for one run (SYNC.md Phase 2). New vector figures use
 * smart-v2 with the chosen engine; PNG runs, SVG modifications and data
 * figures without supplied material keep model-v1, which writes the plot
 * from the description instead of requiring rows or tables.
 */
export function workspaceVectorRoute(run,{edit=false}={}) {
  const input=run.input,s=input.settings[input.mode];
  if(run.path!=='svg'||edit)return {generationPath:'model-v1'};
  const syntax=explicitVectorSource(input.text)?.engine;
  if(s.vectorEngine==='tikz'||syntax==='tikz')throw Error(TIKZ_UNAVAILABLE);
  let engine=s.vectorEngine==='mermaid'?'elk':ENGINE_IDS.has(s.vectorEngine)?s.vectorEngine:'auto';
  if(syntax==='mermaid'&&engine==='auto')engine='elk';
  const kind=getFigureType(s.figureTypeId)?.kind;
  if((syntax&&engine!=='auto'&&engine!==syntax&&!(engine==='elk'&&syntax==='mermaid'))||
    (kind==='data'&&(syntax||!['plot','auto'].includes(engine)))||
    (kind==='composite'&&syntax)||(['schematic','composite'].includes(kind)&&engine==='plot')){
    throw Error(vectorErrorMessage('VECTOR_ENGINE_CONFLICT'));
  }
  const materials=input.attachments.filter(a=>a.purpose!=='source');
  if(kind==='data'&&!materials.length){
    if(engine==='auto')return {generationPath:'model-v1'};
    throw Error(ui('数据图指定矢量引擎时需要附带 CSV、TSV 或 XLSX 数据材料；也可把矢量引擎改回“自动”。'));
  }
  return {generationPath:'smart-v2',vectorEngine:engine};
}
// Requotes may change only the vector choices. The uploaded ids, task input,
// tier and operation key remain those of the same unsubmitted run.
export function managedVectorFields(run, choices = {}) {
  const {input}=run, original=input.settings[input.mode];
  const settings={...original,...choices};
  if(!['auto','plot','elk','smiles','llm-svg','graphviz','mermaid',undefined].includes(settings.vectorEngine))
    throw Error(ui('托管矢量绘图不支持原引擎，请重新选择。'));
  const route=workspaceVectorRoute({...run,input:{...input,settings:{[input.mode]:settings}}});
  if(route.generationPath!=='smart-v2')throw Error(ui('托管统计图请上传自己的 CSV、TSV 或 XLSX 数据材料。'));
  if(getFigureType(settings.figureTypeId)?.kind==='composite')throw Error(ui('托管矢量绘图暂不支持组合图，请选择单一图型。'));
  const figureStyle=vectorStyle(settings);
  const plot=smartPlot({...route,figureTypeId:settings.figureTypeId,requirements:input.text,materialFiles:input.attachments});
  return {...route,figureStyle,taskName:plot?'plot':'diagram',
    ...(plot?{figureData:{options:publicationOptions({...settings.figureStyle,...figureStyle},settings.figureTypeId)}}:{})};
}
export function isNewVectorRun(run) {
  return run.path==='svg' && run.kind==='generate' && !run.parentId && !run.history && !run.accepted &&
    !run.execution?.jobId && (!run.status || run.status==='submitting') && !run.input.attachments.some(a=>a.purpose==='source');
}
