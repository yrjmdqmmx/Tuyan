import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSvg,changeSvg} from '../src/lib/svgDocument.js';
import {ICON_ATTR,SCIENTIFIC_ICONS,SCIENTIFIC_ICON_CATEGORIES,searchScientificIcons,scientificIconMarkup,insertScientificIcon} from '../src/lib/scientificIcons.js';

test('the library has at least 120 icons across six searchable categories',()=>{
  assert.ok(SCIENTIFIC_ICONS.length>=120,`only ${SCIENTIFIC_ICONS.length} icons`);
  assert.deepEqual(SCIENTIFIC_ICON_CATEGORIES.map(c=>c.id),['life','chemistry','ai','data','flow','academic']);
  for(const category of SCIENTIFIC_ICON_CATEGORIES)assert.ok(SCIENTIFIC_ICONS.filter(i=>i.category===category.id).length>=8,category.id);
  assert.equal(new Set(SCIENTIFIC_ICONS.map(i=>i.id)).size,SCIENTIFIC_ICONS.length,'ids are unique');
  assert.ok(SCIENTIFIC_ICONS.every(i=>i.name&&i.keywords&&SCIENTIFIC_ICON_CATEGORIES.some(c=>c.id===i.category)));
});

test('every icon passes the canvas safety parser and paints only with currentColor',()=>{
  for(const item of SCIENTIFIC_ICONS){
    const markup=scientificIconMarkup(item);
    const {root}=parseSvg(markup);
    assert.ok(root.querySelector('g [data-tuyan-id]'),`${item.id} has drawable parts`);
    for(const node of root.querySelectorAll('g *')){
      for(const name of ['fill','stroke']){const value=node.getAttribute(name);if(value)assert.ok(['none','currentColor'].includes(value),`${item.id} ${name}=${value}`);}
    }
    assert.ok(!/url\(|href=|<image|<script/i.test(item.body),item.id);
  }
});

test('search matches Chinese names, English keywords and categories',()=>{
  assert.ok(searchScientificIcons('细胞').some(i=>i.category==='life'));
  assert.ok(searchScientificIcons('neural').some(i=>i.category==='ai'));
  assert.ok(searchScientificIcons('','chemistry').every(i=>i.category==='chemistry'));
  assert.equal(searchScientificIcons('没有这个素材zzz').length,0);
  assert.equal(searchScientificIcons().length,SCIENTIFIC_ICONS.length);
});

test('icons insert as one editable, recolourable group',()=>{
  const blank=parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300"/>').svg;
  const item=SCIENTIFIC_ICONS[0];
  const svg=changeSvg(blank,root=>insertScientificIcon(root,item,{size:48,color:'#aa3344'}));
  const group=parseSvg(svg).root.querySelector(`[${ICON_ATTR}]`);
  assert.equal(group.getAttribute(ICON_ATTR),item.id);
  assert.equal(group.getAttribute('color'),'#aa3344');
  assert.match(group.getAttribute('transform'),/translate\(176 126\) scale\(2\)/);
  assert.ok(group.getAttribute('data-tuyan-id'));
  assert.throws(()=>changeSvg(blank,root=>insertScientificIcon(root,null)),/未找到/);
});
