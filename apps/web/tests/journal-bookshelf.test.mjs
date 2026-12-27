import { changeControl } from './menu-helpers.mjs';
import test,{afterEach} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import React,{createRef} from 'react';
import {act,cleanup,render,screen,fireEvent,within,waitFor} from '@testing-library/react';
import JournalBookshelf,{filterJournalBooks,JournalCover,JOURNAL_CATEGORIES} from '../src/components/JournalBookshelf.jsx';
import JournalRulePicker from '../src/components/JournalRulePicker.jsx';
import books from '../src/data/journal-books.json';
import {JOURNALS,defaultJournalSelection} from '../../../packages/api/src/journal-rules.js';
import {journalStageLabels,journalSelectionSummary} from '../../../packages/api/src/journal-constants.js';

const originalAnimate=window.Element.prototype.animate,originalMatchMedia=window.matchMedia,originalRect=window.Element.prototype.getBoundingClientRect;
afterEach(()=>{cleanup();window.Element.prototype.animate=originalAnimate;window.matchMedia=originalMatchMedia;window.Element.prototype.getBoundingClientRect=originalRect;});

test('all connected journals have distinct book metadata; official assets are local, versioned and traceable',async()=>{
 assert.deepEqual(Object.keys(books).sort(),JOURNALS.map(j=>j.id).sort());
 assert.equal(filterJournalBooks().length,new Set(filterJournalBooks().map(j=>j.id)).size);
 const files=readdirSync(new URL('../public/journal-covers/',import.meta.url)).filter(name=>name.endsWith('.webp'));
 assert.deepEqual(files.sort(),Object.values(books).flatMap(({cover})=>cover.src?[cover.src.split('/').pop()]:[]).sort());
 for(const [id,b] of Object.entries(books)){
  assert.ok(JOURNAL_CATEGORIES.includes(b.category),id);assert.ok(b.tags.length&&b.aliases.length);
  assert.match(b.descriptionSource,/^https?:\/\//);
  if(b.cover.kind==='placeholder'){
   assert.ok(b.cover.gap && b.coverTitle && b.imprint);
   assert.deepEqual(Object.keys(b.cover).sort(),['gap','kind']);
   assert.equal(b.checkedOn,'2026-12-14');
   assert.match(b.homepageUrl,/^https?:\/\//);assert.match(b.submissionUrl,/^https?:\/\//);
   continue;
  }
  if(b.cover.kind==='user-provided'){assert.ok(b.cover.providedFile);assert.equal(b.cover.sourceUrl,null);}
  else{
   assert.match(b.cover.sourceUrl,/^https?:\/\//);
   assert.match(b.cover.assetUrl,/^https?:\/\//);
   assert.equal(b.cover.src,`/journal-covers/${id}.${b.cover.sha256.slice(0,10)}.webp`);
  }
  assert.match(b.cover.originalSha256,/^[a-f0-9]{64}$/);
  assert.match(b.cover.acquiredOn,/^\d{4}-\d{2}-\d{2}$/);assert.ok(Number.isFinite(Date.parse(b.cover.acquiredOn)));assert.ok(b.cover.usageNote);
  if(b.cover.src){
   assert.match(b.cover.src,/^\/journal-covers\/[^/]+\.[a-f0-9]{10}\.webp$/);
   const bytes=readFileSync(new URL(`../public${b.cover.src}`,import.meta.url));
   assert.equal(createHash('sha256').update(bytes).digest('hex'),b.cover.sha256);
   const {format,width,height}=await sharp(bytes).metadata();
   assert.deepEqual([format,width,height],['webp',b.cover.width,b.cover.height],id);
   assert.ok(b.cover.width>0&&b.cover.height>0);assert.ok(['issue','official-display','official-identity','user-provided'].includes(b.cover.kind));
  }else{assert.equal(b.cover.kind,'placeholder');assert.ok(b.cover.gap);}
 }
});

test('search supports aliases, publishers and multiple tags without duplicating books',()=>{
 assert.deepEqual(filterJournalBooks('HSSC').map(j=>j.id),['hssc']);
 assert.ok(filterJournalBooks('SAGE').some(j=>j.id==='sage-open'));
 assert.ok(filterJournalBooks('心理').some(j=>j.id==='acta-psychologica-sinica'));
 assert.ok(filterJournalBooks('','经济与管理','金融').some(j=>j.name==='财经论丛'));
 assert.equal(filterJournalBooks('','生命科学','金融').length,0);
});

test('generic book stays first with empty filters and clears directly without a detail page',()=>{
 let cleared=0;render(React.createElement(JournalBookshelf,{onBrowse:()=>{},onNone:()=>cleared++}));
 changeControl(screen.getByRole('searchbox'),{target:{value:'no-such-journal'}});
 const nav=within(screen.getByRole('navigation'));
 assert.match(nav.getAllByRole('button')[0].textContent,/不指定期刊/);
 assert.ok(screen.getByRole('status').textContent.includes('没有符合'));
 fireEvent.click(nav.getByRole('button',{name:/不指定期刊/}));assert.equal(cleared,1);
 assert.ok(screen.queryByRole('region')===null,'Expected no matching DOM element');
 fireEvent.click(screen.getByRole('button',{name:'重置搜索与筛选'}));
 assert.equal(nav.getAllByRole('button').length,JOURNALS.length+1);
});

test('v13 readers separate binding constraints from working guidance and retain unavailable sources as text',()=>{
 for (const {id,kind} of JOURNALS) {
   assert.equal(journalStageLabels(id).label,kind==='template'?'制作阶段':'投稿阶段');
   assert.equal(journalSelectionSummary({...defaultJournalSelection(id),stage:'production'}).split(' · ')[1],
     kind==='template'?'终稿':'录用后制作');
 }
 window.matchMedia=()=>({matches:true});
 const read=id=>render(React.createElement(JournalRulePicker,{value:{...defaultJournalSelection(id),stage:'production'},
   initialJournalId:id,onClose(){},onChange(){assert.fail('browsing must not save')}}));
 read('jacs');
 const rows=()=>Object.fromEntries([...document.querySelectorAll('.journal-spec-row')].map(row=>
   [row.querySelector('b').textContent,row.querySelector('dl').textContent]));
 assert.match(rows()['当前要求'],/300 dpi/);
 assert.doesNotMatch(rows()['当前要求'],/4.5 pt/);
 assert.match(rows()['排版参考'],/4.5 pt/);
 cleanup();
 read('nsfc-proposal');
 assert.ok(screen.getByLabelText('制作阶段'));
 assert.equal(screen.queryByLabelText('投稿阶段'),null);
 assert.ok(rows()['排版参考']);
 assert.ok(!rows()['当前要求']);
 cleanup();
 read('management-world');
 assert.match(rows()['当前要求'],/600 dpi/);
 assert.ok(screen.getByText(/证书与域名不匹配/));
 assert.ok(document.querySelector('a[href="http://www.mwm.net.cn/Web/Format"]'));
 assert.ok(!document.querySelector('a[href^="https://www.mwm.net.cn/"]'));
});

test('v13 type filter keeps secondary categories in sync, reveals provenance and wraps at both ends',()=>{
 window.matchMedia=()=>({matches:true});
 render(React.createElement(JournalRulePicker,{value:null,onClose(){},onChange(){assert.fail('browsing must not save')}}));
 const selector=screen.getByRole('combobox',{name:'类型筛选'});
 const booksOnShelf=()=>[...document.querySelectorAll('nav [data-journal]')];
 assert.equal(booksOnShelf().length,60);
 for(const button of booksOnShelf()){
   const id=button.dataset.journal,{cover}=books[id];
   assert.equal(!!button.querySelector('.journal-type-cover'),cover.kind==='placeholder',id);
   assert.equal(button.querySelector('.journal-book-cover img')?.getAttribute('src'),cover.src,id);
 }
 const turn=name=>fireEvent.click(screen.getByRole('button',{name}));
 fireEvent.click(booksOnShelf()[0]);
 assert.ok(screen.getByText('1 / 60'));
 turn('上一本');assert.ok(screen.getByText('60 / 60'));
 turn('下一本');assert.ok(screen.getByText('1 / 60'));
 turn('返回书架');
 for(const [kind,count,label] of [['journal',40,'学术期刊'],['conference',7,'国际学术会议'],
   ['publisher-baseline',9,'出版集团通用基线'],['template',4,'科研场景参考模板']]){
   changeControl(selector,{target:{value:kind}});
   const list=booksOnShelf();
   assert.equal(list.length,count,kind);
   assert.ok(list.every(button=>JOURNALS.find(j=>j.id===button.dataset.journal).kind===kind));
   assert.ok(selector.textContent.endsWith(' '+count));
   const categories=new Set(list.map(b=>books[b.dataset.journal].category));
   if(categories.size>1){
     const filters=within(screen.getByRole('group',{name:'学科筛选'})).getAllByRole('button');
     assert.equal(filters.length,1+categories.size);
     fireEvent.click(filters[1]);
   } else assert.equal(screen.queryByRole('group',{name:'学科筛选'}),null);
   fireEvent.click(booksOnShelf()[0]);
   assert.ok(screen.getByText(label));
   if(kind==='template') assert.ok(screen.getByText(/通用参考模板，非单一出版社强制规定/));
   turn('返回书架');
 }
 changeControl(selector,{target:{value:''}});
 assert.equal(booksOnShelf().length,60);
});

test('failed official cover retains accessible title and an honest fallback',()=>{
 render(React.createElement(JournalCover,{id:'cell-reports',name:'Cell Reports'}));
 const img=screen.getByRole('img');assert.match(img.getAttribute('src'),/^\/journal-covers\//);
 fireEvent.error(img);assert.ok(screen.queryByRole('img')===null,'Expected no matching DOM element');
 assert.ok(screen.getByText('Cell Reports'));assert.ok(screen.getByText('封面暂未载入'));
});

test('new official images fall back to the original typeset covers and retain author guides',()=>{
 window.matchMedia=()=>({matches:true});
 render(React.createElement(JournalRulePicker,{value:null,initialJournalId:'nature-medicine',onClose(){},onChange(){}}));
 const reader=document.querySelector('.journal-reader-cover');
 fireEvent.error(within(reader).getByRole('img'));
 const fallback=reader.querySelector('.journal-type-cover');
 assert.equal(fallback.querySelector('strong').textContent,books['nature-medicine'].coverTitle);
 assert.equal(fallback.querySelector('small').textContent,books['nature-medicine'].imprint);
 assert.equal(screen.getByRole('link',{name:'作者指南 ↗'}).getAttribute('href'),books['nature-medicine'].submissionUrl);
});

test('custom image has a neutral accessible label and retains source metadata only in data',()=>{
 render(React.createElement(JournalCover,{id:'plos-one',name:'PLOS ONE'}));
 assert.equal(screen.getByRole('img').getAttribute('alt'),'PLOS ONE 展示图');
 assert.equal(books['plos-one'].cover.issue,null);
 assert.equal(books['plos-one'].cover.kind,'user-provided');
 assert.equal(books['plos-one'].cover.providedFile,'PLOS_Medicine_Postcard.jpeg');
 assert.equal(books['plos-one'].cover.sourceUrl,null);
 cleanup();
 render(React.createElement(JournalBookshelf,{onBrowse:()=>{},onNone:()=>{}}));
 fireEvent.click(screen.getByRole('button',{name:/PLOS ONE/}));
 assert.ok(document.querySelector('.journal-cover-provenance')===null,'No cover provenance panel');
 assert.ok(screen.queryByText('用户指定展示图')===null,'No source label in the UI');
});

test('reduced motion preserves filters and returns focus to the originating book',async()=>{
 window.matchMedia=()=>({matches:true});window.Element.prototype.animate=()=>{throw Error('Animation should be skipped');};
 render(React.createElement(JournalBookshelf,{onBrowse:()=>{},onNone:()=>{}}));
 changeControl(screen.getByRole('searchbox'),{target:{value:'Cell'}});
 const book=screen.getByRole('button',{name:/Cell Reports/});fireEvent.click(book);
 assert.ok(document.activeElement===screen.getByRole('heading',{name:'Cell Reports'}),'Details receive focus');
 fireEvent.click(screen.getByRole('button',{name:'返回书架'}));
 assert.equal(screen.getByRole('searchbox').value,'Cell');
 await waitFor(()=>assert.ok(document.activeElement===book,'Focus returns to the original book'));
 assert.ok(document.querySelector('.journal-book-flight')===null,'Expected no matching DOM element');
});

test('browsing and reconfirming the selected historical journal never upgrades its version',()=>{
 const value={...defaultJournalSelection('plos-one'),version:'2026-10-13.v1',stage:'production',widthMm:92};
 let saved;render(React.createElement(JournalRulePicker,{value,onChange:v=>{saved=v},figureTypeId:'workflow'}));
 fireEvent.click(document.querySelector('.journal-entry'));
 fireEvent.click(screen.getByRole('button',{name:/PLOS ONE.*已选择/}));
 assert.equal(saved,undefined);assert.ok(screen.getByText(/当前沿用 2026-10-13.v1/));
 fireEvent.click(screen.getByRole('button',{name:'选择此期刊'}));
 assert.equal(saved.version,value.version);assert.equal(saved.stage,value.stage);assert.equal(saved.widthMm,92);
});

test('interrupted opening has one reverse animation, ignores stale completion and restores focus',async()=>{
 const transitions=[];
 // jsdom has no layout; provide nonzero book/body geometry for the animation lifecycle.
 window.Element.prototype.getBoundingClientRect=function(){return new window.DOMRect(40,100,this.classList.contains('journal-library')?900:120,this.classList.contains('journal-library')?600:160);};
 window.Element.prototype.animate=function(frames,options){const a={target:this,frames,options,cancelled:false,cancel(){this.cancelled=true;},onfinish:null};transitions.push(a);return a;};
 const motions=()=>transitions.filter(a=>a.target.classList.contains('journal-reader'));
 const ref=createRef();render(React.createElement(JournalBookshelf,{ref,onBrowse:()=>{},onNone:()=>{}}));
 const book=screen.getByRole('button',{name:/Cell Reports/});fireEvent.click(book);
 assert.equal(document.querySelectorAll('.journal-book-flight').length,1);
 assert.equal(book.getAttribute('data-reading'),'true','The source book retains its shelf slot during flight');
 const opening=motions()[0].options.duration;
 assert.ok(opening>=460&&opening<=520,`opening lasts ${opening}ms`);
 assert.equal(motions()[0].options.easing,'linear');
 const leaf=transitions.find(a=>a.target.classList.contains('journal-flight-leaf'));
 assert.equal(leaf.frames[0].transform,'rotateY(0deg)');
 assert.equal(leaf.frames.at(-1).transform,'rotateY(-180deg)');
 const type=transitions.find(a=>a.target.classList.contains('journal-reading-pages'));
 assert.ok(type.options.delay>=leaf.options.delay+leaf.options.duration,'body copy appears only after the turn');
 for(const motion of [motions()[0],type])assert.ok(motion.frames.every(f=>!f.transform),'never scale the reader or the text');
 for(const anim of transitions){
  for(const frame of anim.frames){
   const animatedProps=Object.keys(frame).filter(k=>!['offset','easing','composite'].includes(k));
   assert.ok(animatedProps.every(p=>p==='transform'||p==='opacity'),`animation on ${anim.target.className} must stay compositor-only, found ${animatedProps.join(',')}`);
  }
 }
 const stale=motions()[0].onfinish,started=transitions.length;
 motions()[0].currentTime=180;
 act(()=>ref.current.dismiss());
 assert.equal(motions()[0].cancelled,true);assert.equal(document.querySelectorAll('.journal-book-flight').length,1);
 // The same choreography runs backwards from the interrupted moment, every
 // layer at one rate, so nothing jumps and the cover closes before the book flies home.
 const reverse=transitions.slice(started);
 assert.ok(transitions.slice(0,started).every(a=>a.cancelled||a.target.classList.contains('journal-shelf-view')));
 assert.equal(reverse.length,started);
 assert.ok(reverse.every(a=>a.currentTime===180&&a.playbackRate===motions()[1].playbackRate&&a.playbackRate<0));
 act(()=>stale());assert.ok(document.querySelector('.phase-closing'));
 act(()=>motions()[1].onfinish());
 assert.ok(document.querySelector('.journal-book-flight')===null,'Expected no matching DOM element');
 assert.equal(book.getAttribute('data-reading'),null,'The cover returns to its original slot');
 await waitFor(()=>assert.ok(document.activeElement===book,'Focus returns after interrupted opening'));
 fireEvent.click(screen.getByRole('button',{name:/ACS Omega/}));
 act(()=>motions()[2].onfinish());assert.ok(screen.getByRole('heading',{name:'ACS Omega'}));
 assert.equal(document.querySelectorAll('.journal-reader').length,1);
 let closed=0;act(()=>{ref.current.dismiss(()=>closed++);ref.current.dismiss(()=>closed++);});
 const closing=motions()[3].currentTime/-motions()[3].playbackRate;
 assert.equal(motions()[3].currentTime,opening,'a full close starts from the open spread');
 assert.ok(closing>=340&&closing<=380,`closing lasts ${closing}ms`);
 act(()=>motions()[3].onfinish());assert.equal(closed,1);
});

test('the cover turns on a fixed spine and the reader pages take over at the landed size',()=>{
 const transitions=[];
 const boxes={'journal-library':[0,0,1000,700],'journal-shelf-view':[0,0,1000,700],'journal-introduction':[0,0,300,700],
   'journal-cover-space':[400,200,150,160],'journal-book-cover':[425,220,100,140]};
 window.Element.prototype.getBoundingClientRect=function(){const hit=Object.keys(boxes).find(c=>this.classList.contains(c));
   return new window.DOMRect(...(boxes[hit]||[0,0,10,10]));};
 window.Element.prototype.animate=function(frames,options){const a={target:this,frames,options,cancel(){},onfinish:null};transitions.push(a);return a;};
 render(React.createElement(JournalBookshelf,{onBrowse:()=>{},onNone:()=>{}}));
 fireEvent.click(screen.getByRole('button',{name:/Cell Reports/}));
 const on=c=>transitions.filter(a=>a.target.classList.contains(c));
 const total=on('journal-reader')[0].options.duration,[leaf]=on('journal-flight-leaf');
 const landed=(leaf.options.delay+leaf.options.duration)/total;
 const flight=document.querySelector('.journal-book-flight'),leafWidth=parseFloat(flight.style.width);
 assert.equal(parseFloat(flight.style.left),300,'the closed book is hinged on the reader spine');
 assert.equal(leafWidth,300);
 const [left]=on('is-left'),[right]=on('is-right'),[spine]=on('journal-spine');
 const scale=a=>a.frames[0].transform.match(/^scale\(([^,]+),([^)]+)\)$/).slice(1).map(Number);
 // Nothing exists left of the spine until the cover has landed; at that very
 // offset the moving book disappears and the pages appear at its exact size.
 for(const page of [left,right,spine])assert.equal(page.frames.find(f=>f.opacity===1).offset,landed);
 const hide=on('journal-book-flight').find(a=>a.frames.some(f=>f.opacity===0));
 assert.equal(hide.frames.find(f=>f.opacity===0).offset,landed);
 assert.equal(scale(left)[0],leafWidth/300);assert.equal(scale(right)[0],leafWidth/700);
 // Both pages and the spine share one vertical scale and easing, so their
 // edges stay level; the spine never scales sideways, so its line never drifts.
 assert.equal(scale(spine)[0],1);
 assert.equal(new Set([left,right,spine].map(a=>scale(a)[1])).size,1);
 assert.equal(new Set([left,right,spine].map(a=>JSON.stringify(a.frames.map(f=>[f.offset,f.easing])))).size,1);
 assert.ok([left,right,spine].every(a=>a.frames.at(-1).transform==='scale(1,1)'));
});

test('shelf search and filter controls stay locked during opening so the active reader cannot unmount mid-flight',()=>{
 const transitions=[];
 window.Element.prototype.getBoundingClientRect=function(){return new window.DOMRect(40,100,this.classList.contains('journal-library')?900:120,this.classList.contains('journal-library')?600:160);};
 window.Element.prototype.animate=function(frames,options){const a={target:this,frames,options,cancel(){},onfinish:null};transitions.push(a);return a;};
 render(React.createElement(JournalBookshelf,{onBrowse:()=>{},onNone:()=>{assert.fail('must not clear during opening');}}));
 fireEvent.click(screen.getByRole('button',{name:/Cell Reports/}));
 assert.ok(document.querySelector('.journal-shelf-tools').hasAttribute('inert'));
 assert.ok(document.querySelector('.journal-tag-filters').hasAttribute('inert'));
 const search=document.querySelector('.journal-search input');
 fireEvent.change(search,{target:{value:'no-such-journal'}});
 assert.equal(search.value,'');
 const motion=transitions.find(a=>a.target.classList.contains('journal-reader'));
 act(()=>motion.onfinish());
 assert.ok(document.querySelector('.phase-open'));
 assert.ok(screen.getByRole('heading',{name:'Cell Reports'}));
});

 test('reader has one back action, keeps confirmation inside the book, and closes only explicitly',async()=>{
 let saved=null;render(React.createElement(JournalRulePicker,{tier:'pro',value:null,onChange:v=>{saved=v;},figureTypeId:'workflow'}));
 fireEvent.click(document.querySelector('.journal-entry'));
 fireEvent.change(screen.getByRole('searchbox'),{target:{value:'Nature'}});
 const book=screen.getByRole('button',{name:'Nature'});fireEvent.click(book);
 assert.equal(screen.getAllByRole('button',{name:'返回书架'}).length,1);
 assert.ok(screen.queryByRole('button',{name:'取消'})===null,'Reading has no ambiguous cancel action');
 assert.ok(Boolean(screen.getByRole('button',{name:'选择此期刊'}).closest('.journal-reading-pages')));
 fireEvent.click(screen.getByRole('button',{name:'返回书架'}));
 assert.ok(screen.getByRole('dialog'));assert.equal(screen.getByRole('searchbox').value,'Nature');assert.equal(saved,null);
 await waitFor(()=>assert.ok(document.activeElement===book,'Focus returns to the filtered source book'));
 fireEvent.click(book);
 assert.ok(screen.queryByRole('button',{name:'关闭期刊规则'})===null,'Reader omits top-right close button');
 fireEvent.keyDown(document,{key:'Escape'});
 assert.ok(screen.getByRole('navigation'));assert.equal(saved,null);
 fireEvent.click(screen.getByRole('button',{name:'关闭期刊规则'}));
 assert.ok(screen.queryByRole('dialog')===null,'Explicit close on shelf exits the library');assert.equal(saved,null);
 });

test('the selected book comes first, partial support stays off covers and clearing a configuration is deliberate', () => {
  let cleared = 0;
  const value = defaultJournalSelection('plos-one');
  render(React.createElement(JournalBookshelf, { value, onNone: () => cleared++, onBrowse() {} }));
  const nav = within(screen.getByRole('navigation'));
  const first = nav.getAllByRole('button')[0];
  assert.ok(first.textContent.includes('PLOS ONE'));
  assert.equal(first.getAttribute('aria-current'), 'true');
  assert.equal(first.hasAttribute('aria-pressed'), false);
  assert.equal(nav.queryByText('部分支持'), null);
  assert.equal(nav.getAllByText('待核实').length, JOURNALS.filter(j => j.status === 'pending').length);
  assert.equal(within(screen.getByRole('group', { name: '学科筛选' })).getAllByRole('button').length, JOURNAL_CATEGORIES.length + 1);
  fireEvent.click(nav.getByRole('button', { name: /不指定期刊/ }));
  assert.equal(cleared, 0);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  assert.equal(cleared, 0);
  fireEvent.click(nav.getByRole('button', { name: /不指定期刊/ }));
  fireEvent.click(screen.getByRole('button', { name: '确认清除' }));
  assert.equal(cleared, 1);
});

test('the browser catalogue contains display fields only and the global search chunk receives aliases only', async () => {
  const { default: config } = await import('../vite.config.js');
  const plugin = config.plugins.flat().find(p => p.name === 'journal-display-fields');
  const projected = suffix => JSON.parse(plugin.transform(JSON.stringify(books), '/src/data/journal-books.json' + suffix).code);
  const display = projected(''), aliases = projected('?aliases');
  assert.deepEqual(Object.keys(display), Object.keys(books));
  for (const [id, book] of Object.entries(books)) {
    assert.deepEqual(aliases[id], { aliases: book.aliases });
    assert.equal(display[id].cover?.src, book.cover.src || undefined);
    assert.equal(display[id].coverTitle, book.coverTitle);
    assert.equal(display[id].imprint, book.imprint);
    assert.equal(display[id].description, book.description);
    if (display[id].cover) assert.ok(Object.keys(display[id].cover).every(k => ['src','width','height'].includes(k)));
  }
  assert.doesNotMatch(JSON.stringify(display), /PLOS_Medicine_Postcard|originalSha256|reviewNotes/);
});
