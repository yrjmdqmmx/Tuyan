import test, {afterEach} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {extractEvidenceFromSvg} from '../src/lib/captionExtract.js';
import {renderInfographic} from '../src/infographic/render.js';
import {templates} from '../src/infographic/templates.js';
import {svgToLayeredDocument} from '../src/lib/layeredDocument.js';
import InfographicStudio from '../src/infographic/InfographicStudio.jsx';
import WorkspaceFigureTool from '../src/workspace/WorkspaceFigureTool.jsx';
import PublicationExportDialog from '../src/components/PublicationExportDialog.jsx';

window.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
afterEach(cleanup);
const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="80" height="40"/><text x="8" y="20">(A)</text><text data-tuyan-node="t1" y="80">Control</text><text y="95">300 K</text></svg>';
const click=name=>fireEvent.click(screen.getByRole('button',{name}));
const change=(name,value)=>fireEvent.change(screen.getByRole('textbox',{name}),{target:{value}});
const version={id:'test',format:'svg',number:1,candidateLabel:'A',url:'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)};
const denyNetwork=t=>t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected network request');});

test('extracts current SVG text, ignores definitions and retired template values',()=>{
  const spec={...templates[0].spec,subtitle:'5 μm'};
  const rendered=renderInfographic(spec);
  const evidence=extractEvidenceFromSvg(rendered);
  assert.equal(evidence.title,spec.title);
  assert.deepEqual(evidence.entityLabels,spec.items.map(i=>i.label));
  const edited=extractEvidenceFromSvg(rendered.replace('>5 μm<','>2 nm<'));
  assert.deepEqual(edited.units,['nm']);
  assert.deepEqual(extractEvidenceFromSvg(svg).entityLabels,['Control']);
  assert.deepEqual(extractEvidenceFromSvg(svg.replace('<rect','<defs><text>500 nm</text></defs><rect')).measurements.map(m=>m.raw),['300 K']);
});

test('completed result opens accessible lazy draft, copies edited captions and checks manuscript live, locally', async t=>{
  const network=denyNetwork(t), copies=[];
  const original=Object.getOwnPropertyDescriptor(navigator,'clipboard');
  Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>copies.push(text)}});
  t.after(()=>{if (original) Object.defineProperty(navigator,'clipboard',original);else delete navigator.clipboard;});
  render(React.createElement(WorkspaceFigureTool,{kind:'caption',version,taskTitle:'Sample',defaults:{journalSelection:{journalId:'nature'}},onClose(){}}));
  const dialog=await screen.findByRole('dialog',{name:'图注与核对'},{timeout:8000});
  const zh=await within(dialog).findByRole('textbox',{name:'中文图注'});
  const en=screen.getByRole('textbox',{name:'English Caption'});
  assert.match(zh.value,/^图 1 Sample。.*\(A\).*Control/);
  assert.match(en.value,/^Fig\. 1 \| Sample\./);
  assert.ok(screen.getByRole('button',{name:'图注核对说明'}));
  assert.ok(screen.getByRole('button',{name:'导出含图注 PPTX'}));
  assert.ok(screen.getByRole('list',{name:'核对结果'}));
  change('中文图注','(A) 处理组 300 K');
  change('English Caption','(A) Treatment 300 K');
  assert.ok(screen.getByText('通过'));
  for (const label of ['中文','英文','双语']) {
    click('复制'+label);
    await screen.findByText('已复制'+label);
  }
  assert.deepEqual(copies,[zh.value,en.value,zh.value+'\n\n'+en.value]);
  fireEvent.click(screen.getByText('粘贴正文引用段落（可选）'));
  change('正文引用段落','298 K (A). p < 0.001');
  assert.ok(screen.getByText('存在不一致'));
  assert.ok(screen.getByText(/正文 · 数值与其他来源冲突/));
  assert.ok(screen.getByText(/正文 · 图和方法中未找到该统计值/));
  click('重新生成草稿');
  assert.match(zh.value,/待补充/);
  assert.match(en.value,/TODO/);
  assert.equal(screen.getByRole('textbox',{name:'正文引用段落'}).value,'298 K (A). p < 0.001');
  assert.equal(network.mock.callCount(),0);
});

test('Infographic Studio uses real labels and offers editable download, raster results never claim visual verification',async()=>{
  const template=templates[0];
  const studio=render(React.createElement(InfographicStudio,{tier:'pro',templateId:template.id,drafts:new Map(),onClose(){}}));
  assert.ok(screen.getByRole('button',{name:'导出 PPTX'}));
  click('图注与核对');
  assert.ok((await screen.findByLabelText('中文图注',{},{timeout:8000})).value.includes(template.spec.title));
  studio.unmount();
  render(React.createElement(WorkspaceFigureTool,{kind:'caption',version:{...version,format:'png'},onClose(){}}));
  await screen.findByText(/无可核矢量文字，仅核对图注与正文/);
  assert.equal(screen.queryByRole('button',{name:'导出含图注 PPTX'}),null);
  assert.equal(screen.queryByText('通过'),null);
});

test('default publication path keeps layered and local SVG versions off the server and reports fidelity',async t=>{
  const network=denyNetwork(t), files=[];
  t.mock.method(window.HTMLAnchorElement.prototype,'click',function(){files.push(this.download);});
  for (const target of [{version},{layeredDocument:await svgToLayeredDocument(svg)}]) {
    const view=render(React.createElement(PublicationExportDialog,{tier:'pro',target,initialFormat:'pptx',onClose(){}}));
    click('导出 PPTX');
    // Wait for the real lazy import and ZIP writer even on a busy test shard.
    await waitFor(()=>assert.match(screen.getByRole('status').textContent,/1 个原生形状 · 3 段可编辑文字 · 0 处特效高分回退/),{timeout:8000});
    view.unmount();
  }
  assert.deepEqual(files,['Tuyan-figure.pptx','Tuyan-figure.pptx']);
  assert.equal(network.mock.callCount(),0);
});
