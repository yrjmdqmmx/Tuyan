// Original geometric research icons on a 24 x 24 grid. Every stroke and solid
// fill uses currentColor, so an inserted icon recolours like any other object.
// Only plain SVG primitives are used: they pass parseSvg and export anywhere.
import {SVG_NS} from './svgDocument.js';

export const ICON_ATTR='data-tuyan-icon';
export const SCIENTIFIC_ICON_CATEGORIES=Object.freeze([
  {id:'life',label:'生命科学'},{id:'chemistry',label:'化学与材料'},{id:'ai',label:'人工智能与计算'},{id:'medical',label:'医学与仪器'},{id:'annotation',label:'科研标注'},
]);
const F='fill="currentColor" stroke="none"';
const icon=(id,category,name,keywords,body)=>Object.freeze({id,category,name,keywords,body});
export const SCIENTIFIC_ICONS=Object.freeze([
  // Life sciences
  icon('cell','life','细胞','cell 细胞 nucleus 细胞核','<ellipse cx="12" cy="12" rx="9.5" ry="8"/><circle cx="13" cy="11" r="3.2"/><circle cx="13" cy="11" r="1" '+F+'/><circle cx="7" cy="14.5" r=".9" '+F+'/><circle cx="17.5" cy="15.5" r=".7" '+F+'/><path d="M6 9.5c1-.8 2-.8 3 0"/>'),
  icon('membrane','life','细胞膜','membrane 磷脂双分子层 lipid bilayer','<path d="M2 8.5h20M2 15.5h20"/>'+[3,7,11,15,19].map(x=>`<circle cx="${x+1}" cy="7" r="1.4" ${F}/><circle cx="${x+1}" cy="17" r="1.4" ${F}/><path d="M${x+.6} 8.5v3M${x+1.4} 8.5v3M${x+.6} 12.5v3M${x+1.4} 12.5v3"/>`).join('')),
  icon('dna','life','DNA 双螺旋','dna 双螺旋 helix gene 基因','<path d="M7 2c0 5 10 5 10 10S7 17 7 22"/><path d="M17 2c0 5-10 5-10 10s10 5 10 10"/><path d="M8.5 5h7M10 8h4M10 16h4M8.5 19h7"/>'),
  icon('mitochondria','life','线粒体','mitochondria 线粒体 energy ATP','<ellipse cx="12" cy="12" rx="10" ry="6.5"/><path d="M4.5 12c1.2-3 2.2-3 3 0s1.8 3 3 0 1.8-3 3 0 1.8 3 3 0 1.8-3 3 0"/>'),
  icon('antibody','life','抗体','antibody 抗体 IgG immunoglobulin','<path d="M12 22v-9M12 13 6 7M12 13l6-6M9 16l-6-6M15 16l6-6"/><path d="M6 7 4.5 5.5M18 7l1.5-1.5M3 10 1.8 8.8M21 10l1.2-1.2"/>'),
  icon('receptor','life','膜受体','receptor 受体 membrane protein GPCR','<path d="M2 15h20M2 19h20"/><path d="M9 21v-9a3 3 0 0 1 6 0v9"/><path d="M9 12 7 9.5M15 12l2-2.5"/><circle cx="12" cy="6" r="2"/>'),
  icon('virus','life','病毒颗粒','virus 病毒 coronavirus pathogen','<circle cx="12" cy="12" r="5.5"/>'+[0,45,90,135,180,225,270,315].map(a=>{const r=a*Math.PI/180,x1=12+5.5*Math.cos(r),y1=12+5.5*Math.sin(r),x2=12+9*Math.cos(r),y2=12+9*Math.sin(r);return `<path d="M${x1.toFixed(2)} ${y1.toFixed(2)}L${x2.toFixed(2)} ${y2.toFixed(2)}"/><circle cx="${x2.toFixed(2)}" cy="${y2.toFixed(2)}" r="1.1" ${F}/>`;}).join('')+'<circle cx="10.5" cy="11" r=".9" '+F+'/><circle cx="13.5" cy="13.5" r=".9" '+F+'/>'),
  icon('protein','life','蛋白折叠','protein 蛋白质 folding peptide','<path d="M3 18c2 0 2-4 4-4s2 4 4 4 2-8 4-8 2 3 1 5-4 1-3-2 3-6 6-6"/><circle cx="3" cy="18" r="1.3" '+F+'/><circle cx="20" cy="5" r="1.3" '+F+'/>'),
  icon('mouse','life','小鼠','mouse 小鼠 animal model 动物模型','<path d="M3 15c0-4 4-7 9-7 4 0 7 3 7 6 0 2-1.5 3-3.5 3H5"/><circle cx="9" cy="8.5" r="2.5"/><circle cx="16" cy="12" r=".8" '+F+'/><path d="M19 14h2M5 17c-2 0-3 1.5-2 3.5 1 1.5 3 1.5 5 1"/>'),
  icon('petri','life','培养皿','petri dish 培养皿 culture colony 菌落','<ellipse cx="12" cy="10" rx="10" ry="4"/><path d="M2 10v4c0 2.2 4.5 4 10 4s10-1.8 10-4v-4"/><circle cx="9" cy="10" r="1" '+F+'/><circle cx="14" cy="9" r="1.3" '+F+'/><circle cx="12" cy="11.5" r=".7" '+F+'/>'),
  icon('pipette','life','移液枪','pipette 移液枪 移液器 liquid handling','<path d="M14 2h4v5h-4z"/><path d="M13 7h6l-1 7h-4z"/><path d="M14 14l2 6 2-6"/><path d="M16 20v2"/><path d="M11 4H8v3"/>'),
  icon('tube','life','离心管','centrifuge tube 离心管 eppendorf sample','<path d="M8 3h8M9 3v11l3 7 3-7V3"/><path d="M9 9h6"/><path d="M16 4h2v3"/>'),
  // Chemistry & materials
  icon('benzene','chemistry','苯环','benzene 苯环 aromatic ring 芳香','<path d="M12 2.5 20.2 7.25v9.5L12 21.5l-8.2-4.75v-9.5z"/><circle cx="12" cy="12" r="5"/>'),
  icon('cyclohexane','chemistry','环己烷','cyclohexane 环己烷 ring','<path d="M12 2.5 20.2 7.25v9.5L12 21.5l-8.2-4.75v-9.5z"/>'),
  icon('flask','chemistry','烧瓶','round flask 圆底烧瓶 reaction','<path d="M10 2h4M10.5 2v6.2a7 7 0 1 0 3 0V2"/><path d="M6 15h12"/>'),
  icon('erlenmeyer','chemistry','锥形瓶','erlenmeyer flask 锥形瓶','<path d="M9 2h6M10 2v7L4 20a1 1 0 0 0 .9 1.5h14.2A1 1 0 0 0 20 20L14 9V2"/><path d="M7 15h10"/>'),
  icon('beaker','chemistry','烧杯','beaker 烧杯 solution','<path d="M4 3h16M5 3v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V3"/><path d="M5 12h14M15 7h4M15 16h4"/>'),
  icon('test-tube','chemistry','试管','test tube 试管','<path d="M8 2h8M9.5 2v16a2.5 2.5 0 0 0 5 0V2"/><path d="M9.5 12h5"/>'),
  icon('nanoparticle','chemistry','纳米微球','nanoparticle 纳米颗粒 微球 sphere','<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="8" ry="3"/><path d="M12 4a3 8 0 0 1 0 16"/><circle cx="9" cy="8.5" r="1" '+F+'/>'),
  icon('lattice','chemistry','晶格','crystal lattice 晶格 晶体 unit cell','<path d="M4 8l6-4h10l-6 4zM4 8v12h10V8M14 20l6-4V4"/>'+[[4,8],[10,4],[20,4],[14,8],[4,20],[14,20],[20,16]].map(([x,y])=>`<circle cx="${x}" cy="${y}" r="1.4" ${F}/>`).join('')),
  icon('catalysis','chemistry','催化箭头','catalysis 催化 reaction arrow 反应','<path d="M3 15h16M15 11l4 4-4 4"/><text x="10.5" y="10.5" font-size="6.5" text-anchor="middle" font-style="italic" '+F+'>cat.</text>'),
  icon('thermometer','chemistry','温度计','thermometer 温度 temperature','<path d="M10 14V4a2 2 0 0 1 4 0v10a4 4 0 1 1-4 0z"/><path d="M12 9v8"/><circle cx="12" cy="17.5" r="1.6" '+F+'/><path d="M15.5 6h2M15.5 9h2M15.5 12h2"/>'),
  // AI & computing
  icon('neural-network','ai','神经网络','neural network 神经网络 MLP layer','<circle cx="4" cy="7" r="1.8"/><circle cx="4" cy="17" r="1.8"/><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/><circle cx="20" cy="12" r="1.8"/><path d="M5.7 7.4 10.3 5M5.7 7.8 10.3 11.3M5.6 8.2 10.5 18M5.6 15.8 10.5 6M5.7 16.2 10.3 12.7M5.7 16.6 10.3 19M13.7 5.6 18.4 11M13.8 12h4.4M13.7 18.4 18.4 13"/>'),
  icon('transformer','ai','Transformer 模块','transformer block 编码器 attention encoder','<rect x="5" y="2" width="14" height="20" rx="2"/><rect x="8" y="5" width="8" height="4" rx="1"/><rect x="8" y="14" width="8" height="4" rx="1"/><path d="M12 9v5M12 18v4M12 0v5"/><path d="M5 11.5h-2v6h5"/>'),
  icon('attention','ai','注意力机制','attention 注意力 self-attention QKV','<text x="4.5" y="7" font-size="5" text-anchor="middle" '+F+'>Q</text><text x="4.5" y="14" font-size="5" text-anchor="middle" '+F+'>K</text><text x="4.5" y="21" font-size="5" text-anchor="middle" '+F+'>V</text><path d="M8 5.5 14 12M8 12h6M8 18.5 14 12"/><rect x="14" y="8" width="8" height="8" rx="1.5"/><path d="M16 14v-2M18 14v-4M20 14v-3"/>'),
  icon('database','ai','数据库','database 数据库 data storage','<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'),
  icon('tensor','ai','张量立方体','tensor 张量 cube 3D array','<path d="M3 7l9-4 9 4-9 4zM3 7v10l9 4V11M21 7v10l-9 4"/><path d="M7.5 5v10l9 4M16.5 5v10l-9 4M3 12l9 4 9-4"/>'),
  icon('chip','ai','GPU / 芯片','gpu chip 芯片 processor accelerator','<rect x="6" y="6" width="12" height="12" rx="1.5"/><rect x="9.5" y="9.5" width="5" height="5"/><path d="M9 2v4M12 2v4M15 2v4M9 18v4M12 18v4M15 18v4M2 9h4M2 12h4M2 15h4M18 9h4M18 12h4M18 15h4"/>'),
  icon('cloud','ai','云节点','cloud 云计算 node','<path d="M7 19a5 5 0 1 1 1.2-9.9A6 6 0 0 1 19.5 11 4 4 0 0 1 18 19z"/><circle cx="12" cy="14" r="1.2" '+F+'/>'),
  icon('server','ai','服务器','server 服务器 cluster','<rect x="3" y="3" width="18" height="7" rx="1.5"/><rect x="3" y="14" width="18" height="7" rx="1.5"/><circle cx="7" cy="6.5" r="1" '+F+'/><circle cx="7" cy="17.5" r="1" '+F+'/><path d="M11 6.5h6M11 17.5h6"/>'),
  icon('document','ai','文档','document 文档 paper text corpus','<path d="M5 2h10l4 4v16H5z"/><path d="M15 2v4h4M8 11h8M8 14.5h8M8 18h5"/>'),
  icon('vector-bars','ai','向量柱','embedding vector 向量 feature 嵌入','<rect x="3" y="12" width="3" height="9"/><rect x="8" y="6" width="3" height="15"/><rect x="13" y="9" width="3" height="12"/><rect x="18" y="3" width="3" height="18"/>'),
  // Medical & instruments
  icon('microscope','medical','显微镜','microscope 显微镜 imaging','<path d="M8.5 2.5l3 1.6-3.6 6.8-3-1.6z"/><path d="M6.4 10.4 5.2 12.6"/><path d="M3.5 15h8"/><path d="M11.2 6.2a7.5 7.5 0 0 1 2.3 13.3H8"/><path d="M5 21.5h14"/><path d="M8 19.5v2"/>'),
  icon('laser','medical','激光器','laser 激光 beam','<rect x="2" y="9" width="10" height="6" rx="1"/><path d="M12 12h10"/><path d="M15 9l1.5 1.5M19 9l1.5 1.5M15 15l1.5-1.5M19 15l1.5-1.5"/><path d="M5 15v3M9 15v3"/>'),
  icon('mass-spectrum','medical','质谱峰','mass spectrum 质谱 peaks MS','<path d="M3 3v18h18"/><path d="M6 21v-5M9 21V7M12 21v-9M15 21V4M18 21v-7"/>'),
  icon('brain','medical','大脑','brain 大脑 neuroscience 神经','<path d="M12 5a3 3 0 0 0-5.6-1.4A3.5 3.5 0 0 0 4 9a3.5 3.5 0 0 0 .6 6A3.5 3.5 0 0 0 9 20a3 3 0 0 0 3-1.5"/><path d="M12 5a3 3 0 0 1 5.6-1.4A3.5 3.5 0 0 1 20 9a3.5 3.5 0 0 1-.6 6A3.5 3.5 0 0 1 15 20a3 3 0 0 1-3-1.5V5"/><path d="M8 9.5c1 0 2 .7 2 2M16 9.5c-1 0-2 .7-2 2M8 15c1.2 0 2-.6 2.3-1.6M16 15c-1.2 0-2-.6-2.3-1.6"/>'),
  icon('heart','medical','心脏','heart 心脏 cardiac','<path d="M12 20.5 4.2 13A5 5 0 0 1 12 6.6a5 5 0 0 1 7.8 6.4z"/><path d="M8 3v4M12 2v4.6M16 3v4"/>'),
  icon('syringe','medical','注射器','syringe 注射器 injection 给药','<path d="M18 2l4 4M20 4l-3 3M17 7l-9.5 9.5-3 0 0-3L14 4z"/><path d="M4.5 19.5 2 22M10 11l2 2M12.5 8.5l2 2"/>'),
  icon('capsule','medical','胶囊','capsule 胶囊 drug 药物','<path d="M10.5 3.5a5 5 0 0 1 7 7l-7 7a5 5 0 0 1-7-7z"/><path d="M7 7l7 7"/>'),
  icon('ecg','medical','心电波形','ecg 心电图 waveform signal 信号','<path d="M2 13h4l2-4 2.5 10L13.5 3 16 13h6"/>'),
  icon('magnet','medical','磁体','magnet 磁体 MRI magnetic field','<path d="M5 3h4v9a3 3 0 0 0 6 0V3h4v9a7 7 0 0 1-14 0z"/><path d="M5 7h4M15 7h4"/>'),
  icon('spectrometer','medical','光谱仪','spectrometer 光谱仪 prism 色散','<path d="M2 12h7"/><path d="M9 6l5 12H4z"/><path d="M13 11l9-4M13.5 12.5H22M14 14l8 4"/>'),
  // Annotation
  icon('scale-bar','annotation','比例尺','scale bar 比例尺 μm','<path d="M3 14h18M3 11v6M21 11v6"/><rect x="3" y="14" width="18" height="2.5" '+F+'/><text x="12" y="9" font-size="5.5" text-anchor="middle" '+F+'>50 μm</text>'),
  icon('zoom-box','annotation','放大局部框','zoom inset 放大 局部 magnify','<rect x="2.5" y="12" width="7" height="7" stroke-dasharray="2 1.5"/><rect x="12" y="3" width="9.5" height="9.5"/><path d="M9.5 12 12 12.5M9.5 19 12 12.5" stroke-dasharray="1.5 1.5"/>'),
  icon('step-1','annotation','步骤 1','step 1 步骤 编号 number','<circle cx="12" cy="12" r="9"/><text x="12" y="16" font-size="11" text-anchor="middle" font-weight="700" '+F+'>1</text>'),
  icon('step-2','annotation','步骤 2','step 2 步骤 编号 number','<circle cx="12" cy="12" r="9"/><text x="12" y="16" font-size="11" text-anchor="middle" font-weight="700" '+F+'>2</text>'),
  icon('step-3','annotation','步骤 3','step 3 步骤 编号 number','<circle cx="12" cy="12" r="9"/><text x="12" y="16" font-size="11" text-anchor="middle" font-weight="700" '+F+'>3</text>'),
  icon('feedback','annotation','双向反馈箭头','feedback loop 反馈 双向 cycle','<path d="M4 9h14M14 5l4 4-4 4"/><path d="M20 15H6M10 11l-4 4 4 4"/>'),
  icon('check','annotation','勾选','check 勾选 correct yes 正确','<path d="M4 12.5 9.5 18 20 6"/>'),
  icon('cross','annotation','叉号','cross 叉号 wrong no 错误','<path d="M5 5l14 14M19 5 5 19"/>'),
  icon('significance','annotation','显著性星号','significance asterisk 显著性 p value 星号','<path d="M6 14v-3h12v3"/><text x="12" y="9" font-size="8" text-anchor="middle" font-weight="700" '+F+'>***</text><path d="M6 14v6M18 14v6"/>'),
  icon('legend','annotation','图例框','legend 图例 key','<rect x="2.5" y="3.5" width="19" height="17" rx="1.5"/><rect x="5" y="7" width="3" height="3" '+F+'/><circle cx="6.5" cy="15.5" r="1.5" '+F+'/><path d="M10.5 8.5h8M10.5 15.5h8"/>'),
]);

