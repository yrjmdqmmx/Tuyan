import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanWorkspace, resultReferences } from './workspace-sync.mjs'
import { newWorkspace, newTask, newDraft } from './workspace-defaults.mjs'

function add(task, format, id, from) {
  const b = task.branches[format]
  const runId = 'run-' + id
  const version = {
    id,
    format,
    number: 1,
    parentId: null,
    runId,
    origin: from ? 'decompose' : 'generate',
    resultId: (format === 'png' ? 'a' : 'b').repeat(64),
    review: '',
    createdAt: 1,
    ...(from ? { derivedFromVersionId: from } : {})
  }
  task.runs.push({
    id: runId,
    path: format,
    kind: from ? 'edit' : 'generate',
    status: 'succeeded',
    accepted: true,
    groupId: runId,
    candidateId: null,
    parentId: null,
    input: newDraft(),
    draftRevision: 0,
    navRevision: 0,
    stage: '',
    createdAt: 1
  })
  b.groups.push({
    id: runId,
    number: b.groups.length + 1,
    runId,
    expected: 1,
    candidates: [{ id: 'candidate-' + id, label: 'A', viewedVersionId: id, versions: [version] }]
  })
  return version
}
function setup() {
  const state = newWorkspace('a')
  const [task] = state.tasks
  const png = add(task, 'png', 'png1')
  const svg = add(task, 'svg', 'svg1', 'png1')
  return { state, task, png, svg }
}
test('derived SVG roots survive sync, asset accounting, subsequent same-format edits and ecosystem branches', () => {
  const { state, task, svg } = setup()
  const edit = { ...svg, id: 'svg2', parentId: 'svg1', number: 2, derivedFromVersionId: undefined }
  task.branches.svg.groups[0].candidates[0].versions.push(edit)
  add(task, 'svg', 'canvas', 'svg2').origin = 'ecosystem'
  const clean = cleanWorkspace(state)
  assert.deepEqual(cleanWorkspace(clean), clean)
  const [source, canvas] = clean.tasks[0].branches.svg.groups
  assert.equal(source.candidates[0].versions[0].derivedFromVersionId, 'png1')
  assert.equal(source.candidates[0].versions[1].parentId, 'svg1')
  assert.equal(canvas.candidates[0].versions[0].derivedFromVersionId, 'svg2')
  assert.deepEqual(resultReferences(clean), ['a'.repeat(64), 'b'.repeat(64)])
})
test('legacy snapshots omit source metadata and retain their exact serialized form', () => {
  const { state, svg } = setup()
  delete svg.derivedFromVersionId
  const raw = JSON.stringify(cleanWorkspace(state))
  assert.doesNotMatch(raw, /derivedFromVersionId/)
  assert.equal(JSON.stringify(cleanWorkspace(JSON.parse(raw))), raw)
  state.projects = [{ id: 'p', title: 'Study', paletteId: 'okabe-ito', createdAt: 0, updatedAt: 1 }]
  assert.equal(cleanWorkspace(state).projects[0].paletteId, 'okabe_ito')
})
test('same-path parent constraints, task boundaries and acyclic provenance are enforced', () => {
  for (const mutate of [
    ({ svg }) => {
      delete svg.derivedFromVersionId
      svg.parentId = 'png1'
    },
    ({ svg }) => {
      svg.derivedFromVersionId = 'missing'
    },
    ({ svg }) => {
      svg.derivedFromVersionId = 'svg1'
    },
    ({ svg }) => {
      svg.derivedFromVersionId = '../untrusted'
    },
    ({ png }) => {
      png.derivedFromVersionId = 'svg1'
    },
    ({ task, svg }) => {
      add(task, 'svg', 'same')
      svg.parentId = 'same'
    },
    ({ task, svg }) => {
      add(task, 'svg', 'other', 'svg1')
      svg.derivedFromVersionId = 'other'
    },
    ({ task, svg }) => {
      add(task, 'svg', 'other').parentId = 'svg1'
      svg.derivedFromVersionId = 'other'
    },
    ({ state, svg }) => {
      const t = newTask('external')
      state.tasks.push(t)
      add(t, 'png', 'outside')
      svg.derivedFromVersionId = 'outside'
    },
    ({ task, svg }) => {
      task.branches.svg.groups[0].candidates[0].versions.push({ ...svg, id: 'another' })
    }
  ]) {
    const fixture = setup()
    mutate(fixture)
    assert.throws(() => cleanWorkspace(fixture.state), { status: 400 })
  }
})

