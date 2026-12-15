import { FIGURE_ARROW_KINDS, FIGURE_NODE_ROLES, FIGURE_STYLE_PRESETS } from '../../figure-taxonomy/src/figure-style.js';
import { TIKZ_UNAVAILABLE } from './smart-vector.js';
// The same closed top-level schemas guard both sides of the gateway transport.
const text = { type: 'string', minLength: 1 };
const object = { type: 'object' };
const number = { type: 'number' };
const flag = { type: 'boolean' };
const journalSelection = { anyOf: [object, {enum: [null]}] };
const enumeration = (...values) => ({ enum: values });
const closed = (properties, required = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false
});
const list = (items, maxItems) => ({ type: 'array', items, maxItems });
const inline = {
  svg: text,
  pngBase64: text,
  layeredDocument: object,
  source: closed(
    { kind: enumeration('svg', 'png', 'layered'), svg: text, pngBase64: text, layeredDocument: object },
    ['kind']
  )
};
const figureStyle = closed({
  stylePreset: enumeration(...FIGURE_STYLE_PRESETS), palette:text, widthMm:number,
  minFontPt:number, minStrokePt:number
});
const node = closed(
  { id: text, label: text, role:enumeration(...FIGURE_NODE_ROLES), shape: enumeration('rect', 'rounded', 'diamond', 'database', 'stack') },
  ['id', 'label']
);
const edge = closed({ id: text, arrowKind:enumeration(...FIGURE_ARROW_KINDS), dashed:flag, source: text, target: text, label: { type: 'string' } }, [
  'source',
  'target'
]);
const group = closed({ id: text, label: text, nodeIds: list(text, 160) }, ['id', 'nodeIds']);
const data = closed({ rows: list(object, 10000), source: text, units: object, options: object }, [
  'rows',
  'source',
  'units'
]);
const publicationOptions = closed({
  palette: text,
  fontFamily: text,
  minFontPt: number,
  minLineWidthPt: number,
  orientation: enumeration('horizontal', 'vertical'),
  showGrid: flag,
  showValues: flag,
  title: { type: 'string' },
  subtitle: { type: 'string' },
  transparent: flag,
  dpi: enumeration(150, 200, 300, 600),
  widthMm: number,
  errorBars: enumeration('none', 'sd', 'se', 'ci95'),
  significanceAnnotations: list(
    closed({ groupA: text, groupB: text, pValue: number, label: text }, ['groupA', 'groupB']),
    32
  )
});
export const MCP_TOOL_SCHEMAS = {
  'tuyan.validate_svg': closed({ svg: text }, ['svg']),
  'tuyan.compile_dsl': closed(
    { figureStyle, engine: enumeration('graphviz', 'mermaid', 'smiles', 'elk-json'), content: text },
    ['engine', 'content']
  ),
  'tuyan.compile_topology': closed(
    {
      figureStyle,
      nodes: list(node, 160),
      edges: list(edge, 200),
      groups: list(group, 80),
      layout: closed({ direction: enumeration('RIGHT', 'DOWN') })
    },
    ['nodes', 'edges']
  ),
  'tuyan.render_plot': closed(
    {
      figureTypeId: text,
      data,
      figureData: data,
      journalSelection,
      journalId: text,
      projectFontFamily: text,
      options: publicationOptions,
      exportFormats: list(enumeration('svg', 'png', 'pdf', 'eps'), 4)
    },
    ['figureTypeId']
  ),
  'tuyan.preflight_figure': closed({
    ...inline,
    journalSelection,
    checkMode: enumeration('stage', 'production-target'),
    journalId: text,
    widthMm: number,
    stage: text,
    purpose: text,
    contentType: text,
    rasterKind: text,
    autoFix: closed({ scaleMinFontPt: number, minStrokePt: number, whiteBackground: flag })
  }),
  'tuyan.export_figure': closed(
    {
      ...inline,
      format: enumeration('svg', 'png', 'pdf', 'eps', 'tiff', 'pptx'),
      journalSelection,
      journalId: text,
      preserveNativePixels: flag,
      widthMm: number,
      heightMm: number,
      stretch: flag,
      dpi: enumeration(300, 600),
      background: enumeration('transparent', 'white'),
      slideLayout: enumeration('fit', '4:3', '16:9')
    },
    ['format']
  )
};
function matches(s, v) {
  if (s.anyOf) return s.anyOf.some(choice => matches(choice, v));
  if (s.enum) return s.enum.includes(v);
  if (s.type === 'array')
    return Array.isArray(v) && v.length <= s.maxItems && v.every((e) => matches(s.items, e));
  if (s.type === 'object') {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    if (!s.properties) return true;
    return (
      s.required.every((k) => Object.hasOwn(v, k)) &&
      Object.entries(v).every(([k, e]) => Object.hasOwn(s.properties, k) && matches(s.properties[k], e))
    );
  }
  if (s.type === 'string') return typeof v === 'string' && v.length >= (s.minLength || 0);
  if (s.type === 'number') return Number.isFinite(v);
  return typeof v === 'boolean';
}
export function validateMcpTool(name, args) {
  if (name === 'tuyan.compile_dsl' && args?.engine === 'tikz') throw Error(TIKZ_UNAVAILABLE);
  if (!Object.hasOwn(MCP_TOOL_SCHEMAS, name) || !matches(MCP_TOOL_SCHEMAS[name], args))
    throw Error('Invalid scientific tool arguments');
}
