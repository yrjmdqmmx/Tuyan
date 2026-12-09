import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSvg,changeSvg,findSvgNode} from '../src/lib/svgDocument.js';
import {FORMULA_ATTR,FORMULA_SIZE,parseLatex,layoutLatex,latexToSvg,insertFormula,replaceFormula} from '../src/lib/latexToSvg.js';

const blank='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400"/>';
const textOf=svg=>[...parseSvg(svg,{assignIds:false}).root.querySelectorAll('text')].map(n=>n.textContent).join('');

test('common scientific formulas render offline to native SVG text and paths',()=>{
  const cases=['E = mc^{2}','\\frac{\\partial u}{\\partial t} = \\alpha \\nabla^{2} u','\\sum_{i=1}^{n} x_i^2','\\int_{0}^{\\infty} e^{-x}\\,\\mathrm{d}x','\\sqrt[3]{\\frac{a}{b}}','\\hat{\\beta} \\pm 1.96\\,\\mathrm{SE}','\\left( \\frac{1}{2} \\right)','p < 0.05','\\mathbf{X}\\boldsymbol{\\beta} + \\varepsilon','\\Delta G^{\\circ} = -RT\\ln K','\\vec{F} = m\\vec{a}','\\binom{n}{k}','\\text{IC}_{50} = 3.2\\ \\mu\\mathrm{M}','\\mathbb{R}^{n} \\rightarrow \\mathcal{L}'];
  for(const source of cases){
    const svg=latexToSvg(source);
    const {root}=parseSvg(svg);
    assert.ok(root.querySelector('g[data-tuyan-formula]'),source);
    assert.equal(root.querySelector('g').getAttribute(FORMULA_ATTR),source);
    assert.ok(!/<(script|foreignObject|image)/.test(svg),source);
    const layout=layoutLatex(source);
    assert.ok(layout.width>0&&layout.ascent>0&&Number.isFinite(layout.descent),source);
  }
  assert.match(textOf(latexToSvg('\\alpha + \\beta \\leq \\gamma')),/α\+?.*β.*≤.*γ/);
  assert.equal(parseSvg(latexToSvg('\\frac{a}{b}')).root.querySelectorAll('line').length,1,'fraction bar is a line');
  assert.ok(parseSvg(latexToSvg('\\sqrt{x}')).root.querySelector('path'),'radical sign is a path');
});

test('structure is parsed, and invalid input fails with a readable message',()=>{
  const ast=parseLatex('x_{i}^{2}');
  assert.ok(JSON.stringify(ast).includes('"scripts"'));
  for(const [bad,message] of [['\\frac{a}','命令缺少参数'],['{x','花括号未闭合'],['x}','多余的右花括号'],['\\unknowncmd','暂不支持命令'],['x^2^3','上标重复'],['\\left( x','\\\\left 缺少对应'],['','请输入公式'],['x\\','反斜杠结尾'],['a'.repeat(2001),'公式过长']]){
    assert.throws(()=>parseLatex(bad),error=>error.message.includes(message.replace(/\\\\/g,'\\')),bad);
  }
});

test('inserted formulas keep their source for re-editing; replacing keeps id, transform and colour',()=>{
  let id;
  const svg=changeSvg(parseSvg(blank).svg,root=>{const node=insertFormula(root,'a^{2}+b^{2}=c^{2}',{size:30,color:'#335577'});node.setAttribute('data-tuyan-id','formula-1');id='formula-1';});
  const node=findSvgNode(parseSvg(svg).root,id);
  assert.equal(node.getAttribute(FORMULA_ATTR),'a^{2}+b^{2}=c^{2}');
  assert.equal(node.getAttribute(FORMULA_SIZE),'30');
  const transform=node.getAttribute('transform');
  const next=changeSvg(svg,root=>{const n=findSvgNode(root,id);n.setAttribute('data-tuyan-locked','false');replaceFormula(n,'\\frac{a}{b}');});
  const replaced=findSvgNode(parseSvg(next).root,id);
  assert.equal(replaced.getAttribute(FORMULA_ATTR),'\\frac{a}{b}');
  assert.equal(replaced.getAttribute('transform'),transform);
  assert.equal(replaced.getAttribute('fill'),'#335577');
  assert.equal(replaced.querySelector('line').getAttribute('stroke'),'#335577');
  assert.throws(()=>changeSvg(svg,root=>replaceFormula(root.querySelector('svg')||root.firstElementChild.firstElementChild,'x')),/不是公式/);
});