test('schema 1 retains bounded read-only vector provenance and drops unknown source fields', () => {
  const {state,svg}=setup()
  const read=() => cleanWorkspace(state).tasks[0].branches.svg.groups[0].candidates[0].versions[0]
  const legacy=read()
  assert.equal(Object.hasOwn(legacy,'sourceCode'),false)
  Object.assign(svg,{vectorEngineUsed:'elk',vectorInputSyntax:'mermaid'})
  const content='图'.repeat(16*1024)
  for(const language of ['mermaid','smiles','elk-json','dot','python']){
    svg.sourceCode={language,content,filename:'figure.src',run:true,apiKeys:{}}
    assert.deepEqual(read(),{...legacy,vectorEngineUsed:'elk',vectorInputSyntax:'mermaid',
      sourceCode:{language,content,filename:'figure.src'}})
  }
  const valid={language:'python',content:'print(42)'}
  for(const extra of [{language:'tikz'},{language:'js'},{content:''},{content:content+'x'},
    {content:'\ud800'},{filename:'../figure.py'},{filename:'x\\p.py'},{filename:'a\n.py'}]) {
    svg.sourceCode={...valid,...extra}
    assert.throws(read,{status:400})
  }
  svg.sourceCode=valid
  svg.vectorEngineUsed='unknown'
  assert.throws(read,{status:400})
  svg.vectorEngineUsed='plot'
  svg.vectorInputSyntax='dot'
  assert.throws(read,{status:400})
  delete svg.vectorInputSyntax
  assert.equal(cleanWorkspace(state).schema,1)
})
test('source metadata counts against the total serialized workspace cap', () => {
  const {state,task,svg}=setup()
  const versions=task.branches.svg.groups[0].candidates[0].versions
  svg.sourceCode={language:'dot',content:'x'.repeat(48*1024)}
  for(let i=2;i<=42;i++){
    versions.push({...svg,number:i,id:'version'+i,parentId:versions.at(-1).id,derivedFromVersionId:undefined})
  }
  assert.throws(()=>cleanWorkspace(state),{status:413})
  versions.length=38
  assert.equal(cleanWorkspace(state).schema,1)
})

test('task journal mirrors and explicit opt-out coexist with a derived SVG and immutable run inputs', async () => {
  const { defaultJournalSelection } = await import('./journal-rules.js')
  const { state, task, svg } = setup()
  const executed = defaultJournalSelection('nature')
  const chosen = defaultJournalSelection('plos-one')
  task.journalSelection = chosen
  task.runs[1].input.settings.simple.journalSelection = executed
  Object.assign(svg, { vectorEngineUsed: 'elk', vectorInputSyntax: 'mermaid',
    sourceCode: { language: 'mermaid', content: 'graph LR\n A --> B' } })
  for (const selection of [chosen, null]) {
    task.journalSelection = selection
    const saved = cleanWorkspace(state)
    const [restored] = saved.tasks
    assert.deepEqual(restored.journalSelection, selection)
    assert.deepEqual(restored.branches.svg.draft.settings.simple.journalSelection, selection)
    assert.deepEqual(restored.runs[1].input.settings.simple.journalSelection, executed)
    assert.deepEqual(restored.branches.svg.groups[0].candidates[0].versions[0], svg)
    assert.deepEqual(cleanWorkspace(saved), saved)
  }
})
