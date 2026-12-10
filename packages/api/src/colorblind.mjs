// Machado, Oliveira & Fernandes (2009), severity 1.0, DOI 10.1109/TVCG.2009.113.
// SVG uses these row-major matrices with color-interpolation-filters="linearRGB".
const matrix = (r, g, b) => Object.freeze([...r, 0, 0, ...g, 0, 0, ...b, 0, 0, 0, 0, 0, 1, 0]);
const luminance = [0.2126, 0.7152, 0.0722];
export const COLORBLIND_MODES = Object.freeze([
  'normal',
  'protanopia',
  'deuteranopia',
  'tritanopia',
  'achromatopsia'
]);
export const COLORBLIND_MATRICES = Object.freeze({
  normal: matrix([1, 0, 0], [0, 1, 0], [0, 0, 1]),
  protanopia: matrix(
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998]
  ),
  deuteranopia: matrix(
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881]
  ),
  tritanopia: matrix(
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039]
  ),
  achromatopsia: matrix(luminance, luminance, luminance)
});
function linearRgb(rgb) {
  if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((c) => Number.isFinite(c) && c >= 0 && c <= 255))
    throw TypeError('Expected three sRGB channels (0–255)');
  return rgb.map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
}
function encoded(v) {
  v = Math.max(0, Math.min(1, v));
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
}
function fromHex(hex) {
  if (typeof hex !== 'string' || !/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex))
    throw TypeError('Expected #RGB or #RRGGBB');
  const digits = hex.length === 4 ? [...hex.slice(1)].map((c) => c + c).join('') : hex.slice(1);
  return digits.match(/../g).map((c) => parseInt(c, 16));
}
const toHex = (rgb) => '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join('');
export function simulateRgb(rgb, mode) {
  if (!Object.hasOwn(COLORBLIND_MATRICES, mode)) throw TypeError('Unknown color vision mode');
  const [r, g, b] = linearRgb(rgb),
    m = COLORBLIND_MATRICES[mode];
  return [0, 5, 10].map((i) => encoded(r * m[i] + g * m[i + 1] + b * m[i + 2]));
}
export const simulateHex = (hex, mode) => toHex(simulateRgb(fromHex(hex), mode));
function lab(rgb) {
  const [r, g, b] = linearRgb(rgb);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  ];
}
const distance = (a, b) => Math.min(100, 100 * Math.hypot(...a.map((v, i) => v - b[i])));
export const oklabDeltaE = (a, b) => distance(lab(a), lab(b));
export function auditPaletteColorblind(hexColors) {
  const samples = new Map();
  const modes = ['deuteranopia', 'protanopia', 'tritanopia'];
  for (const hex of hexColors) {
    const rgb = fromHex(hex),
      key = toHex(rgb);
    if (samples.has(key)) continue;
    const normal = lab(rgb);
    if (normal[0] < 0.15 || normal[0] > 0.95 || Math.hypot(normal[1], normal[2]) < 0.045) continue;
    samples.set(key, { key, normal, sim: modes.map((mode) => lab(simulateRgb(rgb, mode))) });
    if (samples.size === 32) break;
  }
  const colors = [...samples.values()],
    confusablePairs = [];
  let severePairs = 0,
    redGreenCollapse = false;
  for (const [i, a] of colors.entries())
    for (const b of colors.slice(i + 1)) {
      const normalDeltaE = distance(a.normal, b.normal);
      if (normalDeltaE < 22) continue;
      let collapsed = false;
      for (const [j, cvd] of modes.entries()) {
        const simulatedDeltaE = distance(a.sim[j], b.sim[j]);
        if (simulatedDeltaE >= 14) continue;
        confusablePairs.push({ a: a.key, b: b.key, cvd, normalDeltaE, simulatedDeltaE });
        if (simulatedDeltaE < 10) {
          collapsed = true;
          if (cvd !== 'tritanopia') redGreenCollapse = true;
        }
      }
      if (collapsed) severePairs++;
    }
  const status = redGreenCollapse || severePairs >= 2 ? 'fail' : confusablePairs.length ? 'warn' : 'pass';
  return { status, sampledColors: [...samples.keys()], confusablePairs, recommendedPalette: 'okabe_ito' };
}
