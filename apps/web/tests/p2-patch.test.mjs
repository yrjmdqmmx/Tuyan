import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { plusPatchRequest } from '../../../packages/api/src/plus-patch.mjs';
import SvgAiPatchDialog from '../src/components/SvgAiPatchDialog.jsx';
import WorkspaceSvgEditor from '../src/workspace/WorkspaceSvgEditor.jsx';
import { parseSvg } from '../src/lib/svgDocument.js';
import { alignmentBoxes, patchNeighborhood, patchVisualInput } from '../src/lib/svgPatchContext.js';

const h=React.createElement, userId='owner', base='https://workspace.test';
const {svg,root}=parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200">'+
  '<rect data-tuyan-id="a" id="first" x="10" y="20" width="22" height="18" fill="#1166cc"/>'+
  '<rect data-tuyan-id="b" x="90" y="50" width="22" height="18" fill="#112244"/>'+
  '<text data-tuyan-id="note" x="11" y="12">单位 mg/L</text></svg>');
const canvas={root,bounds:node=>({x:+node.getAttribute('x'),y:+node.getAttribute('y'),width:22,height:18})};
const options={base,userId,svg,targetIds:['a','b'],canvas,onClose(){},defaultPalette:'okabe_ito'};
const managed={...options,settings:{plusMode:'balanced',plusMainModel:'zenmux:openai/gpt-6.3-astra'},
  plusEnabled:true,plusSummary:{available:122,held:2}};
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const membership={status:'active',planId:'max',available:115,held:0};
const patch=body=>({code:0,mode:'operations',appliedOps:1,patchedIds:['a'],svg:body.svg.replace('#1166cc','#cc4411'),
  summary:'首个图形改为橙色',warnings:['请复核色彩对比度']});
const button=name=>screen.getByRole('button',{name});
const preview=()=>screen.findByRole('button',{name:'应用到画布（可撤销）'});
const type=instruction=>fireEvent.change(screen.getByLabelText('修改要求'),{target:{value:instruction}});
const intercept=(t,handler)=>{
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const body=JSON.parse(init.body);
    calls.push({body,url,init});
    assert.equal(init.credentials,'include');assert.equal(init.method,'POST');assert.ok(init.signal instanceof AbortSignal);
    return handler(body,calls.length);
  });
  return calls;
};
function raster(t,{fail=false,large=false}={}) {
  const frames=[],outlines=[];
  const image=window.HTMLImageElement.prototype, decode=Object.getOwnPropertyDescriptor(image,'decode');
  image.decode=async()=>{if(fail)throw Error('unavailable');};
  t.after(()=>{if(decode)Object.defineProperty(image,'decode',decode);else delete image.decode;});
  t.mock.method(window.HTMLCanvasElement.prototype,'getContext',function(){
    return {fillRect(){},drawImage(image,x,y,w,h){frames.push([w,h]);},
      strokeRect(...args){outlines.push({color:this.strokeStyle,args});}};
  });
  t.mock.method(window.HTMLCanvasElement.prototype,'toDataURL',()=>{
    const value=large&&frames.length===1?'iVBORw0KGgo'+'A'.repeat(2796200):png;
    return 'data:image/png;base64,'+value;
  });
  return {frames,outlines};
}
afterEach(cleanup);

