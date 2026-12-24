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

const companyZh = '宁波拓扑学科技有限公司'
const companyEn = 'Ningbo Topology Technology Co., Ltd'
const email = 'dingyi@tuyansci.cn'

test('about shows the company and email and keeps its SEO tags, legal links and both filings', () => {
  const html = read(pages.about)
  for (const tag of ['rel="canonical" href="https://tuyansci.cn/about.html"', 'property="og:title"', 'property="og:description"', 'property="og:url"', 'name="description"']) {
    assert.ok(html.includes(tag), `about.html keeps ${tag}`)
  }
  const page = new window.DOMParser().parseFromString(html, 'text/html')
  assert.equal(page.querySelector('footer .attribution').textContent, `© 2026 ${companyZh} · ${companyEn}`)
  assert.equal(page.querySelector(`footer a[href="mailto:${email}"]`).textContent, email)
  assert.equal(page.querySelector('footer a[href="https://beian.miit.gov.cn/"]').textContent, '浙ICP备2026071869号-3')
  const psb = page.querySelector('footer a[href="https://beian.miit.gov.cn/"] + a')
  assert.equal(psb.getAttribute('href'), 'https://beian.mps.gov.cn/#/query/webSearch?code=33020302002351')
  assert.equal(psb.textContent.trim(), '浙公网安备33020302002351号')
  assert.equal(psb.querySelector('img[alt=""]').getAttribute('src'), '/mps-beian.png')
  assert.match(html, /href="https:\/\/tuyansci\.cn\/privacy-policy\.html"/u)
  assert.match(html, /href="https:\/\/tuyansci\.cn\/terms-of-service\.html"/u)
})

test('legal pages identify the company and its contact details in both languages', () => {
  for (const name of ['privacy', 'terms']) {
    const html = read(pages[name])
    const bar = html.indexOf('<header class="site-bar">')
    assert.ok(bar > html.indexOf('<body>') && bar < html.indexOf('<div class="wrap">'), `${name} bar sits above the document`)
    assert.match(html, /<a class="site-home" href="\/">返回工作台<\/a>/u)
    assert.doesNotMatch(html, /yixingretail|赵鼎熠|Zhao Dingyi|Ningbo Topology Technology Co\., Ltd\./iu)
    const page = new window.DOMParser().parseFromString(html, 'text/html')
    assert.deepEqual(Array.from(page.querySelectorAll('.meta p'), p => p.textContent.trim()), [
      '生效日期 / Effective Date: 2026-08-19',
      '最近更新 / Last Updated: 2026-12-24',
      `运营方 / Operator: ${companyZh} / ${companyEn}`,
      `联系邮箱 / Contact Email: ${email}`,
      '官方网站 / Website: https://tuyansci.cn/',
    ], name)
    const items = Array.from(page.querySelectorAll('li'), li => li.textContent.trim())
    for (const contact of [`运营方：${companyZh}`, `Operator: ${companyEn}`, `邮箱：${email}`, `Email: ${email}`]) {
      assert.ok(items.includes(contact), `${name} lists ${contact}`)
    }
    if (name === 'terms') {
      assert.ok(page.body.textContent.includes(`您与 ${companyZh}（`))
      assert.ok(page.body.textContent.includes(`between you and ${companyEn} (`))
    }
    assert.match(style(html), /\.note\s*\{[\s\S]*?background: var\(--note-bg\)/u)
    assert.match(style(html), /--note-bg: #fff3d2;/u)
  }
  const privacy = read(pages.privacy)
  assert.match(privacy, /可通过 Web 使用/u)
  assert.match(privacy, /available on the Web/u)
})
