import { PUBLICATION_PALETTES, publicationPalette } from '@paperbanana/api/publication-palettes';
// One canonical palette table (label and name) shared with the sync serializer.
export const JOURNAL_PALETTES = PUBLICATION_PALETTES;
export const paletteById = id => publicationPalette(id) ?? publicationPalette('tuyan');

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
