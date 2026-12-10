import test from 'node:test'
import assert from 'node:assert/strict'
import {createPlotRepair} from '../src/plot-code-repair.js'

test('two text-only fixes share one candidate budget across initial and reviewed versions', async () => {
  const repaired: string[] = []
  const run = createPlotRepair(async code => code.endsWith(' fixed') ? {base64:'png',error:''} : {base64:'',error:'NameError: missing label'},
    async (code, error) => {assert.match(error, /^NameError:/); repaired.push(code); return '```python\n'+code+' fixed\n```'}, () => true)
  assert.equal((await run('first')).code, 'first fixed')
  assert.equal((await run('review')).code, 'review fixed')
  assert.equal((await run('last')).rendered.base64, '')
  assert.deepEqual(repaired, ['first','review'])
})

test('immutable programs, transport failures and unchanged fixes stop immediately', async () => {
  for (const [error, enabled] of [['ValueError: sample',false],['render timed out',true],['SyntaxError: sample',true]] as const) {
    let calls = 0, renders = 0
    const run = createPlotRepair(async () => {renders++;return {base64:'',error}}, async code=>{calls++;return code},()=>enabled)
    assert.equal((await run('x')).code,'x')
    assert.deepEqual([calls,renders],[error.startsWith('Syntax')?1:0,1])
  }
})
