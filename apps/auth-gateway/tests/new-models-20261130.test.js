import assert from 'node:assert/strict'
import test from 'node:test'
import cases from '../../../test-support/fixtures/new-models-20261130.json' with {type:'json'}
import {memoryDb} from '../../../test-support/memory-db.mjs'
import {createModelLibraryStore} from '../src/model-library.js'

test('November 30 catalog admissions apply to fresh gateway bindings by channel and exact ID',async t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T12:00:00+08:00'))
  const store=createModelLibraryStore({db:memoryDb(),secret:'fixture'})
  for(const {provider,id} of cases){
    const owner=provider+'/'+id
    const connection={id:'c',provider,label:provider,scope:provider==='tokendance'?'authorization':'browser'}
    if (provider === 'bailian' && ['kimi-k3.1-pro-prime','Xing/Xing4.1-Preview','vidu/viduq3.1-fast_reference2image'].includes(id)) connection.bailian = {workspaceId:'offline',region:'cn-beijing'}
    const input={revision:0,intent:'add',connections:[connection],models:[{id:'m',connectionId:'c',modelId:id}]}
    assert.equal((await store.put(owner,input)).models[0].modelId,id)
  }
})
