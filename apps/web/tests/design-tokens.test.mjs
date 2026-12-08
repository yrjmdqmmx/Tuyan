import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { breakpoints, colors, fontSizes, media, motion, radii, semanticColors, shadows, workspaceColors, zIndex } from '../../../packages/design-tokens/src/index.ts'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const kebab = key => key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`).replace(/(\D)(\d)/g, '$1-$2')
const declarations = (css, selector) => Object.fromEntries([...css.slice(css.indexOf(selector)).match(/\{([^}]*)\}/)[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]))
const cssFiles = dir => readdirSync(new URL(dir, import.meta.url), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.css')).map(entry => `${entry.parentPath}/${entry.name}`)
const tokens = declarations(read('../../../packages/design-tokens/src/tokens.css'), ':root')
// Resolves `var(--tuyan-*)` against the shared sheet; only the token sheet may hold literals.
const resolve = value => value.replace(/^var\((--tuyan-[\w-]+)\)$/u, (_, name) => tokens[name] ?? `<undefined ${name}>`)

const luminance = hex => {
  const channels = hex.replace('#', '').match(/../g).map(pair => parseInt(pair, 16) / 255)
  const [r, g, b] = channels.map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05) }

test('shared tokens.css mirrors the TypeScript tokens and is the first global stylesheet', () => {
  for (const [key, value] of Object.entries(colors)) assert.equal(tokens[`--tuyan-${kebab(key)}`], value, key)
  for (const [key, value] of Object.entries(semanticColors)) assert.equal(tokens[`--tuyan-${kebab(key)}`], value, key)
  for (const [key, value] of Object.entries(workspaceColors)) assert.equal(tokens[`--tuyan-workspace-${kebab(key)}`], value, key)
  for (const [key, value] of Object.entries(radii)) assert.equal(tokens[`--tuyan-radius-${key}`], value, key)
  for (const [key, value] of Object.entries(fontSizes)) assert.equal(tokens[`--tuyan-text-${key}`], value, key)
  for (const [key, value] of Object.entries(shadows)) assert.equal(tokens[`--tuyan-shadow-${key}`], value, key)
  for (const [key, value] of Object.entries(zIndex)) assert.equal(tokens[`--tuyan-z-${key}`], String(value), key)
  assert.equal(tokens['--tuyan-ease'], motion.ease)
  assert.equal(tokens['--tuyan-duration-fast'], motion.durationFast)
  assert.equal(tokens['--tuyan-duration-base'], motion.durationBase)
  assert.match(read('../src/appStyles.js'), /^(?:\/\/.*\n)*import '\.\.\/\.\.\/\.\.\/packages\/design-tokens\/src\/tokens\.css';/u)
})

test('the mini program palette contract keeps its original keys', () => {
  assert.deepEqual(Object.keys(colors), ['paper', 'paperSoft', 'surface', 'surfaceMuted', 'ink', 'inkSoft', 'muted', 'muted2', 'hairline', 'hairlineStrong', 'accent', 'accentSoft', 'accentWash', 'sage', 'blueSlate', 'danger'])
  assert.deepEqual(radii.panel, '14px')
  assert.deepEqual(radii.control, '9px')
})

test('Web palettes alias the shared tokens instead of repeating values', () => {
  const root = declarations(read('../src/styles.css'), ':root {')
  for (const [key, value] of Object.entries(colors)) {
    assert.equal(root[`--${kebab(key)}`], `var(--tuyan-${kebab(key)})`, key)
    assert.equal(resolve(root[`--${kebab(key)}`]), value, key)
  }
  for (const key of ['panel', 'control']) {
    assert.equal(root[`--radius-${key}`], `var(--tuyan-radius-${key})`, key)
    assert.equal(resolve(root[`--radius-${key}`]), radii[key], key)
  }
  const shell = declarations(read('../src/workspace/workspace.css'), '.tw-shell,.tw-dialog')
  for (const [key, value] of Object.entries(workspaceColors)) {
    assert.equal(shell[`--tw-${key}`], `var(--tuyan-workspace-${key})`, key)
    assert.equal(resolve(shell[`--tw-${key}`]), value, key)
  }
})

test('text tokens meet WCAG AA on every paper surface; muted-2 and accent stay decorative', () => {
  const surfaces = [colors.paper, colors.paperSoft, colors.surface, colors.surfaceMuted, '#ffffff', workspaceColors.side, colors.accentWash]
  for (const key of ['inkMuted', 'placeholder', 'accentInk', 'infoInk', 'successInk', 'warningInk', 'dangerHover', 'sageHover', 'sageActive']) {
    for (const surface of surfaces) {
      if (key === 'placeholder' && surface !== '#ffffff' && surface !== colors.surface) continue
      assert.ok(contrast(semanticColors[key], surface) >= 4.5, `${key} on ${surface}: ${contrast(semanticColors[key], surface).toFixed(2)}`)
    }
  }
  for (const [ink, soft] of [['infoInk', 'infoSoft'], ['successInk', 'successSoft'], ['warningInk', 'warningSoft'], ['dangerHover', 'dangerSoft'], ['inkMuted', 'sageSoft'], ['accentInk', 'accentSoft']]) {
    assert.ok(contrast(semanticColors[ink], semanticColors[soft] || colors[soft]) >= 4.5, `${ink} on ${soft}`)
  }
  assert.ok(contrast(colors.danger, semanticColors.dangerSoft) >= 4.5)
  for (const fill of [colors.sage, semanticColors.sageHover, semanticColors.sageActive, colors.danger, semanticColors.dangerHover]) assert.ok(contrast('#ffffff', fill) >= 4.5, fill)
  // The two legacy hues are below AA as text, which is why text moved off them.
  assert.ok(contrast(colors.muted2, colors.paper) < 4.5)
  assert.ok(contrast(colors.accent, '#ffffff') < 4.5)
})

test('no stylesheet sets text in the decorative muted-2 or accent hues', () => {
  const textColor = /(?:^|[;{\s])color\s*:\s*var\(--(?:tuyan-)?(?:muted-2|accent)(?:,[^)]*)?\)/u
  // Icons inherit `currentColor`; a rule whose every selector ends at an svg is decoration.
  const iconOnly = selector => selector.split(',').every(part => /(?:^|[\s>])(?:svg|\.lucide[\w-]*)$/u.test(part.trim()))
  for (const file of cssFiles('../src/')) {
    const source = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//gu, '')
    for (const [, selector, body] of source.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
      if (textColor.test(body) && !iconOnly(selector)) assert.fail(`${file}: ${selector.trim()} { ${body.trim()} }`)
    }
  }
})

test('one compact breakpoint: stylesheets and scripts agree on 767/768', () => {
  assert.deepEqual(breakpoints, { compactMax: 767, wideMin: 768 })
  assert.equal(media.compact, '(max-width: 767px)')
  for (const file of cssFiles('../src/')) {
    const queries = [...readFileSync(file, 'utf8').matchAll(/@media[^{]*/g)].map(([query]) => query)
    for (const query of queries) assert.doesNotMatch(query, /\b(?:max-width\s*:\s*76[0-6]px|min-width\s*:\s*76[1-7]px)/u, `${file}: ${query}`)
  }
  for (const path of ['../src/workspace/TaskWorkspace.jsx', '../src/workspace/useWorkspaceMotion.js', '../src/hooks/useCompactLayout.js', '../src/components/TokenDancePanel.jsx', '../src/components/BenchmarkParetoScatter.jsx']) {
    const source = read(path)
    assert.match(source, /packages\/design-tokens\/src\/index\.ts/u, path)
    assert.doesNotMatch(source, /max-width:\s*76\dpx|innerWidth\s*<=\s*76\d/u, path)
  }
})
