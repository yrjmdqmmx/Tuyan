import { globalSite } from '../lib/siteEdition.js';
import english from './scientificTools.en.json' with { type: 'json' };
import { ui } from '../lib/siteText.js';

// Only imported by lazy scientific tools. Interpolate user values after
// translation so captions, research data and model output are never rewritten.
export function sci(source, ...args) {
  if (typeof source !== 'string') return source;
  const key = source.trim();
  const template = globalSite && Object.hasOwn(english, key) ? source.replace(key, () => english[key]) : source;
  return template.replace(/\{(\d+)\}/g, (_, i) => String(args[i]));
}

// Only use for service-owned notices, never manuscript text or figure labels.
// Keep unfamiliar journal checks actionable even on older server versions.
export function reportText(value, fallback = 'Review the source report for details.') {
  if (!globalSite || !value || typeof value !== 'string') return value;
  const reference = /^引用 (#[^\s]+) 尚未完整，继续显示上一版本。$/.exec(value);
  if (reference) return 'Incomplete SVG reference ' + reference[1] + '. The previous version is still visible.';
  const translated = ui(sci(value));
  return /\p{Script=Han}/u.test(translated) ? fallback : translated;
}
