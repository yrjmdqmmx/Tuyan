import {
  Group, Rect, ListColumn, ListGrid, ListRow, SequenceSteps, SequenceTimeline, SequenceAscendingSteps,
  jsx, renderSVG, registerResourceLoader, setDefaultFont,
} from '@antv/infographic';
import { SCIENTIFIC_ICONS, scientificIconMarkup } from '../lib/scientificIcons.js';
import { serializeSvg, SVG_NS } from '../lib/svgDocument.js';
import { palettes, templates } from './templates.js';
import { semanticPalette } from '@paperbanana/api/semantic-palettes';
import { sanitizeInfographic } from './safeSvg.js';

export const FONT = 'Noto Sans CJK SC, PingFang SC, Hiragino Sans GB, Microsoft YaHei, sans-serif';
const icons = new Map(SCIENTIFIC_ICONS.map(item => [item.id,item]));
const layouts = { steps:SequenceSteps, stairs:SequenceAscendingSteps, timeline:SequenceTimeline,
  axis:ListRow, column:ListColumn, row:ListRow, grid:ListGrid, compare:ListRow, tree:ListRow };
const ink = '#1c3344', muted = '#465e6b';
const rect = (x,y,width,height,fill,rx=0,extra={}) => jsx(Rect,{x,y,width,height,fill,rx,...extra});
const text = (x,y,children,fontSize,fill=ink,fontWeight=400,anchor='middle') =>
  jsx('text',{x,y,children,fontSize,fill,fontWeight,textAnchor:anchor,fontFamily:FONT});

// Use the same resolver for AntV and the expanded, directly editable groups.
// No user string goes through AntV's URL/search or font embedding pipelines.
function localSymbol({data}) {
  const item = icons.get(data);
  if (!item) throw Error('未找到本地图标');
  const doc = new window.DOMParser().parseFromString(scientificIconMarkup(item),'image/svg+xml');
  const symbol = doc.createElementNS(SVG_NS,'symbol');
  symbol.setAttribute('viewBox',item.viewBox);
  symbol.append(doc.documentElement.firstElementChild);
  return symbol;
}
registerResourceLoader(localSymbol);
setDefaultFont(FONT);

let context;
function wrap(value, width, size, weight=400) {
  value = String(value ?? '').replace(/[\u0000-\u001f]/g,' ').trim();
  if (!value) return [];
  if (window.CanvasRenderingContext2D) context ||= document.createElement('canvas').getContext('2d');
  if (context) context.font = weight + ' ' + size + 'px ' + FONT;
  const measure = s => context?.measureText(s).width ?? Array.from(s).reduce((w,c)=>w+size*(c.charCodeAt(0)<128 ? .66 : 1),0);
  const lines = [];
  let line = '';
  // Prefer word boundaries, then split long Latin identifiers by code point.
  for (const part of value.trim().match(/[\w.±%α-ω⁰-₉]+|./gu) || []) {
    for (const token of measure(part)>width ? Array.from(part) : [part]) {
      if (line && measure(line+token)>width) { lines.push(line.trimEnd()); line=''; }
      line += line ? token : token.trimStart();
    }
  }
  if (line) lines.push(line);
  // Avoid isolated CJK characters at the end of a description. Prefer a
  // clause boundary when both clauses fit on separate lines.
  if (lines.length > 1 && measure(lines.at(-1)) < width*.32) {
    const last = lines.slice(-2).join('');
    const split = last.search(/[，。；、]/u)+1;
    if (split && measure(last.slice(split))<=width && measure(last.slice(0,split))<=width)
      lines.splice(-2,2,last.slice(0,split),last.slice(split));
  }
  return lines;
}

function layoutCards(spec, template, palette) {
  const {layout,category} = template;
  const compact = ['timeline','column'].includes(layout), compare = layout==='compare';
  const metric = category==='key-metrics', tree = layout==='tree';
  const width = compact ? 670 : compare ? 396 : tree ? 252 : layout==='stairs' ? 225 : 270;
  const labelSize = compare ? 30 : 24;
  const blocks = spec.items.map(({icon,label,desc,value},index) => {
    // Keep measurements, uncertainty and units together whenever possible.
    const valueSize = metric ? ([32,28,24].find(size=>wrap(value,width-36,size,700).length<=1) ?? 20) : 0;
    const lines = [
      ...wrap(label,compact?width-142:width-40,labelSize,700).map(s=>[s,labelSize,ink,700]),
      ...(metric?wrap(value,width-36,valueSize,700).map(s=>[s,valueSize,ink,700]):[]),
      ...wrap(desc,compact?width-142:width-36,19).map(s=>[s,19,muted,400]),
    ];
    return {icon,lines,index,color:palette[index%palette.length]};
  });
  const size = compact ? 56 : compare ? 88 : tree || layout==='stairs' ? 54 : 78;
  const start = compact ? 18 : size+62;
  const leading = font => font >= 28 ? 17 : 12;
  const height = Math.max(compact?100:compare?314:tree?192:240,
    ...blocks.map(b=>start+b.lines.reduce((n,[,s])=>n+s+leading(s),0)+24));
  function Item({datum,x,y}) {
    const {index,icon,color,lines} = datum;
    const cx = compact ? 58 : width/2, cy = compact ? height/2 : size/2+32;
    const children = [
      rect(0,0,width,height,color,16,{fillOpacity:.075}),
      rect(0,0,width,height,'none',16,{stroke:color,strokeOpacity:.45,strokeWidth:1.5}),
      rect(compact?0:width/2-35,compact?height/2-24:0,compact?5:70,compact?48:5,color,2.5),
      jsx('circle',{cx,cy,r:size*.66,fill:'#ffffff'}),
      rect(cx-size/2,cy-size/2,size,size,color,0,{'data-icon':icon}),
    ];
    if (category==='process-steps') children.push(text(27,33,String(index+1).padStart(2,'0'),18,ink,600));
    let baseline=start;
    for (const [line,font,fill,weight] of lines) {
      baseline+=font;
      children.push(text(compact?118:width/2,baseline,line,font,fill,weight,compact?'start':'middle'));
      baseline+=leading(font);
    }
    return jsx(Group,{x,y,width,height,'data-slot':index,children});
  }
  const data = {items:tree?blocks.slice(1):blocks};
  const options = {data,themeConfig:{palette,colorPrimary:palette[0]}};
  const structure = jsx(layouts[layout],{data,Item,options,columns:2,gap:compact?16:44,hGap:18,vGap:0,showStepLabels:false});
  if (layout==='axis') {
    const axisY = height+36;
    const dots = blocks.map(({color,index})=>jsx('circle',{cx:width/2+index*(width+44),cy:axisY,r:9,fill:color}));
    return jsx(Group,{children:[structure,
      jsx('line',{x1:width/2,x2:width/2+(blocks.length-1)*(width+44),y1:axisY,y2:axisY,stroke:muted,strokeWidth:2}),
      ...dots,
    ]});
  }
  if (!tree) return structure;
  // The first node is the parent. AntV positions its children as one row.
  const rowWidth = data.items.length*(width+44)-44;
  const paths = data.items.map((_,i)=>jsx('path',{
    d:`M${rowWidth/2} ${height} v34 H${i*(width+44)+width/2} v34`,stroke:palette[0],strokeWidth:3,fill:'none',
  }));
  return jsx(Group,{children:[...paths,jsx(Item,{datum:blocks[0],x:(rowWidth-width)/2}),jsx(Group,{y:height+68,children:structure})]});
}

