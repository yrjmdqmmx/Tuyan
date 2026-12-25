import { globalSite } from '../lib/siteEdition.js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { APP_LANGUAGE_KEY, BENCHMARK_LANGUAGE_KEY, benchmarkText, hasLocaleMessages, loadLocaleMessages, normalizeBenchmarkLocale, readBenchmarkLocale } from './benchmarkLocale.js'

const defaultLocale = { locale: 'zh-CN', preference: 'zh-CN', t: (key, values) => benchmarkText('zh-CN', key, values), setLocale: () => {} }
const BenchmarkLocaleContext = createContext(defaultLocale)
export const useBenchmarkLocale = () => useContext(BenchmarkLocaleContext)
export const useAppLocale = useBenchmarkLocale

// Re-renders once the dictionaries for `locale` have arrived.
function useLocaleMessages(locale) {
  const [, setLoaded] = useState(0)
  useEffect(() => {
    if (hasLocaleMessages(locale)) return undefined
    let live = true
    loadLocaleMessages(locale).then(() => { if (live) setLoaded(count => count + 1) }, () => {})
    return () => { live = false }
  }, [locale])
  return hasLocaleMessages(locale)
}

/**
 * `translated={false}` keeps an only partly translated shell in Chinese while
 * still storing the visitor's preference for fully translated regions.
 */
export function BenchmarkLocaleProvider({ children, title, translated = true }) {
  const parent = useContext(BenchmarkLocaleContext)
  // Legacy page wrappers share the app provider instead of creating a second preference.
  return parent !== defaultLocale ? children : <LocaleState title={title} translated={translated}>{children}</LocaleState>
}

export const AppLocaleProvider = BenchmarkLocaleProvider

function LocaleState({ children, title, translated }) {
  const [preference, updatePreference] = useState(readBenchmarkLocale)
  const setLocale = useCallback(next => {
    const value = normalizeBenchmarkLocale(next)
    updatePreference(value)
    try {
      window.localStorage.setItem(APP_LANGUAGE_KEY, value)
      window.localStorage.setItem(BENCHMARK_LANGUAGE_KEY, value)
    } catch { /* Storage may be disabled; keep the in-page preference. */ }
  }, [])
  const locale = globalSite ? 'en' : translated ? preference : 'zh-CN'
  const ready = useLocaleMessages(locale)
  useEffect(() => {
    document.documentElement.lang = locale
    if (title) document.title = benchmarkText(locale, title)
  }, [locale, title, ready])
  useEffect(() => {
    const sync = event => {
      if ([APP_LANGUAGE_KEY, BENCHMARK_LANGUAGE_KEY, null].includes(event.key)) updatePreference(readBenchmarkLocale())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  const value = useMemo(() => ({ locale, preference, setLocale, t: (key, values) => benchmarkText(locale, key, values) }), [locale, preference, setLocale, ready])
  return <BenchmarkLocaleContext.Provider value={value}>{children}</BenchmarkLocaleContext.Provider>
}

/** Text for a fully translated page: follows the saved preference when `active`. */
export function usePreferredLocale(active = true) {
  const parent = useContext(BenchmarkLocaleContext)
  const locale = active ? parent.preference : parent.locale
  const ready = useLocaleMessages(locale)
  return useMemo(() => locale === parent.locale ? parent
    : { ...parent, locale, t: (key, values) => benchmarkText(locale, key, values) }, [parent, locale, ready])
}

/** A fully translated region inside a Chinese-only shell. */
export function TranslatedRegion({ children }) {
  const value = usePreferredLocale(true)
  return <BenchmarkLocaleContext.Provider value={value}>{children}</BenchmarkLocaleContext.Provider>
}

export function BenchmarkLanguageSwitch() {
  const { locale, setLocale } = useBenchmarkLocale()
  return <div data-benchmark-language className="bench-language-switch" role="group" aria-label="中文 / English">
    <button type="button" lang="zh-CN" aria-pressed={locale === 'zh-CN'} onClick={() => setLocale('zh-CN')}>中文</button>
    <button type="button" lang="en" aria-pressed={locale === 'en'} onClick={() => setLocale('en')}>English</button>
  </div>
}
