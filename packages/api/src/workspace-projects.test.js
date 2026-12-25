import test from 'node:test';
import assert from 'node:assert/strict';
import { historyJob } from './workspace-history.mjs';
import { mergeAccountHistory } from './workspace-history-merge.mjs';
import { PUBLICATION_PALETTE_IDS, normalizePublicationPaletteId, publicationPalette } from './publication-palettes.mjs';
import { cleanWorkspace, withTaskJournal } from './workspace-sync.mjs';
import { permanentlyRemoveTask } from './workspace-deletion.mjs';
import { newWorkspace, newTask } from './workspace-defaults.mjs';
import { defaultJournalSelection } from './journal-rules.js';

const project = {
  id: 'ms',
  title: 'Manuscript',
  kind: 'paper',
  journalSelection: defaultJournalSelection('nature'),
  paletteId: 'okabe_ito',
  fontFamily: 'Arial',
  widthMm: 85,
  figureOrder: ['f1', 'f2'],
  createdAt: 0,
  updatedAt: 1
};
function workspace() {
  const state = newWorkspace('f1');
  state.tasks.push(newTask('f2'));
  state.tasks[0].projectId = 'ms';
  return { ...state, projects: [structuredClone(project)] };
}
test('projects and task assignment survive cleaning and remote purge prunes order', () => {
  const clean = cleanWorkspace(workspace());
  assert.deepEqual(clean.projects, [project]);
  assert.equal(clean.tasks[0].projectId, 'ms');
  assert.deepEqual(cleanWorkspace(clean), clean);
  assert.deepEqual(cleanWorkspace(permanentlyRemoveTask(clean, 'f1')).projects[0].figureOrder, ['f2']);
});
test('legacy snapshots retain exactly the same JSON', () => {
  const state = newWorkspace('f1'),
    json = JSON.stringify(cleanWorkspace(state));
  state.tasks[0].projectId = null;
  assert.equal(JSON.stringify(cleanWorkspace({ ...state, projects: [] })), json);
});
test('task completion preserves explicit booleans and absence in legacy snapshots', () => {
  const state = workspace();
  assert.equal(Object.hasOwn(cleanWorkspace(state).tasks[0], 'done'), false);
  for (const done of [true, false]) {
    state.tasks[0].done = done;
    assert.equal(cleanWorkspace(state).tasks[0].done, done);
  }
  for (const invalid of [1, 'true', null]) {
    state.tasks[0].done = invalid;
    assert.throws(() => cleanWorkspace(state), {status: 400});
  }
});
test('invalid metadata and dangling or duplicate references reject the snapshot', () => {
  const bad = [
    (s) => (s.tasks[0].deleted = true),
    (s) => s.projects.push(s.projects[0]),
    (s) => (s.tasks[0].projectId = 'other'),
    (s) => s.projects[0].figureOrder.push('missing'),
    (s) => s.projects[0].figureOrder.push('f1')
  ];
  for (const [field, value] of Object.entries({
    paletteId: 'unknown',
    fontFamily: 'unlisted',
    widthMm: 1001,
    kind: 'undefined',
    title: '',
    updatedAt: 1.5
  }))
    bad.push((s) => (s.projects[0][field] = value));
  for (const mutate of bad) {
    const state = workspace();
    mutate(state);
    assert.throws(() => cleanWorkspace(state));
  }
});

test('project width and normalized publication palettes survive synchronization', () => {
  const state = workspace();
  for (const widthMm of [10,501,1000]) for (const paletteId of [...PUBLICATION_PALETTE_IDS,'okabe-ito']) {
    Object.assign(state.projects[0], {widthMm,paletteId});
    const saved = cleanWorkspace(state).projects[0];
    assert.equal(saved.widthMm,widthMm);
    assert.equal(saved.paletteId,paletteId==='okabe-ito'?'okabe_ito':paletteId);
    assert.ok(publicationPalette(paletteId).colors.length);
  }
  assert.equal(new Set(PUBLICATION_PALETTE_IDS).size,10);
  assert.equal(normalizePublicationPaletteId('constructor'),undefined);
  assert.equal(normalizePublicationPaletteId(''),undefined);
  for (const bad of [9.99,1000.01,NaN,'85']) {
    state.projects[0].widthMm=bad;
    assert.throws(()=>cleanWorkspace(state), {status:400});
  }
});

