import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSvg,serializeSvg,svgHistory,historyChange,historyStep} from '../src/lib/svgDocument.js';
import {inlineOwner,inlineTextValue,writeInlineText,insertScript} from '../src/lib/svgInlineText.js';
import {setTextSizes} from '../src/lib/svgTypography.js';
import {printScale,printMeasurement} from '../src/lib/svgPrint.js';

const svg=body=>parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 360">'+body+'</svg>').root;
test('chemical scripts, repeated digits, escaped XML and blank lines round-trip as native typographic runs',()=>{
  const root=svg('<text x="37" y="10" font-size="12" data-tuyan-node="A">original</text>');
  const text=root.querySelector('text');
  const input='H_2O + O_2 &amp; <Cu>\r\n\r\nCa^{2+} + x_{i+1}\n';
  writeInlineText(text,input);
  assert.equal(text.children.length,4);
  assert.deepEqual([...text.children].map(n=>n.getAttribute('x')),Array(4).fill('37'));
  assert.deepEqual([...text.children].map(n=>n.getAttribute('dy')),['0','1.25em','1.25em','1.25em']);
  assert.deepEqual([...text.querySelectorAll('[baseline-shift]')].map(n=>[n.getAttribute('baseline-shift'),n.textContent]),
    [['sub','2'],['sub','2'],['super','2+'],['sub','i+1']]);
  const saved=parseSvg(serializeSvg(root)).root;
  assert.equal(saved.querySelectorAll('Cu').length,0);
  const owner=saved.querySelector('text');
  assert.equal(inlineOwner(saved.querySelector('[baseline-shift]')),owner);
  assert.equal(inlineTextValue(owner),input.replaceAll('\r',''));
  assert.equal(owner.getAttribute('data-tuyan-node'),'A');
  setTextSizes([...saved.querySelectorAll('text,tspan')],18);
  assert.equal(owner.getAttribute('font-size'),'18');
  assert.ok([...owner.querySelectorAll('[baseline-shift]')].every(n=>n.getAttribute('font-size')==='70%'));
  writeInlineText(owner,'plain_text with ^ sign');
  assert.equal(owner.children.length,0);
  assert.equal(inlineTextValue(owner),'plain_text with ^ sign');
  assert.equal(owner.hasAttribute('data-tuyan-inline'),false);
});

test('mixed and curved text are never flattened, while an independent leaf keeps the sibling styles and parent x',()=>{
  const root=svg('<defs><path id="arc" d="M20 20 L50 50"/></defs><text x="6">Prefix <tspan fill="red">red</tspan><tspan font-weight="700">bold</tspan></text><text><textPath href="#arc"><tspan>path</tspan></textPath></text>');
  const [mixed,curve]=root.querySelectorAll('text'),before=serializeSvg(root);
  for(const bad of [mixed,curve,curve.firstElementChild,curve.querySelector('tspan')]){
    assert.equal(inlineOwner(bad),null);assert.throws(()=>writeInlineText(bad,'flat'),/路径文字/);
  }
  assert.equal(serializeSvg(root),before);
  const leaf=mixed.firstElementChild;
  writeInlineText(leaf,'H_2\nH_2O');
  assert.equal(leaf.firstElementChild.getAttribute('x'),'6');
  assert.equal(leaf.getAttribute('fill'),'red');
  assert.equal(mixed.firstChild.nodeValue,'Prefix ');
  assert.equal(mixed.lastElementChild.getAttribute('font-weight'),'700');
  assert.equal(mixed.lastElementChild.textContent,'bold');
  assert.equal(serializeSvg(root).includes('href="#arc"'),true);
});

test('script insertion selects only the inner content for further editing',()=>{
  assert.deepEqual(insertScript('Ca2+',2,4,'super'),{value:'Ca^{2+}',start:4,end:6});
  assert.deepEqual(insertScript('HO',1,1,'sub'),{value:'H_{}O',start:3,end:3});
});

test('print scaling follows explicit SVG millimeters or target width and nested transforms without display zoom',()=>{
  const root=svg('<g transform="scale(2)"><text>small</text><line stroke-width=".4"/></g>');
  const text=root.querySelector('text'),line=root.querySelector('line');
  const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`);
  assert.equal(printScale(root,text,undefined),null);
  close(printScale(root,text,127),1);
  close(printScale(root,line,127,'stroke-width'),1);
  root.setAttribute('width','254mm');root.setAttribute('height','127mm');
  close(printScale(root,text,85),2);
  line.setAttribute('vector-effect','non-scaling-stroke');
  close(printScale(root,line,85,'stroke-width'),1);
  assert.equal(printMeasurement('5.99',1,'font-size').low,true);
  assert.equal(printMeasurement('6',1,'font-size').low,false);
  assert.equal(printMeasurement('.249',1,'stroke-width').low,true);
  assert.equal(printMeasurement('.25',1,'stroke-width').low,false);
  for(const value of [null,'','garbage',-1])assert.equal(printMeasurement(value,1,'font-size'),null);
});

test('undo combines only a continuous 500 ms run of the same property on the same selection',()=>{
  const change=(h,svg,mergeKey,now)=>historyChange(h,svg,{mergeKey,now});
  for(const k of ['nudge','fill','stroke','font-size','stroke-width']){
    let h=svgHistory('initial');
    h=change(h,'v1',k+'-a',20);h=change(h,'v2',k+'-a',520);h=change(h,'v3',k+'-a',1000);
    assert.deepEqual(h.past,['initial']);
    h=change(h,'v4',k+'-a',1501);
    h=change(h,'v5',k+'-b',1502);
    h=change(h,'v6','other-b',1503);
    assert.deepEqual(h.past,['initial','v3','v4','v5']);
    h=historyStep(historyStep(h,'undo'),'redo');
    h=change(h,'v7','other-b',1504);
    assert.equal(historyStep(h,'undo').present,'v6');
    const replacement=change(historyStep(h,'undo'),'branch','other-b',1505);
    assert.deepEqual(replacement.future,[]);
    assert.equal(historyStep(replacement,'undo').present,'v6');
  }
});

test('a nudge back to the beginning of a burst creates no empty history step, unrelated edits stay separate',()=>{
  let history=svgHistory('a');
  history=historyChange(history,'b',{mergeKey:'nudge',now:2});
  history=historyChange(history,'a',{mergeKey:'nudge',now:120});
  assert.deepEqual(history,svgHistory('a'));
  history=historyChange(history,'c');history=historyChange(history,'d');
  assert.deepEqual(history.past,['a','c']);
});
