import { setSiteTranslator } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import zhOverrides from '../i18n/zh-CN.overrides.json'

export const BENCHMARK_LANGUAGE_KEY = 'tuyan.benchmark.language.v1'
export const APP_LANGUAGE_KEY = 'tuyan.language.v1'
export const normalizeBenchmarkLocale = value => value === 'en' ? 'en' : 'zh-CN'

// Chinese is the source text, so the default locale never downloads the
// English dictionaries. They load once, in lookup order, when English is used.
let english = null
let englishRequest = null
const loadEnglish = () => Promise.all([
  ...(globalSite ? [import('../i18n/global.en.json')] : []),
  import('./benchmarkMessages.json'),
  import('./benchmarkPriceMessages.json'),
  import('../i18n/workbench.en.json'),
  import('../i18n/changelog.en.json'),
]).then(modules => {
  english = modules.map(module => module.default)
  if (globalSite) setSiteTranslator(key => benchmarkText('en', key))
  return english
})

export const hasLocaleMessages = locale => normalizeBenchmarkLocale(locale) !== 'en' || english !== null
export function loadLocaleMessages(locale) {
  if (hasLocaleMessages(locale)) return Promise.resolve()
  englishRequest ??= loadEnglish().catch(error => { englishRequest = null; throw error })
  return englishRequest.then(() => {})
}

function englishEntry(key) {
  for (const messages of english || []) if (Object.hasOwn(messages, key)) return messages[key]
  return undefined
}

export function benchmarkText(locale, key, values = {}) {
  // Only UI text is translated. React nodes, numbers and missing optional labels keep their identity.
  if (typeof key !== 'string') return key
  let text = key
  if (locale === 'en') {
    // Before the dictionary arrives the Chinese source stays visible.
    const entry = englishEntry(key)
    text = typeof entry === 'string' ? entry : entry?.en || key
  } else if (Object.hasOwn(zhOverrides, key)) text = zhOverrides[key]
  return String(text).replace(/\{(\w+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match)
}
export function readBenchmarkLocale() {
  if (globalSite) return 'en'
  try {
    const storage = globalThis.window?.localStorage
    return normalizeBenchmarkLocale(storage?.getItem(APP_LANGUAGE_KEY) ?? storage?.getItem(BENCHMARK_LANGUAGE_KEY))
  } catch { return 'zh-CN' }
}
