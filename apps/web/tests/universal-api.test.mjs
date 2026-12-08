import assert from 'node:assert/strict'
import {afterEach,test} from 'node:test'
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import {TokenDanceRecovery} from '../src/components/TokenDancePanel.jsx'
import {emptyUniversalDraft,saveUniversalDrafts,loadUniversalDrafts,universalDraftRoute,updateUniversalDraft,bindUniversalKey,universalKeyEnvelope,missingUniversalKeys} from '../src/lib/universalApi.js'
const oldFetch=globalThis.fetch,oldStorage=globalThis.localStorage
function drafts(){return Object.fromEntries(['main','vision','image'].map(role=>{const d=emptyUniversalDraft(role);d.declared=true;d.modelId='User/Exact-'+role;d.custom.baseUrl=`https://${role}.example.com/service/v1`;d.custom.catalogFormat='openai';d.custom.capabilities={text:role!=='image',vision:role!=='image',imageGeneration:role==='image',imageEditing:role==='image'};if(role==='image')d.custom.outputSizes=[{resolution:'1K',aspectRatio:'16:9',value:'1536x864'}];return[role,d]}))}
afterEach(()=>{cleanup();window.localStorage.clear();globalThis.fetch=oldFetch;globalThis.localStorage=oldStorage})
test('metadata persistence excludes keys; changed endpoints reject old bindings; unknown models require declaration',()=>{
 const d=drafts(),key=bindUniversalKey(d.main,'fixture-only-key');saveUniversalDrafts({...d,main:{...d.main,apiKey:'must-not-save'}},window.localStorage)
 assert.doesNotMatch(window.localStorage.getItem('tuyan.universal-api.v1'),/must-not-save|fixture-only-key/)
 assert.equal(loadUniversalDrafts(window.localStorage).main.modelId,d.main.modelId)
 const updated=updateUniversalDraft(d.main,{custom:{baseUrl:'https://other.example.com/v1'}})
 assert.equal(updated.clearKey,true);assert.equal(updated.draft.modelId,d.main.modelId);assert.equal(updated.draft.declared,false)
 assert.deepEqual(missingUniversalKeys({main:universalDraftRoute({...updated.draft,declared:true})},['main'],universalKeyEnvelope({main:updated.draft},{main:key})),['main'])
 assert.throws(()=>universalDraftRoute({...d.main,declared:false}),/能力记录/)
 window.localStorage.setItem('tuyan.universal-api.v1',JSON.stringify({version:1,roles:{main:{modelId:'preserved-ID',declared:true,custom:{capabilities:null,inputLimits:{mimeTypes:null}}}}}))
 const restored=loadUniversalDrafts(window.localStorage).main
 assert.equal(restored.modelId,'preserved-ID');assert.equal(restored.declared,false);assert.ok(Array.isArray(restored.custom.inputLimits.mimeTypes))
})
test('recovery explains not-sent separately from uncertain billed calls without a TokenDance account action',()=>{
 const job={id:'j',status:'failed',recovery:{channel:'custom',canResume:false,message:'输入图片超限',requestState:'not_sent'}}
 const view=render(React.createElement(TokenDanceRecovery,{job,controller:{},onResumed:()=>{}}))
 assert.ok(screen.getByText(/本次失败步骤未发起模型请求/));assert.equal(screen.queryByText(/存在结果不确定/),null);assert.equal(screen.queryByText('前往账户处理'),null)
 view.rerender(React.createElement(TokenDanceRecovery,{job:{...job,recovery:{...job.recovery,requestState:'unknown'}},controller:{}}))
 assert.ok(screen.getByText(/存在结果不确定的调用/))
})
