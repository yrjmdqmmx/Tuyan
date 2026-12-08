import test, {afterEach} from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react'
import WorkflowOptions, {workflowExplanation} from '../src/components/WorkflowOptions.jsx'
import ModelPicker from '../src/components/ModelPicker.jsx'
import JobStatus from '../src/components/JobStatus.jsx'
import ResultFigure from '../src/components/ResultFigure.jsx'

afterEach(cleanup)
test('workflow cards support selection, keyboard focus, Escape, hover and tap help', () => {
  let selected=''
  render(React.createElement(WorkflowOptions,{value:'full',onChange:value=>selected=value,body:{generationPath:'model-v1',maxCriticRounds:1,visionMode:'none'}}))
  fireEvent.click(screen.getByRole('radio',{name:/快速生成/}))
  assert.equal(selected,'planner_critic')
  const help=screen.getByRole('button',{name:'快速生成说明'})
  fireEvent.focus(help)
  assert.equal(help.getAttribute('aria-expanded'),'true')
  assert.ok(screen.getByRole('region',{name:'快速生成说明'}).textContent.includes('最多评审 1 次'))
  fireEvent.keyDown(help,{key:'Escape'})
  assert.equal(help.getAttribute('aria-expanded'),'false')
  fireEvent.mouseEnter(help.parentElement)
  assert.equal(help.getAttribute('aria-expanded'),'true')
  fireEvent.mouseLeave(help.parentElement)
  assert.equal(help.getAttribute('aria-expanded'),'false')
  fireEvent.click(help)
  assert.equal(help.getAttribute('aria-expanded'),'true')
  fireEvent.click(help)
  assert.equal(help.getAttribute('aria-expanded'),'false')
})
test('workflow explanations differentiate visual assistance, rendered SVG and plot rerender', () => {
  assert.match(workflowExplanation('demo_full',{maxCriticRounds:5,visionMode:'assist',referenceImages:[{}]}).join(' '),/视觉模型观察.*风格.*最多 5 轮.*主模型.*上一张图/)
  assert.match(workflowExplanation('demo_planner_critic',{maxCriticRounds:2,visionMode:'none',outputFormat:'svg'}).join(' '),/先生成 SVG.*实际画面与完整代码.*每轮包含检查.*不追加最终复审/)
  assert.match(workflowExplanation('demo_planner_critic',{maxCriticRounds:2,visionMode:'none',taskName:'plot'}).join(' '),/主模型直接读图.*重写绘图代码/)
})
test('vision none is a role choice and does not send a fake model route', () => {
  let mode='assist', routeCalls=0
  render(React.createElement(ModelPicker,{label:'视觉模型',role:'vision',allowCustom:true,visionMode:mode,onVisionModeChange:value=>mode=value,onRouteChange:()=>routeCalls++,route:{accessProvider:'example',modelId:'saved-model'},registry:{providers:{example:{models:[{id:'saved-model',label:'Saved Model',roles:['vision'],selectable:true,capabilities:{}}]}}}}))
  fireEvent.click(screen.getByRole('button',{name:'视觉模型'}))
  const choices=[...document.querySelectorAll('.model-provider-rail > button')]
  assert.deepEqual(choices.slice(0,2).map(button=>button.getAttribute('aria-label')),['无','通用 API'])
  fireEvent.click(screen.getByRole('button',{name:'无'}))
  assert.equal(mode,'none')
  assert.equal(routeCalls,0)
})
for (const accessProvider of ['custom','openai']) test(`disabled vision opens a neutral view and preserves its ${accessProvider} draft`, () => {
  const route={accessProvider,modelId:'saved-model'}, changes=[]
  render(React.createElement(ModelPicker,{label:'视觉模型',role:'vision',allowCustom:true,visionMode:'none',onVisionModeChange:value=>changes.push(value),onRouteChange:value=>changes.push(value),route,registry:{providers:{openai:{models:[{id:'saved-model',label:'Saved Model',roles:['vision'],selectable:true,capabilities:{}}]}}},renderCustomSettings:()=>React.createElement('p',null,'Custom editor')}))
  fireEvent.click(screen.getByRole('button',{name:'视觉模型'}))
  assert.ok(screen.getByRole('region',{name:'视觉模型未启用'}))
  assert.equal(screen.queryByRole('region',{name:'通用 API 配置'}),null)
  assert.equal(screen.queryByRole('region',{name:'具体模型列表'}),null)
  assert.equal(screen.queryByText('Custom editor'),null)
  assert.deepEqual(changes,[])
  fireEvent.click(screen.getByRole('button',{name:'关闭模型选择'}))
  fireEvent.click(screen.getByRole('button',{name:'视觉模型'}))
  assert.ok(screen.getByRole('region',{name:'视觉模型未启用'}))
  assert.deepEqual(changes,[])
  fireEvent.click(screen.getByRole('button',{name:'通用 API'}))
  assert.ok(screen.getByText('Custom editor'))
  assert.deepEqual(changes,[{accessProvider:'custom',modelId:accessProvider==='custom'?'saved-model':''}])
  assert.deepEqual(route,{accessProvider,modelId:'saved-model'})
  fireEvent.click(screen.getByRole('button',{name:'无'}))
  fireEvent.click(screen.getByRole('button',{name:'视觉模型'}))
  assert.ok(screen.getByRole('region',{name:'视觉模型未启用'}))
  assert.equal(screen.queryByText('Custom editor'),null)
})
test('mobile disabled vision opens the option list and resizing does not expose the saved custom editor', () => {
  const previous=window.matchMedia
  let resize
  window.matchMedia=()=>({matches:true,addEventListener(_event,handler){resize=handler},removeEventListener(){}})
  try {
    render(React.createElement(ModelPicker,{label:'视觉模型',role:'vision',allowCustom:true,visionMode:'none',onVisionModeChange(){},route:{accessProvider:'custom',modelId:'saved-custom'},registry:{providers:{}},renderCustomSettings:()=>React.createElement('p',null,'Custom editor')}))
    fireEvent.click(screen.getByRole('button',{name:'视觉模型'}))
    const choices=[...document.querySelectorAll('.model-provider-rail > button')]
    assert.deepEqual(choices.slice(0,2).map(button=>button.getAttribute('aria-label')),['无','通用 API'])
    assert.equal(choices[0].getAttribute('aria-pressed'),'true')
    assert.equal(screen.queryByText('Custom editor'),null)
    act(()=>resize({matches:false}))
    assert.ok(screen.getByRole('region',{name:'视觉模型未启用'}))
    assert.equal(screen.queryByText('Custom editor'),null)
  } finally {cleanup();window.matchMedia=previous}
})
test('failed job preserves partial result and error without a normal final-revision warning', () => {
  render(React.createElement(JobStatus,{apiBase:'https://example.com',job:{id:'partial',status:'failed',output_format:'svg',num_candidates:2,result_images:[{filename:'first.png',url:'https://example.com/first.png',mime_type:'image/png',candidate_id:0,review:{limit:5,roundsUsed:5,mode:'visual',status:'modified_unreviewed'}}],candidateProgress:[{candidateId:0,status:'succeeded'},{candidateId:1,status:'failed',error:{message:'provider unavailable'}}]}}))
  assert.ok(screen.getByText(/已完成的候选图仍可查看/))
  assert.ok(screen.getByText('候选图 1 · PNG'))
  assert.equal(screen.queryByText(/已修改，尚未复审/),null)
  assert.ok(screen.getByText(/provider unavailable/))
  assert.ok(screen.getByRole('button',{name:'下载候选图 1'}))
})