export function categoricalPalette(id) {
  const entry = semanticPalette(id);
  return entry?.role === 'categorical' ? entry : undefined;
}

export function renderInfographic(spec) {
  const template = templates.find(t=>t.id===spec.template);
  const palette = (palettes.find(p=>p.id===spec.theme) ?? categoricalPalette(spec.theme))?.colors;
  if (!template || !palette || spec.version!==1 || spec.items.length<2 || spec.items.length>8) throw Error('模板设置无效');
  const raw = renderSVG(layoutCards(spec,template,palette));
  const doc = new window.DOMParser().parseFromString(raw,'image/svg+xml');
  const root = doc.documentElement;
  const [,,w,h] = root.getAttribute('viewBox').split(' ').map(Number);
  const width = Math.max(w+96,820);
  const title = wrap(spec.title,width-110,36,700), desc = wrap(spec.subtitle,width-110,21);
  const headerHeight = 54+title.length*50+desc.length*34;
  const height = h+headerHeight+(template.layout==='axis'?100:64);
  function layer(role,name) {
    const node=doc.createElementNS(SVG_NS,'g');
    node.setAttribute('data-tuyan-layer',role);
    node.setAttribute('data-tuyan-layer-name',name);
    return node;
  }
  const header = layer('labels','标题');
  const heading = [
    rect(48,42,6,Math.max(32,headerHeight-64),palette[0],3),
    ...title.map((s,i)=>text(74,73+i*50,s,36,ink,700,'start')),
    ...desc.map((s,i)=>text(74,70+title.length*50+i*34,s,21,muted,400,'start')),
  ];
  const headingSvg = renderSVG(heading,{width,height});
  header.append(...new window.DOMParser().parseFromString(headingSvg,'image/svg+xml').documentElement.children);
  for (const placeholder of root.querySelectorAll('[data-icon]')) {
    const id = placeholder.getAttribute('data-icon');
    const group = localSymbol({data:id}).firstElementChild;
    group.setAttribute('data-tuyan-icon',id);
    group.setAttribute('color',placeholder.getAttribute('fill'));
    group.setAttribute('transform',`translate(${placeholder.getAttribute('x')} ${placeholder.getAttribute('y')}) scale(${Number(placeholder.getAttribute('width'))/24})`);
    placeholder.replaceWith(group);
  }

  // Lift each item into an editor layer. Accumulate AntV's parent translates
  // so a click selects an individual label/icon, not the entire composition.
  root.querySelectorAll('[data-element-type="btns-group"]').forEach(node=>node.remove());
  const offset = `translate(${(width-w)/2} ${headerHeight+12})`;
  const cards = [...root.querySelectorAll('[data-slot]')].map(node=>{
    const item=spec.items[Number(node.getAttribute('data-slot'))];
    const group=layer('panel',item.label || '节点');
    const transforms = [];
    for (let n=node;n!==root;n=n.parentNode) if (n.hasAttribute('transform')) transforms.unshift(n.getAttribute('transform'));
    group.setAttribute('transform',[offset,...transforms].join(' '));
    group.append(...node.children);
    node.remove();
    return group;
  });
  const connectors=layer('connectors','连接线');
  connectors.setAttribute('transform',offset);
  connectors.append(...[...root.children].filter(n=>n.localName!=='defs'));
  connectors.querySelectorAll('g').forEach(g=>g.removeAttribute('id'));
  const bg=doc.createElementNS(SVG_NS,'rect');
  bg.setAttribute('width',width);bg.setAttribute('height',height);bg.setAttribute('fill','#ffffff');
  bg.setAttribute('data-tuyan-document-background','true');
  root.append(bg);
  if (title.length || desc.length) root.append(header);
  if (connectors.querySelector('path,line,polygon,ellipse')) root.append(connectors);
  root.append(...cards);
  root.setAttribute('viewBox',`0 0 ${width} ${height}`);
  root.setAttribute('width',width);
  root.setAttribute('height',height);
  return sanitizeInfographic(serializeSvg(root),spec);
}