test('nearest 64 visible neighbors, viewBox highlights, parent coordinates and a bounded PNG are accepted by the managed contract',async t=>{
  const {frames,outlines}=raster(t,{large:true});
  const scene=parseSvg(svg.replace('</svg>','<rect data-tuyan-id="hidden" display="none" x="12" y="22"/>'+
    Array.from({length:80},(_,i)=>'<text data-tuyan-id="neighbor-'+i+'" x="'+(i+120)+'" y="100">'+'文'.repeat(300)+'</text>').join('')+'</svg>'));
  const scoped={...canvas,root:scene.root}, ids=['a','b'];
  const {highlights,neighbors}=patchNeighborhood(scoped,ids);
  assert.equal(neighbors.length,64);assert.deepEqual(highlights,[alignmentBoxes(scoped,ids).a,alignmentBoxes(scoped,ids).b]);
  assert.deepEqual(neighbors[0],{id:'note',tag:'text',text:'单位 mg/L',bbox:{x:11,y:12,width:22,height:18}});
  assert.ok(!neighbors.some(n=>['a','b','hidden','neighbor-79'].includes(n.id)));
  assert.equal(neighbors.at(-1).text.length,256);
  const visual=await patchVisualInput(scene.svg,ids,scoped);
  assert.deepEqual(frames,[[1024,512],[768,384]]);
  assert.equal(outlines.length,8);assert.equal(outlines[1].color,'#d21f65');
  assert.deepEqual(outlines[0].args,[23.6,49.2,60.32,50.08]);
  assert.equal(visual.previewPngBase64,png);
  assert.deepEqual(visual.neighborSummaries,neighbors);
  const data={...visual,svg:scene.svg,targetIds:ids,instruction:'修改颜色'};
  assert.deepEqual(plusPatchRequest(data),data);
  const transformed=parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><g transform="scale(2)"><rect data-tuyan-id="r"/></g></svg>');
  let parent;
  alignmentBoxes({root:transformed.root,bounds:(node,frame)=>{parent=frame;return canvas.bounds(node);}},['r']);
  assert.equal(parent.localName,'g');
});

