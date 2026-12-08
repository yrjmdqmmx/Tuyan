import assert from 'node:assert/strict'
import test, { afterEach } from 'node:test'
import fs from 'node:fs'
import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AppLocaleProvider, TranslatedRegion, useAppLocale } from './BenchmarkLocale.jsx'
import { APP_LANGUAGE_KEY, benchmarkText, hasLocaleMessages, loadLocaleMessages } from './benchmarkLocale.js'
import LanguageSwitch from './LanguageSwitch.jsx'
import zhOverrides from '../i18n/zh-CN.overrides.json'

// Runs in its own process, so the English dictionaries start unloaded.
afterEach(() => { cleanup(); window.localStorage.clear() })
const h = React.createElement
const flush = () => act(() => new Promise(resolve => setTimeout(resolve, 0)))
function Label() { const { t } = useAppLocale(); return h('p', null, t('排行榜')) }

test('Chinese pages never download the English dictionaries', async () => {
  assert.equal(hasLocaleMessages('zh-CN'), true)
  assert.equal(hasLocaleMessages('en'), false)
  // Before the dictionaries arrive, English text falls back to the source.
  assert.equal(benchmarkText('en', '排行榜'), '排行榜')
  render(h(AppLocaleProvider, null, h(Label)))
  await flush()
  assert.ok(screen.getByText('排行榜'))
  assert.equal(hasLocaleMessages('en'), false)
})

test('a Chinese-only shell keeps its text while a translated region follows the saved English preference', async () => {
  window.localStorage.setItem(APP_LANGUAGE_KEY, 'en')
  render(h(AppLocaleProvider, { translated: false }, h('header', null, h(Label)), h(TranslatedRegion, null, h('main', null, h(Label), h(LanguageSwitch)))))
  assert.equal(document.documentElement.lang, 'zh-CN')
  assert.equal(await screen.findByText('Leaderboard'), screen.getByRole('main').querySelector('p'))
  assert.equal(screen.getByRole('banner').textContent, '排行榜')
  fireEvent.click(screen.getByRole('button', { name: '切换到中文' }))
  assert.equal(screen.getByRole('main').querySelector('p').textContent, '排行榜')
  assert.equal(window.localStorage.getItem(APP_LANGUAGE_KEY), 'zh-CN')
})

test('switching to English loads the dictionaries once and the Chinese overrides match their sources', async () => {
  await loadLocaleMessages('en')
  assert.equal(hasLocaleMessages('en'), true)
  const dictionaries = ['./benchmarkMessages.json', './benchmarkPriceMessages.json', '../i18n/workbench.en.json', '../i18n/changelog.en.json']
    .map(path => JSON.parse(fs.readFileSync(new URL(path, import.meta.url), 'utf8')))
  const expected = {}
  for (const messages of dictionaries) for (const [key, entry] of Object.entries(messages)) {
    if (!Object.hasOwn(expected, key) && entry && typeof entry === 'object' && typeof entry['zh-CN'] === 'string') expected[key] = entry['zh-CN']
  }
  // Only first-found entries count, matching the English lookup order.
  for (const key of Object.keys(expected)) if (dictionaries.find(messages => Object.hasOwn(messages, key))[key]?.['zh-CN'] === undefined) delete expected[key]
  assert.deepEqual(zhOverrides, expected)
  for (const [key, value] of Object.entries(zhOverrides)) assert.equal(benchmarkText('zh-CN', key), value)
})
