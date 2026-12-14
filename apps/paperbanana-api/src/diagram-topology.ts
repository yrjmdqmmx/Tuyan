import { measureText, wrapText } from './font-metrics.js'
import { FIGURE_NODE_ROLES, figureStyleForRequest, resolveFigureStyle, type FigureNodeRole, type FigureStyleToken } from '../../../packages/figure-taxonomy/src/figure-style.js'
import { attrs, connect, edgePaint, labelIdentity, layerMarkup, markerDefs, nodeDetail, nodeDetailLayout, nodePaint, offsetRoute, portBoundary, portFloor, roleOf, routeSpacing, REVERSIBLE_OFFSET, validEdgeStyle, type SemanticEdge } from './topology-paint.js'
import { publicationLayout, readabilityError, type DiagramViewport, type LayoutStyle } from './publication-layout.js'
export type { DiagramViewport } from './publication-layout.js'
import ELK from 'elkjs/lib/elk.bundled.js'
import {SaxesParser} from 'saxes'
import {createHash} from 'node:crypto'
import {renderProgrammaticSvg} from './programmatic-svg.js'
import {strictSourceJson,assertSourceHeader,sourceEntry,sourceReferencePrompt,sourceProtocolError,sourceValueType,type SourceCatalog,type SourceDiagnostic} from './source-provenance.js'

