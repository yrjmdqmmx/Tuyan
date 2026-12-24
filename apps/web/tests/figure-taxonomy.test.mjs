import test,{afterEach} from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import {render,screen,fireEvent,cleanup} from '@testing-library/react'
import FigureTypePicker from '../src/components/FigureTypePicker.jsx'
import {browseFigureReferences,selectFigureReferences} from '../../../packages/figure-taxonomy/src/library.js'
afterEach(cleanup)
test('navigation does not select parents; alias search chooses a concrete type directly',async()=>{
 const chosen=[];render(React.createElement(FigureTypePicker,{value:'method_framework',onChange:id=>chosen.push(id)}))
 fireEvent.click(screen.getByLabelText('图型'))
 await screen.findByRole('searchbox',{name:'搜索图类'})
 assert.ok(screen.getByRole('dialog',{name:'选择科研图型'}))
 fireEvent.click(screen.getByRole('button',{name:/分布与不确定性/}))
 assert.deepEqual(chosen,[])
 fireEvent.change(screen.getByRole('searchbox',{name:'搜索图类'}),{target:{value:'PCA'}})
 fireEvent.click(screen.getByRole('button',{name:/排序投影图 Ordination/}))
 assert.deepEqual(chosen,['ordination']);assert.equal(screen.queryByRole('dialog'),null)
})
test('library shares stable types, aliases, and explicit empty coverage',()=>{
 const matrix=browseFigureReferences({query:'SBGN ER'})
 assert.ok(matrix.references.some(row=>row.panelTypes.some(p=>p.typeId==='sbgn_er')))
 const empty=browseFigureReferences({figureTypeId:'streamgraph'})
 assert.equal(empty.totalItems,0)
 assert.ok(empty.facets.visualCategories.some(f=>f.value==='streamgraph'&&f.count===0))
 assert.ok(browseFigureReferences({figureTypeId:'energy_diagram'}).totalItems>0)
 assert.throws(()=>selectFigureReferences(['ref_279']),/许可/)
 const result=browseFigureReferences({figureGroup:'bioscience'})
 assert.ok(result.references.length)
 assert.ok(result.references.every(r=>r.license.permissions.modelInput))
})

test('API normalizers preserve type/data provenance and zero-case filters',async()=>{
 const {referenceLibraryRequest,getJobRequest}=await import('../../../packages/api/src/jobs.js');const saved=globalThis.fetch;
 const typeBody={figureTypeId:'bar',figureSpecVersion:'2026-10-10.v1',figureData:{source:'synthetic',rows:[{label:'A',value:2}],units:{value:'mg'}},figureContract:{id:'bar'}};
 globalThis.fetch=async(_url,opts)=>JSON.parse(opts.body).action==='referenceLibrary'?Response.json({code:0,references:[],facets:{visualCategories:[{value:'energy_diagram',count:0}]}}):Response.json({code:0,job:{id:'historic',...typeBody}});
 try{const health={runtime:'gateway',code:0};const library=await referenceLibraryRequest('http://localhost:1',health,{page:1});assert.deepEqual(library.facets.visualCategories,[{value:'energy_diagram',count:0}]);const job=await getJobRequest('http://localhost:1',health,'historic');assert.deepEqual(job.figureData,typeBody.figureData);assert.equal(job.figureTypeId,'bar');assert.deepEqual(job.figureContract,typeBody.figureContract)}finally{globalThis.fetch=saved}
})

test('Chinese intent matches only usable references and cross-facets match subsequent requests', () => {
 for (const query of ['信息图','图形摘要','工作流','实验流程','统计对比','流程图','方法框架']) {
  const {references} = browseFigureReferences({query})
  assert.ok(references.length, query)
  assert.ok(references.every(row => row.license.permissions.modelInput))
 }
 for (const options of [{figureGroup:'bioscience'},{visualCategory:'method_framework'},{query:'工作流'}]) {
  const {facets,totalItems} = browseFigureReferences(options)
  assert.ok(totalItems)
  assert.equal(facets.researchDomains.reduce((sum,d) => sum + d.count, 0), totalItems)
  for (const {value:researchDomain, count} of facets.researchDomains) {
   assert.ok(count)
   const result = browseFigureReferences({...options,researchDomain})
   assert.equal(result.totalItems, count)
   for (const {value:visualCategory,count:expected} of result.facets.visualCategories.filter(t => t.count)) {
    assert.equal(browseFigureReferences({...options,researchDomain,visualCategory}).totalItems, expected)
   }
  }
 }
})
