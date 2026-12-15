// Frozen only for encrypted Plus snapshots created before the publication
// prompt version existed. Provider step ids include the complete prompt bytes.
// Changing these strings on resume can cause a completed call to be repeated.
export function historicalManagedSvg(body: Record<string, any>) {
  return Boolean(
    body.plusBilling &&
    body.outputFormat === 'svg' &&
    body.generationPath === 'model-v1' &&
    !body.svgPromptVersion
  )
}
export const HISTORICAL_SVG_CONSTRAINTS =
  'The final SVG uses a strict static renderer: use static vector geometry and ordinary arrows; supported linear/radial gradients are allowed, including gradients observed in source materials. Do not infer that static geometry requires solid fills. Do not propose or emit shadows, filter/feDropShadow, mask, pattern, clipPath, any overall opacity attribute/style (including on individual leaf shapes), blending, embedded images, HTML or external assets, including unused definitions. For leaf shapes use fill-opacity/stroke-opacity if transparency is needed; never emit opacity. These constraints override any incompatible styling in plans or references. Use Noto Sans CJK SC / Noto Sans / Noto Sans Math with regular weight and normal style; preserve the required labels and relationships.'
export const HISTORICAL_SVG_SYSTEM_RULE =
  'Hard renderer contract: no shadows of any kind; never output <filter>, <feDropShadow>, <mask>, <pattern>, <clipPath> or filter=, even inside unused defs. If the supplied plan suggests these effects, replace that styling with flat fills and strokes. Use Noto Sans CJK SC / Noto Sans / Noto Sans Math, regular weight and normal style.'
