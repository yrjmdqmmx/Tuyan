// Versioned, credential-free persistence contract; not a model execution API.
import {normalizePublicationPaletteId} from './publication-palettes.mjs';
export const WORKSPACE_SYNC_VERSION = 1;
export const MAX_WORKSPACE_BYTES = 2_000_000;
export const MAX_RESULT_BYTES = 10_000_000;
export const MAX_VERSION_SOURCE_BYTES = 48 * 1024;
const fail = () => { throw Object.assign(new Error('工作区数据格式不受支持，原草稿已保留。'), { status: 400 }); };
const obj = v => v && typeof v === 'object' && !Array.isArray(v) ? v : fail();
const str = (v, max = 160) => typeof v === 'string' && v.length <= max ? v : fail();
const id = v => /^[\w-]{1,160}$/.test(str(v)) ? v : fail();
const optionalId = v => v == null ? null : id(v);
const num = (v, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && v >= 0 && v <= max ? v : fail();
const bool = v => typeof v === 'boolean' ? v : fail();
const choice = (v, values) => values.includes(v) ? v : fail();
const list = (v, max, f) => Array.isArray(v) && v.length <= max ? v.map(f) : fail();
const unique = values => new Set(values).size === values.length || fail();
export function cleanWorkspaceJournalSelection(j) {
  if (j == null) return null;
  obj(j);
  if (!Number.isFinite(j.widthMm) || j.widthMm < 10 || j.widthMm > 1000) fail();
  return { journalId: id(j.journalId), version: str(j.version, 100), stage: choice(j.stage, ['initial','revision','production']), purpose: choice(j.purpose, ['main','supplementary','graphical_abstract','toc','cover']), contentType: choice(j.contentType, ['schematic','data','primary','illustration']), widthMm: j.widthMm, rasterKind: choice(j.rasterKind, ['color','grayscale','lineart']), ...(j.contentSource ? { contentSource: choice(j.contentSource, ['figure-type']), figureTypeId: id(j.figureTypeId) } : {}) };
}
function aspectRatio(value) {
  if(value==='auto')return value;
  if(typeof value!=='string'||!/^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(value)||value.length>20||value.split(':').some(n=>Number(n)<=0||Number(n)>100))fail();
  return value;
}
function thinking(value) {
  obj(value);
  return Object.fromEntries(['main','image','vision'].filter(role=>value[role]).map(role=>{
    const selected=obj(value[role]),options=obj(selected.options);
    return [role,{libraryModelId:id(selected.libraryModelId),options:Object.fromEntries(['mode','effort','budget'].filter(k=>Object.hasOwn(options,k)).map(k=>{
      const v=options[k];if(!(typeof v==='boolean'||typeof v==='string'&&v.length<=60||Number.isSafeInteger(v)&&v>=-1&&v<=10000000))fail();return [k,v];
    }))}];
  }));
}
// IDs alone suffice to validate saved projects. Keep LUTs, source notices
// and recommendations out of the synchronous workspace/leaderboard graph.
const paletteIds = {
  categorical: ['okabe_ito','tol_bright','tol_muted','tol_high_contrast','colorbrewer_set2','colorbrewer_dark2','tuyan_academic'],
  softFill: ['okabe_ito_soft','tol_bright_soft','tol_muted_soft','colorbrewer_set2_soft','tuyan_academic_soft'],
  sequential: ['crameri_batlow','crameri_lipari','crameri_oslo','matplotlib_viridis','matplotlib_cividis','colorbrewer_blues','colorbrewer_ylgnbu'],
  diverging: ['crameri_vik','crameri_roma','crameri_berlin','tol_sunset','tol_burd','colorbrewer_rdbu'],
  periodic: ['crameri_romaO','crameri_bamO','matplotlib_twilight_shifted']
}
export const SEMANTIC_PALETTE_ROLES = /* @__PURE__ */ Object.freeze(Object.keys(paletteIds))
export function legacyPaletteForProfile(profile) {
  const id = profile?.palettes.categorical
  return id === 'tuyan_academic' ? 'tuyan' : id === 'okabe_ito' || id === 'tol_bright' ? id : undefined
}

const presets = ['journal', 'mechanism', 'minimal', 'grayscale']
const panels = ['bold-lower', 'bold-upper', 'lower-paren', 'upper']
const fonts = ['Noto Sans', 'Arial', 'Helvetica', 'Times New Roman', 'Liberation Sans', 'DejaVu Sans']
function check(condition) {
  if (!condition) throw new TypeError('PROJECT_VISUAL_PROFILE_INVALID')
}
function closed(record, keys) {
  check(record && typeof record === 'object' && !Array.isArray(record) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(record)) &&
    Object.keys(record).every(key => keys.includes(key) && record[key] !== undefined))
}
function visualChoice(value, allowed) {
  check(allowed.includes(value))
  return value
}
function bounded(value, min, max) {
  check(Number.isFinite(value) && value >= min && value <= max)
  return value
}