test('style, palette and alignment request only free operations, preview before applying and never send Plus settings',async t=>{
  const applied=[],calls=intercept(t,body=>Response.json(patch(body)));
  render(h(SvgAiPatchDialog,{...managed,onApply:next=>applied.push(next)}));
  for(const [label,op] of [['统一样式','setStrokeWidth'],['换期刊色板','applyPalette'],['对齐','alignElements']]){
    fireEvent.click(await screen.findByRole('button',{name:label}));
    const apply=await preview(),{url,body,init}=calls.at(-1);
    assert.equal(url,base+'/paperbanana-api');
    assert.equal(init.headers['X-Tuyan-Figure-Export'],'1');assert.equal(init.headers['X-Workspace-Account'],userId);
    assert.deepEqual(Object.keys(body).sort(),['action','operations','svg','targetIds']);
    assert.equal(body.action,'patchSvgElements');assert.equal(body.operations[0].op,op);
    if(op==='applyPalette')assert.equal(body.operations[0].palette,'okabe_ito');
    if(op==='alignElements')assert.deepEqual(body.operations[0].bboxes,{...alignmentBoxes(canvas,body.targetIds)});
    assert.equal(applied.length,0);assert.ok(screen.getByText('快捷修改预览'));assert.ok(screen.getByText('1 个对象变更'));
    assert.match(decodeURIComponent(screen.getByAltText('修改前').src),/#1166cc/);
    assert.match(decodeURIComponent(screen.getByAltText('修改后').src),/#cc4411/);
    assert.ok(screen.getByText('请复核色彩对比度'));
    fireEvent.click(op==='alignElements'?apply:button('放弃'));
  }
  await waitFor(()=>assert.equal(applied.length,1));
  assert.equal(calls.length,3);
});

test('Plus replays the exact request after a lost response and a reopened dialog, updating credits before explicit apply',async t=>{
  const {frames}=raster(t);
  const calls=intercept(t,(body,n)=>{
    if(n===1)throw new TypeError('offline');
    return Response.json({...patch(body),actualCredits:7,membership,simulation:false});
  });
  const applied=[],receipts=[],retryRef={current:null};
  let refresh=0;
  const props={...managed,retryRef,base:base+'/api/',onApply:next=>applied.push(next),
    onPlusMembership:(...args)=>receipts.push(args),onPlusRefresh:()=>refresh++};
  const first=render(h(SvgAiPatchDialog,props));
  assert.ok(screen.getByText(/预留积分.*放弃预览仍会计费.*可用 122/));
  type('改成橙色');fireEvent.click(button('预览 AI 修改'));
  await screen.findByText(/尚未确认托管精修结果/);
  assert.equal(calls.length,1);assert.equal(refresh,1);assert.equal(applied.length,0);
  const {url,body,init}=calls[0];
  assert.equal(url,base+'/api/plus/patch');assert.equal(init.headers['X-Workspace-Account'],userId);
  assert.match(body.key,/^patch-[a-z\d-]+$/);
  assert.deepEqual(body,{...plusPatchRequest(body),key:body.key,mode:'balanced',mainModel:managed.settings.plusMainModel});
  assert.equal(body.previewPngBase64,png);assert.equal(body.neighborSummaries[0].text,'单位 mg/L');
  first.unmount();
  render(h(SvgAiPatchDialog,{...props,canvas:{...canvas,bounds:()=>{throw Error('changed');}}}));
  assert.equal(screen.getByLabelText('修改要求').value,'改成橙色');
  fireEvent.click(button('用原编号重试'));
  const apply=await preview();
  assert.equal(calls.length,2);assert.deepEqual(calls[1].body,body);
  assert.equal(frames.length,1);assert.equal(retryRef.current,null);
  assert.deepEqual(receipts,[[userId,membership]]);
  assert.ok(screen.getByText(/实结积分 7 · 可用 115 · 预留 0/));
  assert.equal(applied.length,0);
  fireEvent.click(apply);await waitFor(()=>assert.equal(applied.length,1));
});

test('a retired Astra pick is rejected before reserving and asks for a new model instead of a same-key retry',async t=>{
  raster(t);
  const calls=intercept(t,body=>body.mainModel==='zenmux:openai/gpt-6.2-astra'
    ?Response.json({code:'PLUS_MODEL_NOT_AVAILABLE'},{status:403}):Response.json({...patch(body),actualCredits:3,membership}));
  const retryRef={current:null},retired={...managed.settings,plusMainModel:'zenmux:openai/gpt-6.2-astra'};
  const view=render(h(SvgAiPatchDialog,{...managed,settings:retired,retryRef,onApply(){}}));
  type('改成橙色');fireEvent.click(button('预览 AI 修改'));
  await screen.findByText(/已下线或不在当前方案内/);
  assert.equal(retryRef.current,null);assert.equal(screen.queryByRole('button',{name:'用原编号重试'}),null);
  view.rerender(h(SvgAiPatchDialog,{...managed,retryRef,onApply(){}}));
  fireEvent.click(button('预览 AI 修改'));
  await preview();
  assert.equal(calls.length,2);assert.equal(calls[1].body.mainModel,'zenmux:openai/gpt-6.3-astra');
  assert.notEqual(calls[1].body.key,calls[0].body.key);
});

test('Plus simulation updates the receipt without creating a blank candidate, and guests cannot trigger managed inference',async t=>{
  const calls=intercept(t,()=>Response.json({code:0,mode:'simulation',patchedIds:[],actualCredits:1,membership,simulation:true}));
  const updates=[],applied=[];
  const props={...managed,plusSimulation:true,onApply:next=>applied.push(next),onPlusMembership:(...args)=>updates.push(args)};
  const view=render(h(SvgAiPatchDialog,props));
  assert.ok(screen.getByText(/Plus 模拟模式/));
  type('加大字号');fireEvent.click(button('预览 AI 修改'));
  await screen.findByText(/模拟结算.*未调用模型.*原图未修改/);
  assert.deepEqual(updates,[[userId,membership]]);
  assert.equal(applied.length,0);assert.equal(screen.queryByAltText('修改后'),null);
  assert.equal(screen.queryByRole('button',{name:/应用到画布/}),null);
  view.unmount();render(h(SvgAiPatchDialog,{...props,userId:undefined}));
  assert.ok(button('预览 AI 修改').disabled);
  assert.equal((await screen.findByRole('button',{name:'统一样式'})).disabled,false);
  assert.equal(calls.length,1);
});

test('TokenDance keeps the main route when an offline raster fails and includes only successfully measured neighbors',async t=>{
  raster(t,{fail:true});
  const calls=intercept(t,body=>Response.json(patch(body)));
  const main={libraryModelId:'model',connectionId:'c',accessProvider:'tokendance',modelId:'text'};
  const models={summary:{tokenDance:{connected:true}},registryStatus:'ready',registry:{routeContractVersion:1,
    providers:{tokendance:{models:[{id:'text',roles:['main','vision'],capabilities:{},selectable:true}]}}},
    library:{revision:1,connections:[{id:'c',provider:'tokendance',scope:'account',hasCredential:false}],
      models:[{id:'model',modelId:'text',connectionId:'c'}]}};
  render(h(SvgAiPatchDialog,{...options,models,settings:{models:{main}}}));
  type('加大字号');fireEvent.click(button('预览 AI 修改'));await preview();
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].body,{svg,targetIds:options.targetIds,action:'patchSvgElements',instruction:'加大字号',
    mainRoute:{accessProvider:'tokendance',modelId:'text'},neighborSummaries:patchNeighborhood(canvas,options.targetIds).neighbors});
});

