// Runs in a short-lived child with no business credentials. Inputs are bytes, never user paths/URLs.
import {unzipSync} from 'fflate';
import {SaxesParser} from 'saxes';
import {createHash} from 'node:crypto';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import sharp from 'sharp';
const exec=promisify(execFile),hash=b=>createHash('sha256').update(b).digest('hex');
const MAX_ZIP=40*1024*1024,MAX_TEXT=24000,MAX_PAGES=300;
const fail=s=>{throw Error(s)};
function zip(bytes){let total=0,count=0;return unzipSync(bytes,{filter:f=>{if(++count>4000||(total+=f.originalSize)>MAX_ZIP)fail('解压内容超限（40 MiB / 4000 项）。');if(f.name.includes('..')||f.name.startsWith('/'))fail('不安全的文档路径。');return true;}})}
function xml(bytes){if(!bytes)return null;const s=Buffer.from(bytes).toString('utf8');if(s.length>8e6||/<!DOCTYPE|<!ENTITY/i.test(s))fail('不支持的 XML 声明或 XML 超限。');const root={name:'root',attrs:{},children:[],text:''},stack=[root],p=new SaxesParser({xmlns:false});p.on('opentag',n=>{const v={name:n.name.split(':').pop(),attrs:n.attributes,children:[],text:''};stack.at(-1).children.push(v);stack.push(v)});p.on('text',t=>stack.at(-1).text+=t);p.on('cdata',t=>stack.at(-1).text+=t);p.on('closetag',()=>stack.pop());p.on('error',e=>{throw e});p.write(s).close();return root}
const all=(n,name)=>!n?[]:[...(n.name===name?[n]:[]),...n.children.flatMap(c=>all(c,name))];
const text=n=>n?(n.text+n.children.map(text).join('')):'';
const paragraphs=n=>all(n,'p').map(p=>all(p,'t').map(text).join('')).filter(Boolean);
function relationships(z,part){const p=path.posix;const key=p.join(p.dirname(part),'_rels',p.basename(part)+'.rels');return all(xml(z[key]),'Relationship').map(n=>({id:n.attrs.Id,type:n.attrs.Type,target:n.attrs.Target,external:n.attrs.TargetMode==='External'}));}
function resolvePart(part,target){const p=path.posix;const result=target.startsWith('/')?target.slice(1):p.normalize(p.join(p.dirname(part),target));if(result.startsWith('../')||result.startsWith('/'))fail('文档关系越界。');return result;}
function validateOffice(z,format){if(!z['[Content_Types].xml']||!z[format==='pptx'?'ppt/presentation.xml':format==='xlsx'?'xl/workbook.xml':'word/document.xml'])fail('文件结构与扩展名不符或文件已加密。');for(const [name,bytes] of Object.entries(z)){if(/vbaProject|activeX|EncryptedPackage/i.test(name))fail('不支持含宏或活动二进制内容的文件。');if(name.endsWith('.rels')&&all(xml(bytes),'Relationship').some(r=>r.attrs.TargetMode==='External'))fail('文档含外部链接或外部媒体；为避免越权访问，本版不能读取此文件。');if(name.endsWith('.xml'))xml(bytes);}}
function sheets(z){const book='xl/workbook.xml',rels=relationships(z,book);return all(xml(z[book]),'sheet').map(s=>({name:s.attrs.name,part:resolvePart(book,rels.find(r=>r.id===s.attrs['r:id'])?.target||fail('工作表关系缺失。'))}));}
function sheetRead(z,entry,start=1,end=100,mapped=false){const shared=all(xml(z['xl/sharedStrings.xml']),'si').map(n=>all(n,'t').map(text).join(''));const cells=all(xml(z[entry.part]),'c').filter(c=>{const row=Number(c.attrs.r?.replace(/\D/g,''));return mapped || row>=start&&row<=end}).map(c=>{const raw=text(all(c,'v')[0]),formula=text(all(c,'f')[0]);return {address:c.attrs.r,value:c.attrs.t==='s'?shared[Number(raw)]:c.attrs.t==='inlineStr'?all(c,'t').map(text).join(''):raw,formula:formula||undefined,valueSource:formula?'saved_formula_cache':'original_cell',warning:formula&&!raw?'公式缺缓存，未计算':undefined}});if(mapped&&cells.length>200128)fail('工作表过大。');if(!mapped&&cells.length>3000)fail('读取范围超过 3000 单元格，请缩小行范围。');return cells;}
function slides(z){const part='ppt/presentation.xml',rels=relationships(z,part);return all(xml(z[part]),'sldId').map(s=>resolvePart(part,rels.find(r=>r.id===s.attrs['r:id'])?.target||fail('幻灯片关系缺失。')));}
function slideRead(z,part,page){const n=xml(z[part]),rels=relationships(z,part),warnings=[];const notes=rels.filter(r=>r.type.endsWith('/notesSlide')).flatMap(r=>paragraphs(xml(z[resolvePart(part,r.target)])));const charts=rels.filter(r=>r.type.endsWith('/chart')).map(r=>{const cp=resolvePart(part,r.target),c=xml(z[cp]);const values=all(c,'ser').map(s=>({label:all(s,'tx').map(text).join(''),formulas:all(s,'f').map(text),savedValues:all(s,'numCache').flatMap(a=>all(a,'pt').map(pt=>({index:pt.attrs.idx,value:text(all(pt,'v')[0])}))),categories:all(s,'strCache').flatMap(a=>all(a,'pt').map(pt=>({index:pt.attrs.idx,value:text(all(pt,'v')[0])})))}));const workbooks=relationships(z,cp).filter(r=>r.type.endsWith('/package')).map(r=>{const wp=resolvePart(cp,r.target);if(!wp.endsWith('.xlsx'))return {source:wp,warning:'嵌入对象不是可读取的 XLSX'};const wz=zip(z[wp]);validateOffice(wz,'xlsx');return {source:wp,sheets:sheets(wz).map(s=>({sheet:s.name,rows:'1-100',cells:sheetRead(wz,s),warning:'仅该范围；完整嵌入工作簿未读取'}))}});return {source:cp,valueSource:'original_saved_chart_cache_not_visual_estimate',series:values,embeddedWorkbooks:workbooks}});
 const images=rels.filter(r=>r.type.endsWith('/image')).map(r=>({source:resolvePart(part,r.target),sha256:hash(z[resolvePart(part,r.target)]||[]),reading:'whole-slide render required'}));
 for(const [tag,label] of [['oleObj','嵌入对象内容未读取'],['videoFile','视频未读取'],['audioFile','音频未读取'],['timing','动画仅取静态页'],['oMath','公式对象仅通过页面画面读取']])if(all(n,tag).length)warnings.push(label);
 if(all(n,'oleObj').length)warnings.push('为避免执行嵌入对象，本版不渲染含 OLE 的演示文稿。');
 return {page,source:part,text:paragraphs(n).join('\n'),tables:all(n,'tbl').map(t=>all(t,'tr').map(row=>all(row,'tc').map(cell=>paragraphs(cell).join('\n')))),notes:{visibility:'speaker_notes_not_visible_on_slide',text:notes.join('\n')},images,charts,warnings};}