export function searchScientificIcons(query='',category='') {
  const terms=String(query).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return SCIENTIFIC_ICONS.filter(item=>(!category||item.category===category)&&terms.every(term=>`${item.name} ${item.keywords} ${item.id}`.toLocaleLowerCase().includes(term)));
}
const SHELL='fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" font-family="Arial, Helvetica, sans-serif"';
/** Standalone markup (24 x 24) for previews and tests. */
export function scientificIconMarkup(item,{size=24,color='currentColor'}={}) {
  return `<svg xmlns="${SVG_NS}" viewBox="0 0 24 24" width="${size}" height="${size}" color="${color}"><g ${SHELL}>${item.body}</g></svg>`;
}
const fmt=v=>String(Number(v.toFixed(3)));
/** Inserts an icon as an editable <g data-tuyan-icon>; returns the group. */
export function insertScientificIcon(root,item,{x,y,size,color='#2f5f73',parent}={}) {
  if(!item?.body)throw new Error('未找到该图标。');
  const [vx,vy,vw,vh]=root.getAttribute('viewBox').split(/[ ,]+/).map(Number);
  const edge=size||Math.max(24,Math.round(Math.min(vw,vh)*.12));
  const left=x??vx+vw/2-edge/2,top=y??vy+vh/2-edge/2;
  const parsed=new window.DOMParser().parseFromString(`<svg xmlns="${SVG_NS}"><g ${SHELL}>${item.body}</g></svg>`,'image/svg+xml');
  if(parsed.querySelector('parsererror'))throw new Error('图标数据损坏。');
  const group=root.ownerDocument.importNode(parsed.documentElement.firstElementChild,true);
  group.setAttribute(ICON_ATTR,item.id);group.setAttribute('color',color);
  group.setAttribute('transform',`translate(${fmt(left)} ${fmt(top)}) scale(${fmt(edge/24)})`);
  (parent||root).append(group);
  return group;
}