test('task journals round trip to older editors, including explicit clear and figure-derived content', () => {
  const state = workspace();
  const selection = {...project.journalSelection,contentSource:'figure-type',figureTypeId:'bar',contentType:'data'};
  for (const value of [selection,null]) {
    state.tasks[0].journalSelection=value;
    const snapshot=cleanWorkspace(state), task=snapshot.tasks[0];
    assert.deepEqual(task.journalSelection,value);
    assert.deepEqual(cleanWorkspace(snapshot),snapshot);
    for (const b of Object.values(task.branches)) for (const s of Object.values(b.draft.settings)) {
      assert.deepEqual(s.journalSelection,value);
      if (value) assert.notEqual(s.journalSelection,task.journalSelection);
    }
    assert.equal(Object.hasOwn(snapshot.tasks[1],'journalSelection'),false);
  }
  assert.equal(state.tasks[0].branches.png.draft.settings.simple.journalSelection,undefined);
  state.tasks[0].journalSelection={...selection,widthMm:1001};
  assert.throws(()=>cleanWorkspace(state),{status:400});
});

test('legacy active selection is promoted without flattening other modes or editing frozen inputs', () => {
  const state=workspace(), {draft}=state.tasks[0].branches.png;
  draft.mode='advanced';
  draft.settings.simple.journalSelection=defaultJournalSelection('plos-one');
  draft.settings.advanced.journalSelection=project.journalSelection;
  const clean = cleanWorkspace(state), task=clean.tasks[0];
  assert.deepEqual(task.journalSelection,project.journalSelection);
  assert.deepEqual(task.branches.png.draft.settings,draft.settings);
  assert.deepEqual(cleanWorkspace(clean),clean);
  const cleared=withTaskJournal({...task,journalSelection:null},task);
  assert.equal(cleared.branches.png.draft.settings.advanced.journalSelection,null);
  assert.deepEqual(cleared.branches.png.draft.settings.simple.journalSelection,draft.settings.simple.journalSelection);
  assert.equal(cleared.branches.svg.draft.settings.advanced.journalSelection,undefined);
  const legacy=structuredClone(task);
  legacy.branches.png.draft.settings.advanced.journalSelection=null;
  assert.equal(withTaskJournal(legacy,task).journalSelection,null);
});

test('history import projects the first selection safely and leaves later run inputs independent', () => {
  const job=(id, journalSelection, extra={}) => historyJob({id,userId:'owner',status:'completed',configurationMode:'advanced',
    journalSelection,methodContent:'synthetic',...extra},'production','owner');
  const original=job('one',{...project.journalSelection,unsupported:'must be dropped'});
  const next=job('two',defaultJournalSelection('plos-one'),{sourceTaskId:'one',jobType:'refine'});
  const state=cleanWorkspace(mergeAccountHistory(newWorkspace('f1'),[original,next]));
  const imported=state.tasks[1];
  assert.deepEqual(imported.journalSelection,project.journalSelection);
  assert.deepEqual(imported.runs[1].input.settings.advanced.journalSelection,next.journalSelection);
  assert.deepEqual(imported.branches.png.draft.settings.simple.journalSelection,project.journalSelection);
  imported.journalSelection=null;
  const roundTrip=cleanWorkspace(mergeAccountHistory(state,[original,next]));
  assert.equal(roundTrip.tasks[1].journalSelection,null);
  assert.equal(roundTrip.tasks[1].branches.png.draft.settings.advanced.journalSelection,null);
  assert.deepEqual(roundTrip.tasks[1].runs[0].input.settings.advanced.journalSelection,project.journalSelection);
  const invalid=mergeAccountHistory(newWorkspace('f1'),[job('bad',{journalId:'invalid'})]);
  assert.equal(Object.hasOwn(invalid.tasks[1],'journalSelection'),false);
});

test('sync v1 preserves a locked paper, independent snapshots and task opt-outs and rejects malformed bindings', () => {
  const state = workspace();
  const binding = { id: 'a', label: 'WT', role: 'categorical', color: '#0072B2', lineStyle: 'solid', marker: 'circle' };
  const visualProfile = { version: 1, lockMode: 'strict', palettes: { categorical: 'okabe_ito' }, entityBindings: [binding] };
  state.projects[0].visualProfile = visualProfile;
  state.tasks[0].customVisualProfile = true;
  const clean = cleanWorkspace(state);
  assert.equal(clean.schema, 1);
  assert.equal(clean.tasks[0].customVisualProfile, true);
  assert.deepEqual(clean.projects[0].visualProfile, visualProfile);
  assert.notEqual(clean.projects[0].visualProfile.entityBindings[0], binding);
  assert.deepEqual(cleanWorkspace(clean), clean);
  for (const entityBindings of [
    [{...binding,color:'#fff'}], [binding,{...binding,id:'b',label:' wt '}],
    Array.from({length:25},(_,i)=>({...binding,id:String(i),label:'S'+i}))
  ]) {
    state.projects[0].visualProfile = {...visualProfile,entityBindings};
    assert.throws(()=>cleanWorkspace(state), {status:400});
  }
});