async function pdfOpen(bytes){const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');const task=getDocument({data:new Uint8Array(bytes),isEvalSupported:false,stopAtErrors:true,useSystemFonts:false,verbosity:0});const doc=await task.promise;if(doc.numPages>MAX_PAGES){await task.destroy();fail('PDF 超过 300 页读取上限。')}return {task,doc};}
async function pageText(doc,n){const page=await doc.getPage(n),content=await page.getTextContent();const items=content.items.filter(i=>'str' in i).map(i=>({text:i.str,x:i.transform[4],y:i.transform[5],width:i.width,height:i.height}));return {page:n,text:content.items.map(i=>'str' in i?i.str+(i.hasEOL?'\n':' '):'').join(''),positionedText:items,warning:items.some(i=>i.text.trim())?'文字顺序和表格结构以整页画面核对；坐标为 PDF 原始坐标。':'无文字层；尚未理解页面，请调用 render 读取扫描画面。'};}
async function renderPdf(bytes,pages){const {PDFiumLibrary}=await import('@hyzyla/pdfium');const lib=await PDFiumLibrary.init();const doc=await lib.loadDocument(new Uint8Array(bytes));try{return await Promise.all(pages.map(async n=>{const p=doc.getPage(n-1),size=p.getOriginalSize(),scale=Math.min(2,1600/Math.max(size.originalWidth,size.originalHeight));const v=await p.render({scale,render:async o=>sharp(o.data,{raw:{width:o.width,height:o.height,channels:4}}).png().toBuffer()});const b=Buffer.from(v.data);return {page:n,mimeType:'image/png',sha256:hash(b),base64:b.toString('base64'),renderer:'PDFium 2.1.13, whole page',width:v.width,height:v.height};}));}finally{doc.destroy();lib.destroy();}}
function pageSelection(op,count,max=3){const pages=op.pages===undefined?[1]:op.pages;if(!Array.isArray(pages)||!pages.length||pages.length>max||new Set(pages).size!==pages.length||pages.some(n=>!Number.isInteger(n)||n<1||n>count))fail(`页码应在 1～${count}，每次最多 ${max} 页。`);return pages;}
async function convert(bytes,format,z){if(format==='pptx'&&slides(z).some(s=>all(xml(z[s]),'oleObj').length))fail('含 OLE 嵌入对象，无法安全整页转换；文字/备注仍可读取。');const dir=await mkdtemp(path.join(tmpdir(),'tuyan-document-'));try{const input=path.join(dir,'source.'+format),profile=path.join(dir,'profile');await writeFile(input,bytes);await import('node:fs/promises').then(m=>m.mkdir(path.join(profile,'user'),{recursive:true}));await writeFile(path.join(profile,'user','registrymodifications.xcu'),'<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>3</value></prop></item><item oor:path="/org.openoffice.Office.Common/Security"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item></oor:items>');await exec(process.env.TUYAN_SOFFICE_PATH||'soffice',['-env:UserInstallation='+pathToFileURL(profile).href,'--headless','--nologo','--nodefault','--nofirststartwizard','--convert-to',format==='pptx'?'pdf:impress_pdf_Export':'pdf:writer_pdf_Export','--outdir',dir,input],{timeout:40000,maxBuffer:256000});const output=await readFile(path.join(dir,'source.pdf'));if(output.length>40*1024*1024)fail('转换输出超过 40 MiB。');return output;}catch(e){fail('Office 整页转换失败：'+(e.code==='ENOENT'?'后端未安装 LibreOffice。':String(e.message).slice(0,250)));}finally{await rm(dir,{recursive:true,force:true});}}
async function fontWarnings(z){const fonts=[...new Set(Object.entries(z).filter(([name])=>/^(ppt\/slides\/|word\/document)/.test(name)).flatMap(([,b])=>[...Buffer.from(b).toString('utf8').matchAll(/typeface="([^"+][^"]*)"/g)].map(m=>m[1])).concat(['Calibri']))].slice(0,40);const checks=[];for(const font of fonts){try{const {stdout}=await exec('fc-match',['-f','%{family}',font],{timeout:2000});if(!stdout.toLowerCase().includes(font.toLowerCase()))checks.push(`字体 ${font} 不匹配可用字体 ${stdout.trim()}，页面可能替换字体。`);}catch{checks.push('字体清单检查不可用；无法确认字体替换。');break;}}return checks;}
async function run({bytes:encoded,format,operation:op={op:'overview'},filename}){const bytes=Buffer.from(encoded,'base64');if(!bytes.length||bytes.length>10_000_000)fail('文件为空或超过 10 MB。');if(!['overview','read','search','render','mapped-table'].includes(op.op))fail('未知读取操作。');const warnings=[],result={filename,format,operation:op,status:'read',warnings,chunks:[],images:[]};let z,pdf;
 if(['png','jpg','jpeg','webp','svg'].includes(format)){
  if(format==='svg'&&(/url\s*\(\s*["']?(?!#)|\son\w+\s*=|<\?xml-stylesheet|data:image\/svg\+xml/i.test(bytes.toString())||/<!DOCTYPE|<!ENTITY|<script|<foreignObject|\b(?:href|src)\s*=\s*["'](?!#|data:image\/)/i.test(bytes.toString())))fail('SVG 含外部引用或活动内容，无法安全读取。');
  const image=sharp(bytes,{limitInputPixels:40_000_000}),meta=await image.metadata();
  if(!meta.width||!meta.height||meta.width*meta.height>40_000_000)fail('图片尺寸超过读取上限。');
  if(format!=='svg'&&meta.format!==({jpg:'jpeg',jpeg:'jpeg',png:'png',webp:'webp'})[format])fail('图片实际格式与扩展名不一致。');
  result.pageCount=1;result.width=meta.width;result.height=meta.height;
  if(op.op==='overview'){result.status='unread';result.warnings.push('图片尚未送入模型理解。');return result;}
  if(op.op!=='render')fail('图片请使用 render 读取完整画面；不将文件名或元数据当作图片内容。');
  pageSelection(op,1);const b=await image.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).png().toBuffer();const m=await sharp(b).metadata();
  result.images=[{page:1,mimeType:'image/png',sha256:hash(b),base64:b.toString('base64'),width:m.width,height:m.height,renderer:'complete image, bounded preview'}];
  if(meta.width>1600||meta.height>1600)warnings.push('完整画面按最长边 1600 像素传入模型；原件未改动，小字可能无法辨认。');return result;
 }
 if(['pptx','docx','xlsx'].includes(format)){z=zip(bytes);validateOffice(z,format);}else if(!['pdf','txt','md','csv','tsv','json'].includes(format))fail('不支持此格式；PPT 请另存为 PPTX。');
 if(op.op==='mapped-table'){
  if(format!=='xlsx')fail('需要 XLSX 文件。')
  const entries=sheets(z),sheet=op.sheet===undefined?entries[0]:entries.find(s=>s.name===op.sheet)
  if(!sheet)fail('指定工作表不存在。')
  // Map by absolute cell addresses. Never left-shift empty cells, truncate
  // a sheet, evaluate formulas, or fill in missing formula caches.
  const matrix=new Map()
  let width=0,height=0
  for(const {address,value,warning} of sheetRead(z,sheet,1,10001,true)){
   const m=/^([A-Z]{1,3})([1-9]\d*)$/.exec(address)
   if(!m||warning||value===undefined)fail('工作表单元格无效或公式缺少缓存，请先保存计算结果。')
   const x=[...m[1]].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0),y=Number(m[2])
   width=Math.max(width,x);height=Math.max(height,y)
   if(width>128||height>10001||width*(height-1)>200000)fail('工作表过大，请缩小范围。')
   const row=matrix.get(y)||new Map()
   if(row.has(x))fail('单元格地址重复。')
   row.set(x,value);matrix.set(y,row)
  }
  const [headers,...rows]=Array.from({length:height},(_,i)=>Array.from({length:width},(_,j)=>matrix.get(i+1)?.get(j+1)??null))
  return {...result,sheet:sheet.name,table:{headers,rows}}
 }
 if(format==='pdf'&&!bytes.subarray(0,1024).includes(Buffer.from('%PDF-')))fail('PDF 文件头无效。');
 if(op.op==='overview'){
  result.status='unread';result.sha256=hash(bytes);result.size=bytes.length;
  if(format==='pdf'){const p=await pdfOpen(bytes);try{result.pageCount=p.doc.numPages;result.metadata=await p.doc.getMetadata().then(m=>({title:m.info?.Title||''}));}finally{await p.task.destroy();}}
  else if(format==='pptx'){result.pageCount=slides(z).length;if(result.pageCount>MAX_PAGES)fail('演示文稿超过 300 页。');result.warnings.push('尚未读取文字、备注或页面画面。');}
  else if(format==='xlsx'){const ss=sheets(z);result.sheets=ss.map(s=>s.name);result.sheetRanges=ss.map(s=>({name:s.name,lastRow:all(xml(z[s.part]),'c').reduce((max,c)=>Math.max(max,Number(c.attrs.r?.replace(/\D/g,''))||0),0)}));}
  else result.warnings.push('正文尚未读取。');return result;
 }
 if(format==='pptx'&&op.op!=='render'){
  const parts=slides(z);result.pageCount=parts.length;if(op.op==='search'&&(!Number.isInteger(op.startPage||1)||(op.startPage||1)<1||(op.startPage||1)>parts.length))fail('搜索页码无效。');if(parts.length>MAX_PAGES)fail('演示文稿超过 300 页。');const pages=op.op==='search'?Array.from({length:Math.min(30,parts.length-(op.startPage||1)+1)},(_,i)=>(op.startPage||1)+i):pageSelection(op,parts.length);
  for(const page of pages){const s=slideRead(z,parts[page-1],page);if(op.op==='search'){if(!op.query||String(op.query).length>200)fail('搜索词为空或过长。');if(JSON.stringify(s).toLowerCase().includes(op.query.toLowerCase()))result.chunks.push({page,source:s.source,match:true,visibility:'slide_and_notes',instruction:'读取本页获取完整匹配内容'});}else {result.chunks.push(s);warnings.push(...s.warnings);warnings.push(`第 ${page} 页已读原生内容；页面布局、图片与箭头画面尚未读取，可调用 render。`);}}
  if(op.op==='search')result.searchedPages=pages;return result;
 }
 if(format==='xlsx'){
  if(op.op==='render')fail('此版本暂不支持工作表画面渲染，单元格原值可按工作表读取。');const ss=sheets(z),sheet=ss.find(s=>s.name===op.sheet);if(!sheet)fail('请选择概况中列出的工作表名。');const start=op.startRow||1,end=op.endRow||Math.min(start+99,20000);if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start||end-start>500)fail('每次最多读取 501 行。');const cells=sheetRead(z,sheet,start,end);result.chunks=[{sheet:sheet.name,source:sheet.part,rows:[start,end],cells:op.op==='search'?cells.filter(c=>JSON.stringify(c).includes(String(op.query||''))):cells}];warnings.push('日期可能是序列值；公式是保存时缓存，不重新计算。图表/图片/样式未读取。');return result;
 }
 if(format==='pdf'||format==='docx'||format==='pptx'){
  pdf=format==='pdf'?bytes:await convert(bytes,format,z);const p=await pdfOpen(pdf);try{result.pageCount=p.doc.numPages;
   let pages;if(op.op==='search'){const start=op.startPage||1;if(!Number.isInteger(start)||start<1||start>p.doc.numPages||!op.query||String(op.query).length>200)fail('搜索参数无效。');pages=Array.from({length:Math.min(30,p.doc.numPages-start+1)},(_,i)=>start+i);result.searchedPages=pages;}else pages=pageSelection(op,p.doc.numPages);
   for(const n of pages){const content=await pageText(p.doc,n);if(!op.includePositions||op.op==='render')delete content.positionedText;if(op.op==='read'&&(op.startLine!==undefined||op.endLine!==undefined)){const lines=content.text.split('\n'),start=op.startLine||1,end=op.endLine||Math.min(start+99,lines.length);if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||start>lines.length||end<start||end-start>1000)fail('页内行范围无效。');content.lineCount=lines.length;content.lines=[start,Math.min(end,lines.length)];content.text=lines.slice(start-1,end).join('\n');delete content.positionedText;}if(op.op==='search'){if(content.text.toLowerCase().includes(op.query.toLowerCase()))result.chunks.push({page:n,match:true,instruction:'read this page for exact text and coordinates'});}else {result.chunks.push(content);if(!content.text.trim())warnings.push(`第 ${n} 页没有可提取文字，需要页面视觉读取。`);}}
   if(op.op==='render')result.images=await renderPdf(pdf,pages);
   if(format!=='pdf'){warnings.push('LibreOffice 转换视图，可能与 PowerPoint/Word 的布局不同；动画/音视频/嵌入对象不执行。');warnings.push(...await fontWarnings(z));if(format==='pptx'){const parts=slides(z);if(parts.length!==p.doc.numPages)fail('转换前后幻灯片页数不同，不能将页面对应为可靠来源。');for(const c of result.chunks){const src=slideRead(z,parts[c.page-1],c.page);c.source=src.source;c.notes=src.notes;c.charts=src.charts;c.tables=src.tables;c.nativeText=src.text;warnings.push(...src.warnings);const norm=s=>s.replace(/\s/g,'');const missing=src.text.split('\n').filter(t=>t.trim().length>1&&!norm(c.text).includes(norm(t)));if(missing.length)warnings.push(`第 ${c.page} 页转换文字覆盖不完整：${missing.slice(0,5).join('；')}。可能缺字或文字被转为形状，请检查页面。`);}}}
  }finally{await p.task.destroy();}return result;
 }
 if(op.op==='render')fail('纯文字文件没有页面画面；请读取行范围。');const content=new TextDecoder('utf8',{fatal:true}).decode(bytes);if(content.includes('\0'))fail('文本含二进制内容。');if(format==='json')JSON.parse(content);const lines=content.split(/\r?\n/),start=op.startLine||1,end=op.endLine||Math.min(lines.length,start+99);if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||start>lines.length||end<start||end-start>1000)fail('行范围无效或超过 1001 行。');result.lineCount=lines.length;
 if(op.op==='search'){if(!op.query||String(op.query).length>200)fail('搜索词无效。');result.chunks=lines.slice(start-1,end).flatMap((line,i)=>line.toLowerCase().includes(op.query.toLowerCase())?[{line:start+i,text:line}]:[]);result.searchedLines=[start,end];}else result.chunks=[{lines:[start,Math.min(end,lines.length)],text:lines.slice(start-1,end).join('\n')}];return result;
}
let input='';for await(const chunk of process.stdin){input+=chunk;if(input.length>15*1024*1024)fail('输入超限。');}
const fontDir=await mkdtemp(path.join(tmpdir(),'tuyan-fonts-'));
try{const fonts=fileURLToPath(new URL('../svg-review/fonts/',import.meta.url));const conf=path.join(fontDir,'fonts.conf');await writeFile(conf,`<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><dir>${fonts}</dir><cachedir>${fontDir}/cache</cachedir><alias><family>sans-serif</family><prefer><family>Noto Sans CJK SC</family><family>Noto Sans</family></prefer></alias><alias><family>serif</family><prefer><family>Noto Sans CJK SC</family></prefer></alias></fontconfig>`);process.env.FONTCONFIG_FILE=conf;const result=await run(JSON.parse(input));
 if(['read','render'].includes(result.operation.op)){
  if(result.pageCount){const pages=[...new Set([...result.chunks,...result.images].map(c=>c.page).filter(Boolean))];result.coverage={pageCount:result.pageCount,returnedPages:pages,unreadPages:Array.from({length:result.pageCount},(_,i)=>i+1).filter(n=>!pages.includes(n))};if(result.coverage.unreadPages.length)result.warnings.push(`本次仅读取第 ${pages.join('、')} 页；其余 ${result.coverage.unreadPages.length} 页尚未读取。`);}
  if(result.lineCount&&result.chunks[0]?.lines){const [start,end]=result.chunks[0].lines;if(start>1||end<result.lineCount)result.warnings.push(`本次仅读取第 ${start}～${end} 行，文件共 ${result.lineCount} 行。`);}
 }
 if(result.operation.op==='render'&&JSON.stringify({...result,images:[]}).length>MAX_TEXT){result.chunks=result.chunks.map(c=>({page:c.page,source:c.source,notice:'本次只返回完整页面像素；文字、图表和备注未返回，请用 read 指定页/行读取。'}));result.warnings.push('页面文字/附属数据超过本次结果容量；页面图片完整返回，未将未返回的文字标记为已读。');}if(result.operation.op==='mapped-table'&&Buffer.byteLength(JSON.stringify(result))>4*1024*1024)fail('工作表内容超限。');if(result.operation.op!=='mapped-table'&&JSON.stringify({...result,images:[]}).length>MAX_TEXT)fail('本次读取内容超过 24000 字符，请缩小页/行范围或关闭 includePositions 坐标；内容未截断。');if(result.warnings.length)result.status=result.status==='unread'?'unread':'partial';process.stdout.write(JSON.stringify({ok:true,result}));}catch(e){process.stdout.write(JSON.stringify({ok:false,error:String(e.message).slice(0,1000)}));process.exitCode=1;}finally{await rm(fontDir,{recursive:true,force:true})}
