// Journal-style palettes. Nature / Science / Lancet / NEJM follow the widely
// used ggsci "journal-inspired" sets (not official publisher palettes); Cell is
// a Tuyan approximation; Okabe-Ito is the published colour-blind-safe set.
export const JOURNAL_PALETTES=Object.freeze([
  {id:'tuyan',name:'默认',colors:['#2f6f8f','#e07a3f','#5b9a68','#c44e52','#8172b2','#937860','#da8bc3','#8c8c8c']},
  {id:'nature',name:'Nature 风格',colors:['#e64b35','#4dbbd5','#00a087','#3c5488','#f39b7f','#8491b4','#91d1c2','#dc0000','#7e6148','#b09c85']},
  {id:'science',name:'Science 风格',colors:['#3b4992','#ee0000','#008b45','#631879','#008280','#bb0021','#5f559b','#a20056','#808180','#1b1919']},
  {id:'cell',name:'Cell 风格',colors:['#1a5599','#d2352f','#f2a93b','#3e9b5f','#6a4c93','#2ea4b6','#e377c2','#7f7f7f']},
  {id:'lancet',name:'Lancet 风格',colors:['#00468b','#ed0000','#42b540','#0099b4','#925e9f','#fdaf91','#ad002a','#adb6b6','#1b1919']},
  {id:'nejm',name:'NEJM 风格',colors:['#bc3c29','#0072b5','#e18727','#20854e','#7876b1','#6f99ad','#ffdc91','#ee4c97']},
  {id:'okabe-ito',name:'Okabe-Ito 色盲友好',colors:['#e69f00','#56b4e9','#009e73','#f0e442','#0072b2','#d55e00','#cc79a7','#000000']},
  {id:'grayscale',name:'科研灰阶',colors:['#111111','#3d3d3d','#666666','#8c8c8c','#b3b3b3','#d9d9d9']},
]);
export const paletteById=id=>JOURNAL_PALETTES.find(item=>item.id===id)||JOURNAL_PALETTES[0];

const NAMED={black:'#000000',white:'#ffffff',red:'#ff0000',green:'#008000',blue:'#0000ff',gray:'#808080',grey:'#808080',orange:'#ffa500',yellow:'#ffff00',purple:'#800080',navy:'#000080',teal:'#008080'};
/** #rrggbb for colour inputs, or '' when the value is none / a gradient / unknown. */
export function toHexColor(value) {
  const text=String(value||'').trim().toLowerCase();
  if(!text||text==='none'||text==='transparent'||text.startsWith('url('))return '';
  if(NAMED[text])return NAMED[text];
  let m=text.match(/^#([0-9a-f]{3,4})$/);
  if(m)return `#${[...m[1].slice(0,3)].map(c=>c+c).join('')}`;
  m=text.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/);
  if(m)return `#${m[1]}`;
  m=text.match(/^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/);
  if(m)return `#${m.slice(1,4).map(v=>Math.max(0,Math.min(255,Math.round(Number(v)))).toString(16).padStart(2,'0')).join('')}`;
  return '';
}
export const isHexColor=value=>/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(value||'').trim());