// Rebuild in canonical key order for signed strategies. No caller-supplied CSS,
// color arrays, Python fragments or free-form style names enter the result.
export function normalizeProjectVisualProfile(input) {
  closed(input, ['version','stylePreset','fontFamily','widthMm','minFontPt','minStrokePt','panelLabelStyle','lockMode','palettes','entityBindings'])
  check(input.version === 1)
  const out = { version: 1 }
  if ('stylePreset' in input) out.stylePreset = visualChoice(input.stylePreset, presets)
  if ('fontFamily' in input) out.fontFamily = visualChoice(input.fontFamily, fonts)
  if ('widthMm' in input) out.widthMm = bounded(input.widthMm, 10, 1000)
  if ('minFontPt' in input) out.minFontPt = bounded(input.minFontPt, 4, 24)
  if ('minStrokePt' in input) out.minStrokePt = bounded(input.minStrokePt, 0.1, 4)
  if ('panelLabelStyle' in input) out.panelLabelStyle = visualChoice(input.panelLabelStyle, panels)
  if ('lockMode' in input) out.lockMode = visualChoice(input.lockMode, ['inherit','strict'])
  closed(input.palettes, SEMANTIC_PALETTE_ROLES)
  check(Object.hasOwn(input.palettes, 'categorical'))
  out.palettes = {}
  for (const role of SEMANTIC_PALETTE_ROLES) {
    if (!Object.hasOwn(input.palettes, role)) continue
    const id = input.palettes[role]
    check(paletteIds[role].includes(id))
    out.palettes[role] = id
  }
  if ('entityBindings' in input) {
    check(Array.isArray(input.entityBindings) && input.entityBindings.length <= 24)
    const ids = new Set(), labels = new Set()
    out.entityBindings = Array.from(input.entityBindings, row => {
      closed(row, ['id','label','role','color','lineStyle','marker'])
      check(typeof row.id === 'string' && /^[\w-]{1,40}$/.test(row.id) && !ids.has(row.id))
      check(typeof row.label === 'string' && row.label.length <= 60 && !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(row.label))
      const label = row.label.trim(), key = label.normalize('NFKC').toLowerCase()
      check(label && !labels.has(key))
      ids.add(row.id)
      labels.add(key)
      check(typeof row.color === 'string' && /^#[\da-f]{6}$/i.test(row.color))
      return {
        id: row.id, label, role: visualChoice(row.role, ['categorical','softFill','emphasis','baseline','muted']),
        color: row.color.toUpperCase(),
        ...('lineStyle' in row && { lineStyle: visualChoice(row.lineStyle, ['solid','dashed','dotted','dashdot']) }),
        ...('marker' in row && { marker: visualChoice(row.marker, ['circle','square','triangle','diamond','none']) })
      }
    })
  }
  return out
}

function visualProfile(value) {
  try { return normalizeProjectVisualProfile(value); } catch { fail(); }
}
const projectFont = value => choice(value, fonts);
function settings(s) {
  obj(s);
  return { ...(s.plusMode?{plusMode:choice(s.plusMode,['fast','balanced','extreme'])}:{}), ...(s.thinking?{thinking:thinking(s.thinking)}:{}), ratio: aspectRatio(s.ratio), candidates: num(s.candidates, 6) || fail(), reviews: num(s.reviews, 5),
    ...(s.projectVisualProfile !== undefined && {projectVisualProfile:visualProfile(s.projectVisualProfile)}),
    ...(s.projectFontFamily !== undefined && {projectFontFamily:projectFont(s.projectFontFamily)}),
    ...(s.models ? { models: Object.fromEntries(['main','image','vision'].filter(role => Object.hasOwn(s.models, role)).map(role => [role, s.models[role] == null ? null : {
      libraryModelId: id(s.models[role].libraryModelId), connectionId: id(s.models[role].connectionId), accessProvider: id(s.models[role].accessProvider), modelId: str(s.models[role].modelId, 500),
    }])) } : {}), ...(s.presetConnectionId ? { presetConnectionId: id(s.presetConnectionId) } : {}),
    ...(s.refineMask ? {refineMask:{...materialReference(s.refineMask),sourceId:id(s.refineMask.sourceId)}}:{}),
    ...(s.refineStructured ? {refineStructured:Object.fromEntries(['object','attributes','relationship','preserve'].map(key=>[key,str(s.refineStructured[key]||'',500)]))}:{}),
    ...(s.referencePreferences ? {referencePreferences:{discipline:str(s.referencePreferences.discipline||'',200),layout:choice(s.referencePreferences.layout||'',['','grid','horizontal','vertical','radial']),density:choice(s.referencePreferences.density||'',['','low','medium','high'])}} : {}),
    ...(s.manualReferenceIds ? {manualReferenceIds:list(s.manualReferenceIds,10,v=>str(v,120))} : {}),
    ...(s.figureTypeId ? { figureTypeId: id(s.figureTypeId) } : {}), ...(Object.hasOwn(s, 'journalSelection') ? { journalSelection: cleanWorkspaceJournalSelection(s.journalSelection) } : {}),
    ...(s.pipelineMode ? { pipelineMode: choice(s.pipelineMode, ['planner_critic','full']) } : {}), ...(s.retrievalSetting ? { retrievalSetting: choice(s.retrievalSetting, ['auto','none','random','manual']) } : {}), ...(s.imageSize ? { imageSize: str(s.imageSize, 40) } : {}) };
}
export function materialReference(a) {
  obj(a);
  return { id: id(a.id), clientFileId: id(a.clientFileId || a.id), filename: str(a.filename, 255), format: str(a.format, 30), size: num(a.size, 100_000_000),
    sha256: /^[a-f0-9]{64}$/.test(a.sha256) ? a.sha256 : fail(), purpose: choice(a.purpose, ['', 'research', 'reference', 'source']), ...(a.referencePurpose ? {referencePurpose:choice(a.referencePurpose,['content','layout','color','style'])} : {}) };
}
function draft(d) {
  obj(d); obj(d.settings);
  return { text: str(d.text, 100000), caption: str(d.caption, 100000), avoid: str(d.avoid, 100000), mode: choice(d.mode, ['simple', 'advanced']), revision: num(d.revision),
    attachments: list(d.attachments, 10, materialReference), settings: { simple: settings(d.settings.simple), advanced: settings(d.settings.advanced) } };
}
function historyPointer(h) { obj(h);return {source:choice(h.source,['server','production']),jobId:id(h.jobId)}; }
function historyRun(h) { return {...historyPointer(h),sourceTaskId:str(h.sourceTaskId,100),status:str(h.status,40),ratio:str(h.ratio,40),candidates:num(h.candidates,200),reviews:num(h.reviews,100),originalCount:num(h.originalCount,1000),models:Object.fromEntries(['main','image','vision'].filter(role=>h.models?.[role]).map(role=>[role,{modelId:str(h.models[role].modelId,500),accessProvider:str(h.models[role].accessProvider,80)}]))}; }
function versionMetadata(v) {
  const metadata = {};
  if (v.vectorEngineUsed != null) metadata.vectorEngineUsed = choice(v.vectorEngineUsed,
    ['plot','elk','graphviz','smiles','recraft','llm-svg','composition']);
  if (v.vectorInputSyntax != null) metadata.vectorInputSyntax = choice(v.vectorInputSyntax,['mermaid']);
  if (v.sourceCode != null) {
    const source = obj(v.sourceCode);
    const language = choice(source.language,['python','dot','mermaid','smiles','elk-json']);
    const content = str(source.content, MAX_VERSION_SOURCE_BYTES);
    if (!content.trim() || /[\0\ud800-\udfff]/u.test(content) ||
        new TextEncoder().encode(content).length > MAX_VERSION_SOURCE_BYTES) fail();
    const clean = {language,content};
    if (source.filename !== undefined) {
      const filename = str(source.filename,160);
      if (!filename.trim() || /[\\/:\x00-\x1f\x7f]/.test(filename) || /^\.{1,2}$/.test(filename)) fail();
      clean.filename = filename;
    }
    metadata.sourceCode = clean;
  }
  return metadata;
}
function version(v) {
  obj(v);
  return { id: id(v.id), format: choice(v.format, ['png', 'svg']), ...(v.history ? {history:{...historyPointer(v.history),index:num(v.history.index,5)}} : {resultId: /^[a-f0-9]{64}$/.test(v.resultId) ? v.resultId : fail()}),
    number: num(v.number, 10000), ...(v.provisional===true?{provisional:true}:{}), parentId: optionalId(v.parentId), ...versionMetadata(v),
    ...(v.derivedFromVersionId == null ? {} : {derivedFromVersionId: id(v.derivedFromVersionId)}),
    runId: id(v.runId), origin: str(v.origin, 40), review: str(v.review, 1000), createdAt: num(v.createdAt) };
}
function branch(b) {
  obj(b); obj(b.refinements);
  const refinements = Object.fromEntries(Object.entries(b.refinements).map(([k,v]) => [id(k), draft(v)]));
  if (Object.keys(refinements).length > 500) fail();
  return { draft: draft(b.draft), refinements, targetId: optionalId(b.targetId), lastTargetId: optionalId(b.lastTargetId), groupId: optionalId(b.groupId), candidateId: optionalId(b.candidateId), versionId: optionalId(b.versionId), unreadVersionId: optionalId(b.unreadVersionId), navRevision: num(b.navRevision),
    groups: list(b.groups, 500, g => ({ id: id(g.id), number: num(g.number, 500), runId: id(g.runId), expected: num(g.expected, 6), candidates: list(g.candidates, 6, c => ({ id: id(c.id), label: str(c.label, 40), viewedVersionId: optionalId(c.viewedVersionId), versions: list(c.versions, 500, version) })) })) };
}
// A selection is a versioned unit. Never merge the publisher from one device
// with the content type, width or policy version from another.
const sameJournal = (a,b) => a === b || (a != null && b != null &&
  ['journalId','version','stage','purpose','contentType','widthMm','rasterKind','contentSource','figureTypeId']
    .every(k => a[k] === b[k]));

/** Bridge pre-task defaults and per-mode editors, without writing to a frozen
 * execution input or a refinement. Missing means inherit, null means cleared.
 * Independent legacy mode/path choices are retained. Only mirrored defaults
 * follow an edit to the task-level value. */
export function withTaskJournal(task, base) {
  if (!task?.branches) return task;
  const slots = [];
  for (const path of [task.path, task.path === 'svg' ? 'png' : 'svg']) {
    const draft = task.branches[path]?.draft;
    if (!draft) continue;
    for (const mode of [draft.mode, draft.mode === 'advanced' ? 'simple' : 'advanced']) {
      const value = draft.settings[mode]?.journalSelection;
      const prior = base?.branches[path]?.draft.settings[mode]?.journalSelection;
      slots.push({path,mode,value,prior});
    }
  }
  const defined = slots.filter(s => s.value !== undefined);
  const explicit = task.journalSelection !== undefined;
  if (!explicit && !defined.length) return task;
  let selection = explicit ? task.journalSelection : defined[0].value;
  const changedDefault = base && !sameJournal(selection,base.journalSelection);
  if (base && !changedDefault) {
    // A legacy editor may carry a stale task-level value alongside its edit.
    const edited = defined.find(s => !sameJournal(s.value,s.prior));
    if (edited) selection = edited.value;
  }
  let result = sameJournal(selection,task.journalSelection) ? task :
    {...task,journalSelection:structuredClone(selection)};
  const mirrors = !defined.length || defined.every(s => sameJournal(s.value,defined[0].value));
  if (!explicit || (base && !changedDefault)) return result;
  for (const {path,mode,value,prior} of slots) {
    if (sameJournal(value,selection)) continue;
    if (defined.length && (value === undefined || (base ?
      !sameJournal(value,prior) || !sameJournal(prior,base.journalSelection) : !mirrors))) continue;
    const branch = result.branches[path], {draft} = branch;
    const settings = {...draft.settings,[mode]:{...draft.settings[mode],journalSelection:structuredClone(selection)}};
    result = {...result,branches:{...result.branches,[path]:{...branch,draft:{...draft,settings}}}};
  }
  return result;
}

function task(t) {
  obj(t); obj(t.branches);
  const out = { id: id(t.id), ...(t.projectId == null ? {} : {projectId:optionalId(t.projectId)}), ...(Object.hasOwn(t,'deleted')?{deleted:bool(t.deleted)}:{}), ...(t.syncConflict?{syncConflict:{taskId:id(t.syncConflict.taskId),fields:list(t.syncConflict.fields,40,v=>str(v,1000))}}:{}), ...(t.updatedAt ? {updatedAt:num(t.updatedAt)} : {}), title: str(t.title, 160), automaticTitle: bool(t.automaticTitle), pinned: bool(t.pinned), archived: bool(t.archived), path: choice(t.path, ['png', 'svg']), activeRunId: optionalId(t.activeRunId),
    ...(t.journalSelection !== undefined ? {journalSelection:cleanWorkspaceJournalSelection(t.journalSelection)} : {}),
    ...(t.customVisualProfile !== undefined && {customVisualProfile:bool(t.customVisualProfile)}),
    ...(Object.hasOwn(t, 'done') ? { done: bool(t.done) } : {}),
    branches: { png: branch(t.branches.png), svg: branch(t.branches.svg) },
    runs: list(t.runs, 1000, r => ({ id: id(r.id), path: choice(r.path, ['png', 'svg']), kind: choice(r.kind, ['generate', 'refine', 'edit']), status: choice(r.status, ['submitting','running','succeeded','failed']), accepted: bool(r.accepted), groupId: id(r.groupId), candidateId: optionalId(r.candidateId), parentId: optionalId(r.parentId), input: draft(r.input), draftRevision: num(r.draftRevision), navRevision: num(r.navRevision), stage: str(r.stage, 2000), createdAt: num(r.createdAt), ...(r.history ? {history:historyRun(r.history)} : {}), ...(r.execution ? {execution:{version:1,...(r.execution.taskId?{taskId:id(r.execution.taskId)}:{}),simulation:bool(r.execution.simulation),...(r.execution.billing==='plus'?{billing:'plus'}:{}),...(r.execution.jobId?{jobId:id(r.execution.jobId)}:{})}} : {}), ...(r.error !== undefined ? {error: str(r.error, 2000)} : {}) })) };
  unique(out.runs.map(r=>r.id));
  if (out.activeRunId && !out.runs.some(r=>r.id===out.activeRunId)) fail();
  const allVersions = new Map();
  const derived = [];
  for (const [path, b] of Object.entries(out.branches)) {
    unique(b.groups.map(g=>g.id));
    const versions = b.groups.flatMap(g=>g.candidates.flatMap(c=>c.versions));
    const localIds = new Set();
    for (const v of versions) {
      if (allVersions.has(v.id)) fail();
      allVersions.set(v.id,v);
      localIds.add(v.id);
    }
    for (const key of ['targetId','lastTargetId','versionId','unreadVersionId']) if (b[key] && !versions.some(v=>v.id===b[key])) fail();
    if (b.targetId && !b.refinements[b.targetId]) fail();
    if (b.groupId && !b.groups.some(g=>g.id===b.groupId)) fail();
    for (const g of b.groups) {
      if (!out.runs.some(r=>r.id===g.runId && r.path===path)) fail();
      unique(g.candidates.map(c=>c.id));
      for (const c of g.candidates) {
        if (!c.versions.length || c.viewedVersionId && !c.versions.some(v=>v.id===c.viewedVersionId)) fail();
        for (const v of c.versions) {
          if (v.format!==path || !out.runs.some(r=>r.id===v.runId) || v.parentId && !localIds.has(v.parentId)) fail();
          if (v.derivedFromVersionId) {
            // Derivation starts a new SVG candidate, never a cross-format edit.
            if (path!=='svg' || v!==c.versions[0] || v.parentId) fail();
            derived.push(v);
          }
        }
      }
    }
  }
  // Look up provenance within this task only, after both paths are known.
  // Follow both edge types so a link to a descendant cannot create a cycle.
  const verified = new Set();
  for (const root of derived) {
    const seen = new Set();
    let v = root;
    while (v && !verified.has(v.id)) {
      if (seen.has(v.id)) fail();
      seen.add(v.id);
      const ref = v.derivedFromVersionId || v.parentId;
      if (!ref) break;
      v = allVersions.get(ref);
      if (!v) fail();
    }
    for (const key of seen) verified.add(key);
  }
  return withTaskJournal(out);
}
function project(p, liveIds) {
  obj(p);
  const title = str(p.title, 120);
  if (!title.trim()) fail();
  const out = {id:id(p.id), title, createdAt:num(p.createdAt), updatedAt:num(p.updatedAt)};
  if (p.kind !== undefined) out.kind = choice(p.kind, ['paper','grant','thesis','poster','other']);
  if (p.journalSelection != null) out.journalSelection = cleanWorkspaceJournalSelection(p.journalSelection);
  if (p.paletteId !== undefined) out.paletteId = normalizePublicationPaletteId(p.paletteId) ?? fail();
  if (p.fontFamily !== undefined) out.fontFamily = projectFont(p.fontFamily);
  if (p.visualProfile !== undefined) out.visualProfile = visualProfile(p.visualProfile);
  if (p.widthMm !== undefined) {
    if (!Number.isFinite(p.widthMm) || p.widthMm < 10 || p.widthMm > 1000) fail();
    out.widthMm = p.widthMm;
  }
  if (p.figureOrder !== undefined) {
    out.figureOrder = list(p.figureOrder, 1000, id);
    unique(out.figureOrder);
    if (out.figureOrder.some(taskId => !liveIds.has(taskId))) fail();
  }
  return out;
}
export function cleanWorkspace(state) {
  obj(state); if (state.schema !== WORKSPACE_SYNC_VERSION) fail();
  const tasks = list(state.tasks, 1000, task); unique(tasks.map(t=>t.id));
  if (!tasks.length || !tasks.some(t=>t.id===state.selectedTaskId)) fail();
  const purgedTasks = state.purgedTasks == null ? [] : list(state.purgedTasks, 10000, p => ({id:id(p.id),jobIds:list(p.jobIds,1000,id),...(p.materialIds?{materialIds:list(p.materialIds,10000,id)}:{})}));
  unique(purgedTasks.map(p=>p.id));
  if (tasks.some(t=>purgedTasks.some(p=>p.id===t.id || p.id===t.syncConflict?.taskId))) fail();
  const liveIds = new Set(tasks.filter(t=>!t.deleted).map(t=>t.id));
  const projects = state.projects === undefined ? [] : list(state.projects, 100, p=>project(p,liveIds));
  const projectIds = projects.map(p=>p.id);
  unique(projectIds);
  if (tasks.some(t=>t.projectId && !projectIds.includes(t.projectId))) fail();
  const clean = { ...(projects.length ? {projects} : {}), ...(purgedTasks.length ? {purgedTasks} : {}), schema: WORKSPACE_SYNC_VERSION, selectedTaskId: id(state.selectedTaskId), tasks };
  if (new TextEncoder().encode(JSON.stringify(clean)).length > MAX_WORKSPACE_BYTES) throw Object.assign(new Error('工作区超过当前同步容量，原草稿仍保留在本机。'), { status: 413 });
  return clean;
}
export const resultReferences = state => [...new Set(state.tasks.flatMap(t=>Object.values(t.branches).flatMap(b=>b.groups.flatMap(g=>g.candidates.flatMap(c=>c.versions.map(v=>v.resultId).filter(Boolean))))))];