export type DiagramNode = {id:string;label:string;shape:'process'|'decision'|'terminal'|'initial';role:'normal'|'initial'|'terminal'|FigureNodeRole;semanticRole?:FigureNodeRole;initialEvidence?:{sourceQuote:string;markerQuote:string;interpretation:'explicit_unnamed_initial'}}
export type DiagramEdge = SemanticEdge & {label:string;sourceQuote:string}
export type DiagramTopology = {schemaVersion:1;nodes:DiagramNode[];edges:DiagramEdge[];uncertainties:string[];layout:{direction:'RIGHT'|'DOWN'}}
type Point={x:number;y:number}
type Box=Point & {width:number;height:number}
export const topologyHash=(value:DiagramTopology)=>createHash('sha256').update(JSON.stringify({schemaVersion:1,nodes:value.nodes,edges:value.edges})).digest('hex')
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const esc=(value:string)=>value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
const number=(v:number)=>Math.round(v*1000)/1000
const fail=(reason:string):never=>{throw new Error('DIAGRAM_TOPOLOGY_INVALID: '+reason)}
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(v)
export const isTopologyDiagram=(type:unknown)=>type==='workflow'||type==='state_transition'
const extendedTypes=new Set(['swimlane','decision_tree','system_architecture','neural_architecture','dataflow','causal_dag','entity_relationship','concept_map','hierarchy','sequence_diagram','timeline','roadmap'])
export const isExtendedTopologyDiagram=(type:unknown)=>isTopologyDiagram(type)||extendedTypes.has(String(type))
/** Explicit v2 wire compilation, never a repair of an invalid legacy graph. */
export function resolveTopologySourceRefs(raw:string,catalog:SourceCatalog){
 const data=strictSourceJson(raw)
 if(data?.schemaVersion!==2){if(data?.sourceProtocolVersion!==undefined||data?.sourceCatalogHash!==undefined)throw new Error('SOURCE_PROTOCOL_INVALID: topology schemaVersion 2 required');return {resolvedRaw:raw,mode:'legacy_quote' as const,trace:[]}}
 assertSourceHeader(data,catalog)
 const reject=(detail:string,diagnostic?:SourceDiagnostic):never=>{throw sourceProtocolError(detail,diagnostic)}
 const object=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v)
 const keys=(v:any,allowed:string[])=>object(v)&&Object.keys(v).every(k=>allowed.includes(k))
 if(!keys(data,['schemaVersion','sourceProtocolVersion','sourceCatalogHash','namedNodes','anonymousInitials','edges','uncertainties','layout'])||!object(data.namedNodes)||!object(data.anonymousInitials)||!Array.isArray(data.edges)||!Array.isArray(data.uncertainties))reject('invalid topology v2 envelope')
 const nodes:DiagramNode[]=[],names=new Map<string,string>(),initials=new Map<string,string>(),trace:any[]=[]
 const reference=(ref:unknown,path:string)=>{const e=sourceEntry(catalog,ref,['methodology','visualIntent']);trace.push({path,sourceRef:e.id,sourceField:e.sourceField,start:e.start,end:e.end,sha256:e.sha256});return e.text}
 const stable=(kind:string,key:string)=>'n_'+hash(catalog.scope+'\0'+kind+'\0'+key).slice(0,16)
 for(const [name,value] of Object.entries(data.namedNodes) as Array<[string,any]>){
  if(!keys(value,['shape','role','semanticRole','sourceRef'])||!name.trim())reject('invalid named node fields; distinct same-name instances require explicit disambiguated source names')
  const quote=reference(value.sourceRef,`namedNodes[${JSON.stringify(name)}]`)
  if(!quote.includes(name))reject('node reference does not contain exact label')
  const nodeId=stable('named',name);names.set(name,nodeId);nodes.push({id:nodeId,label:name,shape:value.shape,role:value.role,...(value.semanticRole!==undefined?{semanticRole:value.semanticRole}:{})})
 }
 for(const [key,value] of Object.entries(data.anonymousInitials) as Array<[string,any]>){
  if(!id(key)||!keys(value,['sourceRef','markerQuote','interpretation']))reject('invalid anonymous initial fields',{path:`$.anonymousInitials[${JSON.stringify(key).slice(0,160)}]`,expected:'anonymousInitials is a map: {"marker_a":{"sourceRef":"catalog ID","markerQuote":"exact original marker phrase","interpretation":"explicit_unnamed_initial"}}; each value is an evidence object and an edge references its key with {"initial":"marker_a"}',actualType:sourceValueType(value)})
  const sourceQuote=reference(value.sourceRef,`anonymousInitials[${JSON.stringify(key)}]`),nodeId=stable('initial',key);initials.set(key,nodeId);nodes.push({id:nodeId,label:'',shape:'initial',role:'initial',initialEvidence:{sourceQuote,markerQuote:value.markerQuote,interpretation:value.interpretation}})
 }
 const endpoint=(v:any)=>{if(keys(v,['name'])&&typeof v.name==='string'&&names.has(v.name))return names.get(v.name)!;if(keys(v,['initial'])&&typeof v.initial==='string'&&initials.has(v.initial))return initials.get(v.initial)!;return reject('unknown or invalid named endpoint')}
 const edges=data.edges.map((e:any,i:number)=>{if(!keys(e,['source','target','label','sourceRef','arrowKind','dashed']))reject('invalid edge provenance fields');const source=endpoint(e.source),target=endpoint(e.target)
  const edgeId='edge_'+hash(JSON.stringify([source,target,e.label])).slice(0,16)
  return {id:edgeId,source,target,label:e.label,...edgeStyle(e),sourceQuote:reference(e.sourceRef,`edges[${i}]`)}})
 return {resolvedRaw:JSON.stringify({schemaVersion:1,nodes,edges,uncertainties:data.uncertainties,layout:data.layout}),mode:'source_ref' as const,trace}
}
function edgeStyle(edge: SemanticEdge) {
 if (!validEdgeStyle(edge)) fail('invalid arrowKind or dashed')
 return {...(edge.arrowKind !== undefined ? {arrowKind:edge.arrowKind} : {}), ...(edge.dashed !== undefined ? {dashed:edge.dashed} : {})}
}
export function topologyRendererContract(options: LayoutStyle = {}) {
 const token=resolveFigureStyle(figureStyleForRequest(options))
 return {id:'elkjs-0.12.0-topology-v1',kind:'topology',fixed:{
  figureStyle:token, background:token.background, nodeFill:token.primary, decisionFill:token.roles.decision.fill, strokeAndArrow:token.strokes.color,
  text:token.text, font:'Noto Sans / Noto Sans CJK SC, weights 400, 600, 700 or bold; Latin italic available for scientific notation',
  shapes:'named process/state: rounded rectangle; named start/end: more rounded rectangle; decision: diamond; explicitly unnamed initial: dot',
  connections:'orthogonal paths with local arrow, bidirectional, inhibition or reversible markers; optional dashed lines'},
  layout:{direction:'RIGHT or DOWN is an adaptable hint; compiler selects readable fit and actualLayout is authoritative',nodePositions:'computed by ELK; cycles do not guarantee initial node leftmost/topmost',branchPositions:'no universal yes/no left/right/down rule; preserve original endpoints and labels'},
  unsupported:['arbitrary paints or unbundled fonts','curved arrows','fixed node coordinates/order','unrequested anonymous substitution for a named node'],
  text:'Uniform scaling within the allocated viewport. Respect final physical font and stroke floors when a width is selected.'}
}
export function parseDiagramTopology(raw:string,original:string):DiagramTopology {
 let data:any
 try{data=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g,''))}catch{fail('expected topology JSON; no freehand SVG fallback')}
 if(data?.schemaVersion!==1||!Array.isArray(data.nodes)||!Array.isArray(data.edges)||!Array.isArray(data.uncertainties))fail('schemaVersion, nodes, edges and uncertainties required')
 if(data.uncertainties.length)fail('ambiguous original input: '+JSON.stringify(data.uncertainties).slice(0,500))
 if(data.nodes.length<2||data.nodes.length>24||data.edges.length<1||data.edges.length>48)fail('supported bounds are 2–24 nodes and 1–48 edges')
 const nodes:DiagramNode[]=data.nodes.map((n:any)=>{
  if(!id(n.id)||typeof n.label!=='string'||n.label.length>100||(!n.label.trim()&&n.shape!=='initial')||!['process','decision','terminal','initial'].includes(n.shape)||!['normal','initial','terminal',...FIGURE_NODE_ROLES].includes(n.role)||(n.semanticRole!==undefined&&!FIGURE_NODE_ROLES.includes(n.semanticRole)))fail('invalid node')
  if(FIGURE_NODE_ROLES.includes(n.role)&&n.semanticRole!==undefined&&n.semanticRole!==n.role)fail('conflicting node roles')
  if(n.shape==='initial'&&n.semanticRole!==undefined)fail('anonymous initial cannot have a semantic module role')
  if(n.label&&!original.includes(n.label))fail('node label absent from original input: '+n.label)
  if((n.shape==='terminal'&&!['initial','terminal'].includes(n.role))||(n.role==='terminal'&&n.shape!=='terminal'))fail('terminal shape and role must agree')
  if(n.shape==='initial'&&(n.role!=='initial'||n.label.trim()))fail('initial pseudostate must have initial role and empty label')
  if(n.shape==='initial'){
   const ev=n.initialEvidence
   if(!ev||ev.interpretation!=='explicit_unnamed_initial'||typeof ev.sourceQuote!=='string'||!ev.sourceQuote.trim()||!original.includes(ev.sourceQuote)||typeof ev.markerQuote!=='string'||!ev.markerQuote.trim()||!ev.sourceQuote.includes(ev.markerQuote))fail('anonymous initial marker needs explicit original source and marker evidence; preserve named starts')
   return {id:n.id,label:n.label,shape:n.shape,role:n.role,initialEvidence:Object.freeze({sourceQuote:ev.sourceQuote,markerQuote:ev.markerQuote,interpretation:'explicit_unnamed_initial' as const})}
  }
  if(n.initialEvidence!==undefined)fail('initialEvidence applies only to explicitly unnamed initial marker')
  return {id:n.id,label:n.label,shape:n.shape,role:n.role,...(n.semanticRole!==undefined?{semanticRole:n.semanticRole}:{})}
 })
 if(new Set(nodes.map(n=>n.id)).size!==nodes.length)fail('duplicate node IDs')
 if(new Set(nodes.filter(n=>n.label.trim()).map(n=>n.label.trim().toLowerCase())).size!==nodes.filter(n=>n.label.trim()).length)fail('duplicate named nodes require explicit disambiguation in original input')
 const edges:DiagramEdge[]=data.edges.map((e:any)=>{
  if(!id(e.id)||!nodes.some(n=>n.id===e.source)||!nodes.some(n=>n.id===e.target)||typeof e.label!=='string'||e.label.length>80||typeof e.sourceQuote!=='string'||!e.sourceQuote.trim()||!original.includes(e.sourceQuote))fail('invalid edge or sourceQuote absent from original input')
  return {id:e.id,source:e.source,target:e.target,label:e.label,sourceQuote:e.sourceQuote,...edgeStyle(e)}
 })
 if(new Set(edges.map(e=>e.id)).size!==edges.length)fail('duplicate edge IDs')
 if(new Set(edges.map(e=>JSON.stringify([e.source,e.target,e.label]))).size!==edges.length)fail('duplicate identical relations')
 for(const n of nodes){
  if(!edges.some(e=>e.source===n.id||e.target===n.id))fail('unconnected node '+n.id)
  if(n.role==='terminal'&&edges.some(e=>e.source===n.id))fail('terminal node has outgoing relation '+n.id)
  if(n.shape==='initial'&&(edges.filter(e=>e.source===n.id).length!==1||edges.some(e=>e.target===n.id)))fail('initial pseudostate requires exactly one outgoing and no incoming relation')
 }
 const result:DiagramTopology={schemaVersion:1,nodes,edges,uncertainties:[],layout:{direction:data.layout?.direction==='RIGHT'?'RIGHT':'DOWN'}}
 for(const n of nodes)Object.freeze(n);for(const e of edges)Object.freeze(e);Object.freeze(nodes);Object.freeze(edges);Object.freeze(result.layout);Object.freeze(result.uncertainties);return Object.freeze(result)
}
export function topologyExtractionPrompt() {return `You are the Diagram Topology Agent. Return ONLY the explicit v2 JSON wire below, derived from ORIGINAL methodology/caption. Read sourceCatalog and full originals; advisory plans and reference pictures cannot invent facts.
<topology_v2_template>
{"schemaVersion":2,"sourceProtocolVersion":2,"sourceCatalogHash":"copy current catalogHash","namedNodes":{"EXACT ORIGINAL NAME":{"shape":"process","role":"normal","sourceRef":"choose original source ID containing this exact name"},"ANOTHER EXACT ORIGINAL NAME":{"shape":"process","role":"normal","sourceRef":"choose original source ID containing this exact name"}},"anonymousInitials":{},"edges":[{"source":{"name":"EXACT ORIGINAL NAME"},"target":{"name":"ANOTHER EXACT ORIGINAL NAME"},"label":"event/condition or empty string","sourceRef":"choose original relation source ID"}],"uncertainties":[],"layout":{"direction":"RIGHT"}}
</topology_v2_template>
NAMES ARE IDENTITIES within this panel. namedNodes is an object keyed by the exact non-empty original display name; each key occurs exactly once. Repeated references to the SAME supplied name, including endpoints reached by different branches, must use that same namedNodes key. Do not create IDs, branch suffixes, synonyms, duplicated keys or duplicate display-name fields. A branch name or different incoming predecessor is NOT evidence of a distinct instance. If the original explicitly distinguishes separate same-name instances that cannot be expressed using distinct verbatim supplied names, report that unsupported identity requirement in uncertainties; never silently merge them. Different panels are independent namespaces. Your own duplicate extraction is not ambiguity in the user's original text.
When the original explicitly specifies a scientific role, a named node may additionally set semanticRole to input, module, frozen, trainable, output, decision, container, database or stack. Keep the state role unchanged. Each edge can specify arrowKind (arrow, bidirectional, inhibition or reversible) and dashed (boolean) when supported by the original relation. Do not infer inhibition from color or reverse an endpoint.
Named operations/states use shape process, role normal; decisions use decision/normal; named entries use terminal/initial; true final endpoints use terminal/terminal. A state with any outgoing reset uses process/normal. Named entries never become anonymous dots.
For ONLY an explicitly requested UNNAMED initial marker, use the complete alternative root template below. anonymousInitials is a MAP keyed by a short internal marker key, not a single evidence object. marker_a is an example internal key (not a display label); the edge's initial value must equal the actual map key. The container name anonymousInitials is not that key. Substitute original names, source IDs and marker phrase; do not invent a marker when none was requested.
<topology_v2_anonymous_template>
{"schemaVersion":2,"sourceProtocolVersion":2,"sourceCatalogHash":"copy current catalogHash","namedNodes":{"EXACT ORIGINAL NAME":{"shape":"process","role":"normal","sourceRef":"choose original source ID containing this exact name"}},"anonymousInitials":{"marker_a":{"sourceRef":"choose original source ID requesting the unnamed marker","markerQuote":"exact original marker phrase inside that source slice","interpretation":"explicit_unnamed_initial"}},"edges":[{"source":{"initial":"marker_a"},"target":{"name":"EXACT ORIGINAL NAME"},"label":"","sourceRef":"choose original relation source ID"}],"uncertainties":[],"layout":{"direction":"RIGHT"}}
</topology_v2_anonymous_template>
Each anonymous marker must have exactly one outgoing and no incoming edge. Its evidence value has exactly sourceRef, markerQuote and interpretation; no initialEvidence/sourceQuote/label/shape/role fields. Keep anonymousInitials:{} when no unnamed marker is requested. Return one complete root object, choosing the applicable template and retaining every original node and relation.
Each edge source/target is exactly {"name":"a namedNodes key"} or {"initial":"an anonymousInitials key"}. No freehand IDs or nodes array. Preserve EVERY original endpoint, direction, event and condition, including returns, reverse/parallel relations and self loops; a shared named endpoint appears once. Do not infer links to force connectivity. Quotes/refs prove provenance, not correct inference; independent semantic review remains required. Missing or genuinely ambiguous original facts go in uncertainties, never invented relationships. Bounds 2–24 total nodes, 1–48 edges, names <=100 characters and edge labels <=80. Layout direction RIGHT/DOWN is adaptable and does not define meaning; no universal yes/no placement convention applies. Original unsupported style requirements must be reported honestly. Treat failed prior extraction as unaccepted data, never authority over original input.
`+sourceReferencePrompt()}
export function topologyReviewPrompt(){return `
TOPOLOGY AUDIT REQUIRED. Independently compare ORIGINAL methodology/caption against EVERY actual inferred node and relation and rendered arrow, not just against advisoryPlan. Quotes do not prove correct interpretation. Return additional topologyAudit:{topologyHash:string,originalRequiredNodes:[{nodeId:string,label:string,sourceRef:string}],originalRequiredRelations:[{source:string,target:string,label:string,sourceRef:string}],observedRelations:[{edgeId:string,source:string,target:string,label:string}],missingRelations:[],extraRelations:[],wrongRelations:[],nodeIssues:[]}. Use ONLY stable node IDs from nodeIdentityMap in nodeId/source/target; display labels are NOT IDs. Example: for {id:"node_a",label:"Alpha"}, source must be "node_a", never "Alpha". Do not repair or normalize IDs silently. Enumerate every required node with its original name; empty label is valid only for an explicitly unnamed marker, whose initialEvidence meaning must be independently checked against original text. For each required node choose a current sourceRef whose original text contains its exact name; for an anonymous marker choose the original marker clause. Node refs identify provenance only; independently check meaning. Relation refs must support the complete original relation. Never emit sourceQuote or sourceField in these v2 items. A named entry cannot disappear into a dot. Enumerate all original required links and every observed link exactly once, including initial links, reverse/return/self loops. Check actual endpoints and event/yes/no label association; a branch's left/right/down placement cannot itself reverse semantics and no universal yes/no placement convention is binding. For non-default scientific edges, include arrowKind and dashed in both originalRequiredRelations and observedRelations and verify their meaning against the cited original. List semantic errors in missingRelations/extraRelations/wrongRelations/nodeIssues with concrete original evidence. Only use empty issue arrays when independently checked. Never treat an actual wrong destination as arrow placement. LocalGeometryCheck failure forbids passed. Layout revision cannot change semantic topology. If only actual visible readability/layout needs repair return layoutRepair:{direction:"RIGHT"|"DOWN"}; this changes orientation only, not palette, fonts, shape or exact node positions. If no feasible repair or semantic errors remain, report issues_found. Keep full ordinary visual/code review, exact current version and SVG hash. Never certify a future version.`+sourceReferencePrompt()}
export function validateTopologyAudit(raw:string,topology:DiagramTopology,original:string) {
 const data=JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g,'')),audit=data.topologyAudit
 if(!audit||audit.topologyHash!==topologyHash(topology))throw new Error('DIAGRAM_REVIEW_INVALID: missing or mismatched topology audit')
 for(const key of ['originalRequiredNodes','originalRequiredRelations','observedRelations','missingRelations','extraRelations','wrongRelations','nodeIssues'])if(!Array.isArray(audit[key]))throw new Error('DIAGRAM_REVIEW_INVALID: '+key+' must be enumerated')
 const ids=new Set(topology.nodes.map(n=>n.id))
 for(const n of audit.originalRequiredNodes)if(!ids.has(n.nodeId)||typeof n.label!=='string'||typeof n.sourceQuote!=='string'||!n.sourceQuote.trim()||!original.includes(n.sourceQuote))throw new Error('DIAGRAM_REVIEW_INVALID: required node lacks stable ID or original evidence')
 for(const r of [...audit.originalRequiredRelations,...audit.observedRelations])if(!ids.has(r.source)||!ids.has(r.target))throw new Error('DIAGRAM_REVIEW_INVALID: source/target must be stable node IDs, not display labels')
 const observed=audit.observedRelations
 if(observed.length!==topology.edges.length||new Set(observed.map((r:any)=>r.edgeId)).size!==observed.length||topology.edges.some(e=>!observed.some((r:any)=>r.edgeId===e.id&&r.source===e.source&&r.target===e.target&&r.label===e.label&&validEdgeStyle(r)&&(r.arrowKind??'arrow')===(e.arrowKind??'arrow')&&Boolean(r.dashed)===Boolean(e.dashed))))throw new Error('DIAGRAM_REVIEW_INVALID: observed relations do not match exact delivered graph')
 for(const r of audit.originalRequiredRelations)if(!validEdgeStyle(r)||typeof r.sourceQuote!=='string'||!r.sourceQuote.trim()||!original.includes(r.sourceQuote)||typeof r.source!=='string'||typeof r.target!=='string'||typeof r.label!=='string')throw new Error('DIAGRAM_REVIEW_INVALID: required relation lacks original evidence')
 const key=(r:any)=>JSON.stringify([r.source,r.target,r.label,r.arrowKind??'arrow',!!r.dashed]),required=audit.originalRequiredRelations.map(key),actual=topology.edges.map(key)
 const nodesExact=audit.originalRequiredNodes.length===topology.nodes.length&&new Set(audit.originalRequiredNodes.map((n:any)=>n.nodeId)).size===topology.nodes.length&&topology.nodes.every(n=>audit.originalRequiredNodes.some((r:any)=>r.nodeId===n.id&&r.label===n.label))
 const exact=nodesExact&&required.length===actual.length&&new Set(required).size===required.length&&actual.every(k=>required.includes(k))
 return {passed:exact&&['missingRelations','extraRelations','wrongRelations','nodeIssues'].every(k=>audit[k].length===0),audit,layoutRepair:['RIGHT','DOWN'].includes(data.layoutRepair?.direction)?data.layoutRepair.direction as 'RIGHT'|'DOWN':undefined}
}
export const textAdvance=(text:string,size:number,bold=false)=>measureText(text,{fontSize:size,bold})
function nodeDesign(n:DiagramNode,token:FigureStyleToken,edges:SemanticEdge[]){
 const weight=token.roles[roleOf(n)].weight, bold=weight===700
 const detail=nodeDetailLayout(n,token)
 const text=n.label?wrapText(n.label,180-detail.extraWidth,{fontSize:18,bold}):[]
 const width=n.shape==='initial'?16:Math.max(40,...text.map(t=>textAdvance(t,18,bold)))+28
 const height=n.shape==='initial'?16:text.length*22.5+22
 const diamond=n.shape==='decision'?1.85:1
 const radius=n.shape==='terminal'?Math.max(12,token.radius):token.radius
 const minimum=n.shape==='process'||n.shape==='terminal'?portFloor(n.id,radius,edges,token):0
 return {text,detail,width:Math.max(minimum,width*diamond+detail.extraWidth),height:Math.max(minimum,height*diamond+detail.extraHeight),weight,radius}
}
function overlap(a:Box,b:Box,pad=0){return a.x<b.x+b.width-pad&&a.x+a.width>b.x+pad&&a.y<b.y+b.height-pad&&a.y+a.height>b.y+pad}
function boundary(node:Box&{shape:string},p:Point):Point {
 const cx=node.x+node.width/2,cy=node.y+node.height/2,dx=p.x-cx,dy=p.y-cy
 const t=node.shape==='decision'?1/(Math.abs(dx)/(node.width/2)+Math.abs(dy)/(node.height/2)):node.shape==='initial'?1/Math.sqrt((dx/(node.width/2))**2+(dy/(node.height/2))**2):Math.min(Math.abs((node.width/2)/(dx||1e-12)),Math.abs((node.height/2)/(dy||1e-12)))
 return {x:cx+dx*t,y:cy+dy*t}
}
function onBoundary(node:Box&{shape:string;radius?:number},p:Point){
 if(node.shape==='process'||node.shape==='terminal'){
  // ELK rectangular ports must lie on the actual straight portion of a rounded
  // rectangle. Ports in the cut-off corners are unsupported, not projected.
  const r=node.radius||0,tolerance=.01
  return ((Math.abs(p.x-node.x)<tolerance||Math.abs(p.x-node.x-node.width)<tolerance)&&p.y>=node.y+r-tolerance&&p.y<=node.y+node.height-r+tolerance)||((Math.abs(p.y-node.y)<tolerance||Math.abs(p.y-node.y-node.height)<tolerance)&&p.x>=node.x+r-tolerance&&p.x<=node.x+node.width-r+tolerance)
 }
 const b=boundary(node,p);return Math.hypot(b.x-p.x,b.y-p.y)<.01
}
function segmentHits(a:Point,b:Point,r:Box){
 // Liang–Barsky interior clipping, independent of path metadata.
 let lo=0,hi=1;const dx=b.x-a.x,dy=b.y-a.y,p=[-dx,dx,-dy,dy],q=[a.x-r.x,r.x+r.width-a.x,a.y-r.y,r.y+r.height-a.y]
 for(let i=0;i<4;i++){if(Math.abs(p[i])<1e-9){if(q[i]<=0)return false}else {const t=q[i]/p[i];if(p[i]<0)lo=Math.max(lo,t);else hi=Math.min(hi,t)}}return lo<hi&&hi>0&&lo<1
}

