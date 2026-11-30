import assert from 'node:assert/strict'
import test from 'node:test'
import cases from '../../../test-support/fixtures/new-models-20261130.json' with {type:'json'}
import {memoryDb} from '../../../test-support/memory-db.mjs'
import {createModelLibraryStore} from '../src/model-library.js'

test('November 30 catalog admissions apply to fresh gateway bindings by channel and exact ID',async t=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-11-30T12:00:00+08:00'))
  const store=createModelLibraryStore({db:memoryDb(),secret:'fixture'})
  for(const {provider,id,selectable} of cases){
    const owner=provider+'/'+id
    const connection={id:'c',provider,label:provider,scope:provider==='tokendance'?'authorization':'browser'}
    const input={revision:0,intent:'add',connections:[connection],models:[{id:'m',connectionId:'c',modelId:id}]}
    if(selectable) assert.equal((await store.put(owner,input)).models[0].modelId,id)
    else {
      await assert.rejects(store.put(owner,input),{message:'在线目录已发现；此型号的调用适配尚未核对',businessCode:'MODEL_UNAVAILABLE'})
      assert.deepEqual((await store.get(owner)).models,[])
    }
  }
})