test('last-round revisions remain downloadable without a warning or an invented review pass', () => {
  for(const rounds of [1,5])for(const format of ['png','svg']){
    const review={limit:rounds,roundsUsed:rounds,status:'modified_unreviewed',mode:format==='svg'?'visual_code':'visual',reviewedVersion:rounds,deliveredVersion:rounds+1,note:'最后一轮生成的新版尚未复审。'};
    const original=structuredClone(review);
    const view=render(React.createElement(ResultFigure,{apiBase:'https://fixture.test',image:{url:'https://fixture.test/result.'+format,mime_type:'image/'+(format==='svg'?'svg+xml':format),candidate_id:0,review}}));
    assert.equal(screen.queryByRole('status'),null);
    assert.equal(screen.queryByText(/已修改，尚未复审|已通过评审|最后一轮生成的新版/),null);
    assert.ok(screen.getByRole('button',{name:'下载候选图 1'}));assert.ok(screen.getByAltText('候选图 1'));
    assert.deepEqual(review,original,'hiding a normal completion warning must not rewrite stored review evidence');
    view.unmount();
  }
})

test('interrupted revisions, failed reviews and actual review passes retain their status', () => {
  for(const [status,expected] of [['modified_unreviewed','已修改，尚未复审'],['review_failed','评审失败'],['issues_found','已检查，仍有问题'],['passed','已通过评审']]){
    const view=render(React.createElement(ResultFigure,{apiBase:'https://fixture.test',image:{url:'https://fixture.test/result.png',mime_type:'image/png',review:{limit:5,roundsUsed:1,status,mode:'visual',note:'Fixture review evidence'}}}));
    assert.ok(screen.getByRole('status').textContent.includes(expected));assert.ok(screen.getByRole('status').textContent.includes('Fixture review evidence'));
    view.unmount();
  }
})

test('failed job marks unstarted or interrupted candidates stopped instead of waiting', () => {
  render(React.createElement(JobStatus,{apiBase:'https://example.com',job:{id:'stopped',status:'failed',num_candidates:3,result_images:[],candidateProgress:[{candidateId:0,status:'failed',error:'Submission status unknown'},{candidateId:1,status:'queued'},{candidateId:2,status:'running'}]}}))
  assert.ok(screen.getByText('候选图 2 · 已停止'))
  assert.ok(screen.getByText('候选图 3 · 已停止'))
  assert.equal(screen.queryByText(/候选图.*等待中|候选图.*生成中/),null)
})