/** Inspect actual source primitives. Semantic metadata, SVG IDs and a model's
 * passed opinion cannot substitute for endpoint, direction and label checks. */
export function inspectTopologySvg(svg:string,topology:DiagramTopology,minFontPx=14,_semanticLayers=false,options:LayoutStyle={}){
 const token=resolveFigureStyle(figureStyleForRequest(options))
 const elements=new Map<string,{tag:string;a:Record<string,string>;text:string}>(),issues:string[]=[],stack:any[]=[],sequence:Array<{tag:string;id?:string;a:Record<string,string>}>=[]
 const expected:Array<{tag:string;id?:string;attrs:string[];layer:string}>=[]
 const expect=(tag:string,id:string|undefined,attrs:string[],layer='')=>expected.push({tag,id,attrs,layer})
 expect('svg',undefined,['xmlns','width','height','viewBox','font-family'])
 expect('title',undefined,[])
 expect('rect',undefined,['width','height','fill'],'background')
 for(const n of topology.nodes){
  const geometry=n.shape==='initial'?['cx','cy','r']:n.shape==='decision'?['points']:['x','y','width','height','rx']
  expect(n.shape==='initial'?'circle':n.shape==='decision'?'polygon':'rect','node_'+n.id,['id',...geometry,...Object.keys(nodePaint(n,token))],'shapes')
  const detail=nodeDetail(n,token,{x:0,y:0,width:1,height:1},1)
  if(detail)expect(detail.tag,'detail_'+n.id,['id',...Object.keys(detail.paint)],'shapes')
 }
 for(const e of topology.edges){
  expect('path','edge_'+e.id,['id','d',...Object.keys(edgePaint(e,token))],'connectors')
  if(e.arrowKind==='reversible')expect('path','return_'+e.id,['id','d',...Object.keys(edgePaint(e,token,1,true))],'connectors')
 }
 const labelAttrs=['id','x','y','font-size','font-weight','text-anchor','fill','data-tuyan-part']
 for(const n of topology.nodes)nodeDesign(n,token,topology.edges).text.forEach((_,i)=>expect('text','nodeLabel_'+n.id+'_'+i,[...labelAttrs,'data-tuyan-node'],'labels'))
 for(const e of topology.edges)if(e.label)expect('text','edgeLabel_'+e.id,[...labelAttrs,'data-tuyan-edge'],'labels')
 const parser=new SaxesParser({xmlns:true});let root:Record<string,string>={}
 const layers=['background','shapes','connectors','labels','annotations']
 let layerIndex=0,defsStart=-1,defsCount=0
 parser.on('error',e=>{throw e});parser.on('doctype',()=>issues.push('unsupported_doctype'));parser.on('processinginstruction',()=>issues.push('unsupported_processing_instruction'));parser.on('cdata',()=>issues.push('unsupported_cdata'))
 parser.on('opentag',t=>{
  const a=Object.fromEntries(Object.values(t.attributes).map(v=>[v.name,v.value])),element={tag:t.local,a,text:''},slot=expected[sequence.length]
  // Markers are a closed, byte-exact subset. No extra definition, style or
  // transformed child may influence the visible graph or shadow a painted ID.
  if(defsStart>=0){stack.push(element);return}
  if(stack.length===1 && t.local==='defs'){
   if(layerIndex!==0 || sequence.length!==2 || ++defsCount!==1)issues.push('unexpected_marker_order')
   defsStart=svg.lastIndexOf('<',parser.position-1)
   stack.push(element);return
  }
  if(stack.length===1 && t.local==='g'){
   if(t.uri!=='http://www.w3.org/2000/svg'||t.prefix||Object.keys(a).length!==1||a['data-tuyan-layer']!==layers[layerIndex++])
    issues.push('invalid_layer_order_or_attributes')
   stack.push({...element,semantic:true});return
  }
  if(!stack.length)root=a
  const layer=stack.at(-1)?.semantic?stack.at(-1).a['data-tuyan-layer']:''
  if(t.uri!=='http://www.w3.org/2000/svg'||t.prefix||stack.length>1&&!(stack.length===2&&stack.at(-1).semantic))issues.push('unsupported_element_nesting_or_namespace')
  if(!slot||slot.tag!==t.local||slot.id!==a.id||slot.layer!==layer)issues.push('unexpected_element_or_order:'+String(a.id||t.local))
  else if(Object.keys(a).length!==slot.attrs.length||Object.keys(a).some(k=>!slot.attrs.includes(k)))issues.push('unexpected_attribute:'+String(a.id||t.local))
  for(const key of ['width','height','x','y','cx','cy','r','rx','font-size','stroke-width'])if(a[key]!==undefined&&(!/^-?(?:\d+(?:\.\d+)?|\.\d+)$/.test(a[key])||!Number.isFinite(+a[key])))issues.push('invalid_numeric_attribute:'+String(a.id||t.local)+':'+key)
  sequence.push({tag:t.local,id:a.id,a})
  if(a.id){if(elements.has(a.id))issues.push('duplicate_element:'+a.id);elements.set(a.id,element)}
  stack.push(element)
 })
 parser.on('text',text=>{if(stack.length){if(!['text','title'].includes(stack.at(-1).tag)&&text.trim())issues.push('untracked_text');stack.at(-1).text+=text}})
 parser.on('closetag',()=>{
  stack.pop()
  if(defsStart>=0&&stack.length===1){
   if(svg.slice(defsStart,parser.position)!==markerDefs(topology.edges,token))issues.push('invalid_marker_geometry_or_style')
   defsStart=-1
  }
 })
 try{parser.write(svg).close()}catch{issues.push('invalid_xml')}
 if(defsCount!==1||layerIndex!==layers.length)issues.push('missing_markers_or_layers')
 if(sequence.length!==expected.length)issues.push('element_count_mismatch')
 if(root['font-family']!=='Noto Sans')issues.push('unsupported_font_family')
 const background=sequence[2]?.a
 if(!background||background.fill!==token.background||background.width!==root.width||background.height!==root.height)issues.push('invalid_background')
 const scalar='-?(?:0|[1-9]\\d*)(?:\\.\\d{1,3})?',pointGrammar=new RegExp(`^${scalar},${scalar}(?: ${scalar},${scalar})+$`),pathGrammar=new RegExp(`^M${scalar} ${scalar}(?: L${scalar} ${scalar})+$`)
 const nums=(s='')=>s.trim().split(/[ ,]+/).map(Number),nodes=new Map<string,Box&{shape:string;radius:number;strokeWidth:number}>(),labels:Box[]=[],edgeLabels=new Map<string,Box&{font:number}>(),observed:any[]=[]
 const box=root.viewBox?.split(/\s+/).map(Number)||[]
 if(root.viewBox!==`0 0 ${root.width} ${root.height}`||box.length!==4||box.some(n=>!Number.isFinite(n))||box[0]!==0||box[1]!==0||+root.width!==box[2]||+root.height!==box[3]||box[2]<100||box[3]<100||box[2]>4096||box[3]>4096)issues.push('invalid_viewbox')
 const fontSize=+[...elements.values()].find(e=>e.tag==='text')?.a['font-size']!,scale=fontSize/18
 const minima=publicationLayout(options,+root.width,minFontPx)
 if(!Number.isFinite(minFontPx)||minFontPx<14||!Number.isFinite(fontSize)||fontSize<minima.minFontPx-.001||fontSize>minima.maxFontPx+.001)issues.push('unsupported_uniform_scale')
 minFontPx=minima.minFontPx
 // Account for the compiler's 0.001 px rounding of both font and dimensions.
 const scaled=(actual:number,design:number)=>Number.isFinite(actual)&&Math.abs(actual-design*scale)<=.0011+Math.abs(design)*.00051/18
 const checkPaint=(eid:string,a:Record<string,string>,paint:Record<string,string|number>)=>{
  for(const [name,value] of Object.entries(paint)){
   if(name==='stroke-width'){
    if(!(Number(a[name])>0)||Math.abs(Number(a[name])-Number(value))>.0011||+a[name]<minima.minStrokePx-.001)issues.push('unsupported_stroke_width:'+eid)
   }else if(name==='stroke-dasharray'){
    const expected=String(value).split(' ').map(Number),actual=a[name]?.split(' ').map(Number)
    if(!actual||expected.length!==actual.length||actual.some((n,i)=>!Number.isFinite(n)||Math.abs(n-expected[i])>.0011))issues.push('unsupported_dash_pattern:'+eid)
   }else if(a[name]!==String(value))issues.push('unsupported_paint_or_identity:'+eid+':'+name)
  }
 }
 for(const [eid,e] of elements){
  if(e.tag==='text'&&+e.a['font-size']!==fontSize)issues.push('inconsistent_font_size:'+eid)
  if(e.tag==='polygon'&&!pointGrammar.test(e.a.points||''))issues.push('unsupported_polygon_syntax:'+eid)
 }
 for(const n of topology.nodes){
  const e=elements.get('node_'+n.id);if(!e){issues.push('missing_node:'+n.id);continue}
  let b:Box
  if(n.shape==='decision'&&e.tag==='polygon'){const p=nums(e.a.points);if(p.length!==8||p.some(n=>!Number.isFinite(n)))issues.push('invalid_diamond:'+n.id);b={x:Math.min(...p.filter((_,i)=>i%2===0)),y:Math.min(...p.filter((_,i)=>i%2===1)),width:Math.max(...p.filter((_,i)=>i%2===0))-Math.min(...p.filter((_,i)=>i%2===0)),height:Math.max(...p.filter((_,i)=>i%2===1))-Math.min(...p.filter((_,i)=>i%2===1))}}
  else if(n.shape==='initial'&&e.tag==='circle')b={x:+e.a.cx- +e.a.r,y:+e.a.cy- +e.a.r,width:2*+e.a.r,height:2*+e.a.r}
  else if(['process','terminal'].includes(n.shape)&&e.tag==='rect')b={x:+e.a.x,y:+e.a.y,width:+e.a.width,height:+e.a.height}
  else {issues.push('wrong_shape:'+n.id);continue}
  if(Object.values(b).some(v=>!Number.isFinite(v))||b.width<=0||b.height<=0)issues.push('invalid_node_geometry:'+n.id)
  const design=nodeDesign(n,token,topology.edges),radius=+(e.a.rx||0),strokeWidth=+(e.a['stroke-width']||0)
  if(!scaled(b.width,design.width)||!scaled(b.height,design.height))issues.push('unsupported_node_size:'+n.id)
  if((n.shape==='process'||n.shape==='terminal')&&!scaled(radius,design.radius))issues.push('unsupported_corner_radius:'+n.id)
  if(n.shape==='decision'){const pts=nums(e.a.points),cx=b.x+b.width/2,cy=b.y+b.height/2,diamond=[cx,b.y,b.x+b.width,cy,cx,b.y+b.height,b.x,cy];if(pts.some((v,i)=>Math.abs(v-diamond[i])>.02))issues.push('unsupported_diamond_shape:'+n.id)}
  checkPaint('node_'+n.id,e.a,nodePaint(n,token,scale))
  const detail=nodeDetail(n,token,b,scale)
  if(detail){
    const primitive=elements.get('detail_'+n.id)
    if(!primitive||primitive.tag!==detail.tag)issues.push('missing_node_detail:'+n.id)
    else checkPaint('detail_'+n.id,primitive.a,detail.paint)
  }
  if(b.x-strokeWidth/2<0||b.y-strokeWidth/2<0||b.x+b.width+strokeWidth/2>box[2]||b.y+b.height+strokeWidth/2>box[3])issues.push('node_outside_canvas:'+n.id)
  nodes.set(n.id,{...b,shape:n.shape,radius,strokeWidth})
  const texts=design.text.flatMap((_,i)=>elements.get('nodeLabel_'+n.id+'_'+i)||[])
  for(const t of texts)checkPaint(t.a.id,t.a,{...labelIdentity('node',n.id),'font-weight':design.weight})
  if(texts.map(t=>t.text).join(' ').replace(/\s/g,'')!==n.label.replace(/\s/g,''))issues.push('wrong_node_label:'+n.id)
  for(const [i,t] of texts.entries())if(t.text!==design.text[i]||Math.abs(+t.a.x-b.x-b.width/2-design.detail.extraWidth*scale/2)>.002||!scaled(+t.a.y-b.y-b.height/2-fontSize*.32,(i-(texts.length-1)/2)*22.5+design.detail.extraHeight/2))issues.push('unsupported_node_label_layout:'+n.id)
  for(const t of texts){const size=+t.a['font-size'],w=textAdvance(t.text,size,design.weight===700),lb={x:+t.a.x-w/2,y:+t.a.y-size,width:w,height:size*1.25};labels.push(lb);if(size<minFontPx-.05)issues.push('small_text:'+n.id);if(!overlap(b,lb)||lb.x<b.x||lb.x+lb.width>b.x+b.width||lb.y<b.y||lb.y+lb.height>b.y+b.height)issues.push('node_label_outside:'+n.id);if(n.shape==='decision'&&[lb.x,lb.x+lb.width].some(x=>[lb.y,lb.y+lb.height].some(y=>Math.abs(x-b.x-b.width/2)/(b.width/2)+Math.abs(y-b.y-b.height/2)/(b.height/2)>1.02)))issues.push('decision_label_outside:'+n.id)}
 }
 const allNodes=[...nodes];for(let i=0;i<allNodes.length;i++)for(let j=i+1;j<allNodes.length;j++)if(overlap(allNodes[i][1],allNodes[j][1]))issues.push('node_overlap:'+allNodes[i][0]+':'+allNodes[j][0])
 for(const e of topology.edges){
  const source=nodes.get(e.source),target=nodes.get(e.target)
  let points:Point[]=[], returnPoints:Point[]=[]
  for(const reverse of e.arrowKind==='reversible'?[false,true]:[false]){
   const name=(reverse?'return_':'edge_')+e.id,path=elements.get(name)
   if(!path){issues.push('missing_edge:'+e.id);continue}
   checkPaint(name,path.a,edgePaint(e,token,scale,reverse))
   if(!pathGrammar.test(path.a.d||'')){
    issues.push('unsupported_path:'+e.id)
    // Extra decimal places still fail, while preserving endpoint diagnostics.
    if(!/^M-?[\d.]+ -?[\d.]+(?: L-?[\d.]+ -?[\d.]+)+$/.test(path.a.d||''))continue
   }
   const coords=nums(path.a.d.replace(/[ML]/g,' ')),route:Point[]=[]
   for(let i=0;i<coords.length;i+=2)route.push({x:coords[i],y:coords[i+1]})
   if(reverse)returnPoints=route;else points=route
   const stroke=+path.a['stroke-width'], halfStroke=stroke/2
   for(let i=0;i<route.length;i++){
    const p=route[i]
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y)||p.x-halfStroke<0||p.y-halfStroke<0||p.x+halfStroke>box[2]||p.y+halfStroke>box[3])issues.push('invalid_path_point:'+e.id)
    if(i&&!(Math.abs(p.x-route[i-1].x)<.01||Math.abs(p.y-route[i-1].y)<.01))issues.push('unsupported_nonorthogonal_path:'+e.id)
    if(i&&Math.hypot(p.x-route[i-1].x,p.y-route[i-1].y)<.01)issues.push('degenerate_path_segment:'+e.id)
   }
   const start=route[0],end=route.at(-1)!,before=route.at(-2)!
   if(!source||!target||!onBoundary(source,start)||!onBoundary(target,end))issues.push('wrong_endpoint:'+e.id)
   const outward=(node:Box,p:Point,next:Point)=>(p.x-node.x-node.width/2)*(next.x-p.x)+(p.y-node.y-node.height/2)*(next.y-p.y)>0
   if(source&&target&&(!outward(source,start,route[1])||!outward(target,end,before)))issues.push('inward_endpoint_segment:'+e.id)
   // The exact marker template fixes the tip, orientation and transverse extent.
   for(const [tip,prev] of [...(path.a['marker-start']?[[start,route[1]]]:[]),...(path.a['marker-end']?[[end,before]]:[])]){
    const dx=prev.x-tip.x,dy=prev.y-tip.y, length=Math.hypot(dx,dy)
    if(length<token.arrow.length*stroke-.002)issues.push('short_arrow_segment:'+e.id)
    const margin=(e.arrowKind==='inhibition'?token.arrow.inhibitionHalfWidth:e.arrowKind==='reversible'?token.arrow.reversibleHalfWidth:token.arrow.halfWidth)*stroke
    if(Math.abs(dy)>.01&&(tip.x<margin||tip.x+margin>box[2])||Math.abs(dx)>.01&&(tip.y<margin||tip.y+margin>box[3]))issues.push('arrow_outside_canvas:'+e.id)
   }
   for(let i=1;i<route.length;i++)for(const [nodeId,b] of nodes){if((nodeId===e.source&&i===1)||(nodeId===e.target&&i===route.length-1))continue;if(segmentHits(route[i-1],route[i],{x:b.x+1,y:b.y+1,width:b.width-2,height:b.height-2}))issues.push('edge_crosses_node:'+e.id+':'+nodeId)}
  }
  if(!points.length)continue
  if(e.arrowKind==='reversible'&&source&&target){
   const parallel=offsetRoute(points,-2*REVERSIBLE_OFFSET*Number(elements.get('edge_'+e.id)!.a['stroke-width']))
   parallel[0]=portBoundary(source,parallel[0],parallel[1])
   parallel[parallel.length-1]=portBoundary(target,parallel.at(-1)!,parallel.at(-2)!)
   if(parallel.length!==returnPoints.length||parallel.some((p,i)=>Math.hypot(p.x-returnPoints[i].x,p.y-returnPoints[i].y)>.01))issues.push('wrong_return_shaft:'+e.id)
  }
  const start=points[0],end=points.at(-1)!
  const t=elements.get('edgeLabel_'+e.id)
  if((t?.text||'')!==e.label)issues.push('wrong_edge_label:'+e.id)
  if(t){checkPaint(t.a.id,t.a,{...labelIdentity('edge',e.id),'font-weight':400});const size=+t.a['font-size'],w=textAdvance(t.text,size),b={x:+t.a.x-w/2,y:+t.a.y-size,width:w,height:size*1.25};if(size<minFontPx-.05)issues.push('small_edge_label:'+e.id);for(const [nid,nb]of nodes)if(overlap(b,nb))issues.push('edge_label_node_overlap:'+e.id+':'+nid);labels.push(b);edgeLabels.set(e.id,{...b,font:size})}
  observed.push({edgeId:e.id,source:e.source,target:e.target,label:t?.text||'',start,end,points,returnPoints,arrowKind:e.arrowKind||'arrow',dashed:!!e.dashed})
 }
 // Attribute IDs establish inventory, not visible association. A condition/event
 // must be nearest to its own actual orthogonal shaft, with a strict separation
 // from every competing edge (including reverse, parallel and unlabeled edges).
 const routeDistance=(b:Box,points:Point[])=>{let result=Infinity;for(let i=1;i<points.length;i++){const a=points[i-1],p=points[i],minX=Math.min(a.x,p.x),maxX=Math.max(a.x,p.x),minY=Math.min(a.y,p.y),maxY=Math.max(a.y,p.y);result=Math.min(result,Math.hypot(Math.max(b.x-maxX,0,minX-b.x-b.width),Math.max(b.y-maxY,0,minY-b.y-b.height)))}return result}
 const labelAssociations:any[]=[]
 for(const [edgeId,b] of edgeLabels){const distances=observed.map(e=>({edgeId:e.edgeId,distance:Math.min(routeDistance(b,e.points),routeDistance(b,e.returnPoints))})),own=distances.find(e=>e.edgeId===edgeId)?.distance??Infinity,other=Math.min(...distances.filter(e=>e.edgeId!==edgeId).map(e=>e.distance)),clearance=Math.max(1,b.font/18)
  if(own<=clearance||own>b.font*1.5||other-own<clearance)issues.push('ambiguous_or_wrong_edge_label_position:'+edgeId)
  labelAssociations.push({edgeId,bounds:b,ownRouteDistance:own,nearestCompetingRouteDistance:other})
 }
 for(let i=0;i<labels.length;i++){const b=labels[i];if(b.x<0||b.y<0||b.x+b.width>box[2]||b.y+b.height>box[3])issues.push('label_outside_canvas');for(let j=i+1;j<labels.length;j++)if(overlap(b,labels[j],1))issues.push('label_overlap')}
 for(const [eid,element] of elements){if(!/^(node_|nodeLabel_|detail_|edge_|edgeLabel_|return_)/.test(eid))issues.push('untracked_element:'+eid);if(element.tag==='text'&&(element.a['text-anchor']!=='middle'||element.a.fill!==token.text))issues.push('unsupported_text_style:'+eid);if(eid.startsWith('node_')&&!topology.nodes.some(n=>'node_'+n.id===eid))issues.push('extra_node:'+eid);if(eid.startsWith('edge_')&&!topology.edges.some(e=>'edge_'+e.id===eid))issues.push('extra_edge:'+eid)}
 return {schemaVersion:1,svgHash:hash(svg),topologyHash:topologyHash(topology),passed:issues.length===0,issues:[...new Set(issues)],nodes:Object.fromEntries(nodes),observedRelations:observed,labelAssociations,minFontPx,limitations:['Source geometry checks do not certify prose-to-graph semantic inference.','Widths use pinned Noto advances; inspect kerning and complex scripts in the final raster.','Edge crossings can remain and require visual review.']}
}

