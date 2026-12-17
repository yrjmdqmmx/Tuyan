import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const style = html => html.match(/<style>([\s\S]*?)<\/style>/u)?.[1] ?? ''

// Retired palettes from before the Tuyan Warm Paper tokens.
const LEGACY_COLORS = /#(?:f5f1e8|2f5668|191b1f|6b716f|f5f6f3|202721|526158|315e4d|234c3c|648b79|dce2dc|fbfdf7|2e7d4f|e2ebe2|5b6b5f|1f2a22|eef4ee|8a6d1a)\b/iu
const pages = {
  '404': '../404.html',
  about: '../public/about.html',
  privacy: '../public/privacy-policy.html',
  terms: '../public/terms-of-service.html',
}

test('public static pages use the Tuyan Warm Paper palette and forest-green primary', () => {
  for (const [name, path] of Object.entries(pages)) {
    const css = style(read(path))
    assert.ok(css, `${name} keeps an inline stylesheet`)
    assert.doesNotMatch(css, LEGACY_COLORS, `${name} still uses a retired color`)
    assert.match(css, /#f3f2ee/iu, `${name} uses the Tuyan paper background`)
    assert.match(css, /#315f51/iu, `${name} uses the Tuyan forest-green accent`)
  }
})

test('404 keeps the leaderboard fallback hooks and its script before the body', () => {
  const html = read(pages['404'])
  const fallback = html.indexOf("classList.add('leaderboard-fallback-route')")
  assert.ok(fallback > 0 && fallback < html.indexOf('<body>'))
  for (const hook of ['data-app-home', 'data-generic-not-found', 'data-leaderboard-loading']) assert.match(html, new RegExp(hook, 'u'))
  assert.match(style(html), /\.leaderboard-fallback-route \[data-generic-not-found\]\{display:none\}/u)
  assert.match(style(html), /\.leaderboard-fallback-route \[data-leaderboard-loading\]\{display:grid\}/u)
  assert.match(html, /<a href="\/" data-app-home>返回图研Tuyan工作台<\/a>/u)
})

test('about keeps its SEO tags, legal links and both filing numbers', () => {
  const html = read(pages.about)
  for (const tag of ['rel="canonical" href="https://tuyansci.cn/about.html"', 'property="og:title"', 'property="og:description"', 'property="og:url"', 'name="description"']) {
    assert.ok(html.includes(tag), `about.html keeps ${tag}`)
  }
  assert.match(html, /浙ICP备2026071869号-3/u)
  const page = new window.DOMParser().parseFromString(html, 'text/html')
  const psb = page.querySelector('footer a[href="https://beian.miit.gov.cn/"] + a')
  assert.equal(psb.getAttribute('href'), 'https://beian.mps.gov.cn/#/query/webSearch?code=33021202004615')
  assert.equal(psb.textContent.trim(), '浙公网安备33021202004615号')
  assert.equal(psb.querySelector('img[alt=""]').getAttribute('src'), '/mps-beian.png')
  assert.match(html, /href="https:\/\/tuyansci\.cn\/privacy-policy\.html"/u)
  assert.match(html, /href="https:\/\/tuyansci\.cn\/terms-of-service\.html"/u)
})

test('legal pages gain a home bar but keep dates, operator, email and client names', () => {
  for (const name of ['privacy', 'terms']) {
    const html = read(pages[name])
    const bar = html.indexOf('<header class="site-bar">')
    assert.ok(bar > html.indexOf('<body>') && bar < html.indexOf('<div class="wrap">'), `${name} bar sits above the document`)
    assert.match(html, /<a class="site-home" href="\/">返回工作台<\/a>/u)
    assert.match(html, /生效日期 \/ Effective Date:<\/strong> <span class="ph">2026-08-19<\/span>/u)
    assert.match(html, /运营方 \/ Operator:<\/strong> <span class="ph">赵鼎熠 \/ Zhao Dingyi<\/span>/u)
    assert.match(html, /联系邮箱 \/ Contact Email:<\/strong> <span class="ph">zhaodingyi@yixingretail\.cn<\/span>/u)
    assert.match(style(html), /\.note\s*\{[\s\S]*?background: var\(--note-bg\)/u)
    assert.match(style(html), /--note-bg: #fff3d2;/u)
  }
  const privacy = read(pages.privacy)
  assert.match(privacy, /最近更新 \/ Last Updated:<\/strong> <span class="ph">2026-10-31<\/span>/u)
  assert.match(privacy, /可通过 Web 使用/u)
  assert.match(privacy, /available on the Web/u)
})
