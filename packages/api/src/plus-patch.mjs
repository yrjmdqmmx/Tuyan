// Server-side validation shared by managed admission, Core replay and BYOK.
// The operation fingerprint includes the original SVG, preview and all context.
const invalid = () => { throw Object.assign(Error('PLUS_PATCH_INVALID_INPUT'), {code:'PLUS_PATCH_INVALID_INPUT',status:400}); };
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.trim() && value.length <= 200;
export const PATCH_INPUT_FIELDS = ['svg','targetIds','instruction','previewPngBase64','neighborSummaries'];
export const PATCH_PRICING_VERSION = 'plus-20261231-v7';
export const PATCH_PRICING_VERSIONS = Object.freeze(['plus-20261211-v4', 'plus-20261214-v5', 'plus-20261225-v6', 'plus-cn-20261225-v7', 'plus-cn-20261231-v8', PATCH_PRICING_VERSION]);
export const isPatchPricingVersion = version => PATCH_PRICING_VERSIONS.includes(version);

/** Only transport the checked result. In particular never echo credentials,
 * raw provider responses, task input or billing evidence into result caches. */
export function patchOutput(value) {
  const {svg,mode,patchedIds,appliedOps,summary,warnings} = value;
  if (typeof svg !== 'string' || !svg.trim() || Buffer.byteLength(svg)>5*1024*1024 ||
      !['operations','replacements'].includes(mode) || !Array.isArray(patchedIds) ||
      !patchedIds.every(id) || patchedIds.length>32 || typeof summary !== 'string' || summary.length>4000 ||
      (mode === 'operations' && (!Number.isSafeInteger(appliedOps) || appliedOps<1 || appliedOps>64))) return null;
  return {svg,mode,patchedIds,summary,...(mode==='operations'?{appliedOps}:{}),
    ...(Array.isArray(warnings)?{warnings:warnings.filter(w=>typeof w==='string').slice(0,64)}:{})};
}

function neighbor(value) {
  if (!plain(value) || !id(value.id) || !plain(value.bbox) ||
      Object.keys(value).some(k => !['id','bbox','tag','text'].includes(k)) ||
      Object.keys(value.bbox).some(k => !['x','y','width','height'].includes(k))) invalid();
  const {x,y,width,height} = value.bbox;
  if (![x,y,width,height].every(n => Number.isFinite(n) && Math.abs(n) <= 100000) || width < 0 || height < 0) invalid();
  const item = {id:value.id,bbox:{x,y,width,height}};
  if (value.tag !== undefined) {
    if (typeof value.tag !== 'string' || !/^[a-zA-Z]{1,20}$/.test(value.tag)) invalid();
    item.tag = value.tag;
  }
  if (value.text !== undefined) {
    if (typeof value.text !== 'string' || value.text.length > 256) invalid();
    item.text = value.text;
  }
  return item;
}

export function plusPatchRequest(value) {
  if (!plain(value) || Object.hasOwn(value,'operations')) invalid();
  const {svg,targetIds,instruction,previewPngBase64,neighborSummaries} = value;
  if (typeof svg !== 'string' || !svg.trim() || Buffer.byteLength(svg) > 5*1024*1024 ||
      !Array.isArray(targetIds) || !targetIds.length || targetIds.length > 32 ||
      !targetIds.every(id) || new Set(targetIds).size !== targetIds.length ||
      typeof instruction !== 'string' || !instruction.trim() || instruction.length > 4000) invalid();
  const out = {svg,targetIds,instruction};
  if (previewPngBase64 !== undefined) {
    if (typeof previewPngBase64 !== 'string' || previewPngBase64.length > 2796204) invalid();
    const bytes = Buffer.from(previewPngBase64,'base64');
    if (bytes.length < 45 || bytes.length > 2*1024*1024 || bytes.toString('base64') !== previewPngBase64 ||
        bytes.subarray(0,16).toString('hex') !== '89504e470d0a1a0a0000000d49484452' ||
        ![bytes.readUInt32BE(16),bytes.readUInt32BE(20)].every(n => n > 0 && n <= 1024)) invalid();
    out.previewPngBase64 = previewPngBase64;
  }
  if (neighborSummaries !== undefined) {
    if (!Array.isArray(neighborSummaries) || neighborSummaries.length > 64) invalid();
    out.neighborSummaries = neighborSummaries.map(neighbor);
  }
  return out;
}