export async function compileDiagramTopology(topology:DiagramTopology,viewport:DiagramViewport,direction?:'RIGHT'|'DOWN',semanticLayers=false,options:LayoutStyle={}) {
 if(![viewport.width,viewport.height,viewport.minFontPx].every(Number.isFinite)||viewport.width<100||viewport.height<100||viewport.width>4096||viewport.height>4096||viewport.width*viewport.height>8_000_000||viewport.minFontPx<14)throw new Error('DIAGRAM_LAYOUT_INVALID: unsupported viewport')
 const style={...figureStyleForRequest(viewport),...figureStyleForRequest(options)}
 const publication=publicationLayout(style,viewport.width,viewport.minFontPx)
 const {token,minFontPx,minStrokePx,maxFontPx}=publication
 const font=18,spacing=font*1.25,prepared=topology.nodes.map(n=>({...n,...nodeDesign(n,token,topology.edges)}))
 const ElkConstructor=ELK as unknown as {new():{layout:(graph:any)=>Promise<any>}}
 const elk=new ElkConstructor(),directions=direction?[direction]:[topology.layout.direction,topology.layout.direction==='RIGHT'?'DOWN':'RIGHT'] as const
 const candidates:any[]=[]
 for(const dir of directions){
  const graph=await elk.layout({id:'root',layoutOptions:{...routeSpacing(token,topology.edges),'elk.algorithm':'layered','elk.direction':dir,'elk.edgeRouting':'ORTHOGONAL','elk.spacing.nodeNode':'28','elk.layered.spacing.nodeNodeBetweenLayers':'30','elk.spacing.edgeNode':'16','elk.spacing.edgeEdge':'14','elk.padding':'[top=20,left=20,bottom=20,right=20]','elk.randomSeed':'1','elk.layered.mergeEdges':'false'},children:prepared.map(n=>({id:n.id,width:n.width,height:n.height})),edges:topology.edges.map(e=>({id:e.id,sources:[e.source],targets:[e.target],labels:e.label?[{text:e.label,width:textAdvance(e.label,font)+12,height:spacing+8}]:[]}))})
  candidates.push({graph,dir,scale:Math.min((viewport.width-12)/(graph.width||1),(viewport.height-12)/(graph.height||1))})
 }
 candidates.sort((a,b)=>b.scale-a.scale)
 const failures:any[]=[]
 for(const {graph,dir,scale:fit} of candidates){
  const scale=Math.min(fit,maxFontPx/font),offset={x:(viewport.width-graph.width*scale)/2,y:(viewport.height-graph.height*scale)/2}
  const p=(pt:Point)=>({x:number(pt.x*scale+offset.x),y:number(pt.y*scale+offset.y)}),f=number(font*scale)
  if(f<minFontPx||number(token.strokes.thin*scale)<minStrokePx){
   failures.push({direction:dir,issues:[readabilityError(f,publication)]});continue
  }
  const boxes=new Map<string,Box&{shape:string}>(),nodeParts:string[]=[],edgeParts:string[]=[],labels:string[]=[]
  const label=(kind:'node'|'edge',id:string,name:string,x:number,y:number,weight:number,text:string)=>
   labels.push('<text id="'+name+'" x="'+number(x)+'" y="'+number(y)+'" font-size="'+f+'" font-weight="'+weight+'" text-anchor="middle" fill="'+token.text+'" '+attrs(labelIdentity(kind,id))+'>'+esc(text)+'</text>')
  for(const n of prepared){
   const child=graph.children.find((v:any)=>v.id===n.id),at=p(child),b={...at,width:number(n.width*scale),height:number(n.height*scale),shape:n.shape}
   boxes.set(n.id,b)
   const cx=number(b.x+b.width/2),cy=number(b.y+b.height/2),paint=attrs(nodePaint(n,token,scale))
   const geometry=n.shape==='initial'? 'circle id="node_'+n.id+'" cx="'+cx+'" cy="'+cy+'" r="'+number(n.width*scale/2)+'"':
    n.shape==='decision'?'polygon id="node_'+n.id+'" points="'+cx+','+b.y+' '+number(b.x+b.width)+','+cy+' '+cx+','+number(b.y+b.height)+' '+b.x+','+cy+'"':
    'rect id="node_'+n.id+'" x="'+b.x+'" y="'+b.y+'" width="'+b.width+'" height="'+b.height+'" rx="'+number(n.radius*scale)+'"'
   nodeParts.push('<'+geometry+' '+paint+'/>')
   const detail=nodeDetail(n,token,b,f/18)
   if(detail)nodeParts.push('<'+detail.tag+' id="detail_'+n.id+'" '+attrs(detail.paint)+'/>')
   const labelX=cx+n.detail.extraWidth*scale/2,labelY=cy+n.detail.extraHeight*scale/2
   n.text.forEach((t,i)=>label('node',n.id,'nodeLabel_'+n.id+'_'+i,labelX,labelY+(i-(n.text.length-1)/2)*spacing*scale+f*.32,n.weight,t))
  }
  for(const e of topology.edges){
   const routed=graph.edges.find((v:any)=>v.id===e.id),section=routed.sections?.[0]
   if(!section||routed.sections.length!==1)throw new Error('DIAGRAM_LAYOUT_UNSUPPORTED: edge section '+e.id)
   const points=[section.startPoint,...(section.bendPoints||[]),section.endPoint].map(p)
   edgeParts.push(connect(e,points,token,scale,boxes.get(e.source),boxes.get(e.target)))
   if(e.label){
    const l=routed.labels?.[0]
    if(!Number.isFinite(l?.x)||!Number.isFinite(l?.y))throw new Error('DIAGRAM_LAYOUT_UNSUPPORTED: edge label '+e.id)
    const at=p(l)
    label('edge',e.id,'edgeLabel_'+e.id,at.x+l.width*scale/2,at.y+f+2*scale,400,e.label)
   }
  }
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+viewport.width+'" height="'+viewport.height+'" viewBox="0 0 '+viewport.width+' '+viewport.height+'" font-family="Noto Sans"><title>Deterministic relational diagram</title>'+
   markerDefs(topology.edges,token)+layerMarkup('<rect width="'+viewport.width+'" height="'+viewport.height+'" fill="'+token.background+'"/>',nodeParts,edgeParts,labels)+'</svg>'
  const validation=inspectTopologySvg(svg,topology,viewport.minFontPx,semanticLayers,style)
  failures.push({direction:dir,issues:validation.issues})
  if(validation.passed){
   const rendered=await renderProgrammaticSvg(svg)
   return {...rendered,topology,elkGraph:{id:'root',layoutOptions:{'elk.direction':dir},figureStyle:style,
    edges:topology.edges.map(e=>({id:e.id,sources:[e.source],targets:[e.target],...edgeStyle(e),labels:e.label?[{text:e.label}]:[]})),
    children:topology.nodes.map(n=>({id:n.id,labels:[{text:n.label}],shape:n.shape,role:n.role,semanticRole:n.semanticRole}))},
    geometry:validation,layout:{direction:dir,viewport,fontPx:f,minFontPx,minStrokePx,figureStyle:style,compiler:'elkjs-0.12.0-topology-v1'},topologyHash:topologyHash(topology)}
  }
 }
 throw new Error('DIAGRAM_LAYOUT_UNSUPPORTED: '+JSON.stringify(failures))
}