test('an identical SVG on a different revision, a lock and a read-only transition cannot apply the preview',async t=>{
  const calls=intercept(t,body=>Response.json(patch(body))),applied=[];
  const baseline={svg}, props={...options,baseRevision:baseline,revision:baseline,onApply:next=>applied.push(next)};
  const view=render(h(SvgAiPatchDialog,props));
  fireEvent.click(await screen.findByRole('button',{name:'统一样式'}));await preview();
  view.rerender(h(SvgAiPatchDialog,{...props,readOnly:true}));
  assert.ok((await preview()).disabled);
  view.rerender(h(SvgAiPatchDialog,{...props,revision:{svg}}));
  assert.ok((await preview()).disabled);
  assert.ok(screen.getByText(/画布已变化，请放弃本次预览/));
  view.unmount();
  render(h(SvgAiPatchDialog,{...options,svg:svg.replace('id="first"','id="first" data-tuyan-locked="true"')}));
  assert.ok(screen.getByText(/锁定/));assert.equal(screen.queryByRole('button',{name:'统一样式'}),null);
  assert.equal(calls.length,1);assert.equal(applied.length,0);
});

test('the live editor asks about protected geometry only at commit, then undoes the whole patch in one step',async t=>{
  const calls=intercept(t,body=>Response.json({...patch(body),svg:body.svg.replace('width="22"','width="64"')}));
  let allow=false;const confirm=t.mock.method(window,'confirm',()=>allow);
  render(h(WorkspaceSvgEditor,{standalone:true,initialSvg:svg,dataProtected:true,figureTools:{models:{},userId,base,settings:{}}}));
  await screen.findByLabelText('SVG 直接编辑画布');
  const width=()=>screen.getByTestId('svg-document-host').shadowRoot.querySelector('#first').getAttribute('width');
  fireEvent.click(button('图层 / 对象'));fireEvent.click(button('对象：矩形 · first'));fireEvent.click(button('AI 修改所选'));
  fireEvent.click(await screen.findByRole('button',{name:'统一样式'}));
  const apply=await preview();
  assert.equal(confirm.mock.callCount(),0);assert.equal(width(),'22');
  fireEvent.click(apply);
  await screen.findByText(/数据编码几何受保护/);assert.equal(width(),'22');
  allow=true;fireEvent.click(apply);await waitFor(()=>assert.equal(width(),'64'));
  assert.equal(confirm.mock.callCount(),2);assert.equal(calls.length,1);
  fireEvent.click(button('撤销'));await waitFor(()=>assert.equal(width(),'22'));
  assert.ok(button('撤销').disabled);
});
