import test from 'node:test'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { join, matchesGlob } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dockerLayout, checkDockerBundles } from './check-docker-bundles.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
function excludedFromContext(context) {
  const patterns = readFileSync(join(context, '.dockerignore'), 'utf8').split(/\r?\n/)
    .map(line => line.trim().replace(/\/$/, '')).filter(line => line && !line.startsWith('#'))
  assert.ok(patterns.every(pattern => !pattern.startsWith('!')), 'Update tests for negated Docker patterns')
  return relative => {
    const parts = relative.split('/')
    return parts.some((_, i) => patterns.some(pattern => matchesGlob(parts.slice(0, i + 1).join('/'), pattern)))
  }
}

test('all stages retain their COPY inputs in each service build context', () => {
  for (const app of ['auth-gateway', 'paperbanana-api', 'benchmark-worker', 'plot-worker', 'ecosystem-worker']) {
    const service = join(root, 'apps', app)
    const context = ['plot-worker', 'ecosystem-worker'].includes(app) ? service : root
    const excluded = excludedFromContext(context)
    const stages = readFileSync(join(service, 'Dockerfile'), 'utf8').split(/(?=^FROM )/m)
    for (const stage of stages) {
      for (const { sources } of dockerLayout(stage).copies) for (const source of sources) {
        const paths = globSync(source, { cwd: context })
        assert.ok(paths.length, `${app}: missing COPY source ${source}`)
        for (const path of paths) assert.ok(!excluded(path), `${app}: excluded COPY input ${path}`)
      }
    }
  }
})

test('root context drops unrelated files and Core omits TIFFs from runtime layers', () => {
  const excluded = excludedFromContext(root)
  for (const dir of ['docs', 'apps/web', 'apps/plot-worker', 'apps/ecosystem-worker', 'config', 'deploy', 'scripts', 'skills', 'tests']) {
    assert.ok(excluded(`${dir}/nested/file`), dir)
  }
  const references = 'apps/paperbanana-api/assets/reference-library'
  assert.ok(!excluded(`${references}/figure.png`))
  assert.ok(excluded(`${references}/figure.tif`))
  const runtime = readFileSync(join(root, 'apps/paperbanana-api/Dockerfile'), 'utf8').split(' AS runtime\n')[1]
  const copies = runtime.match(/^COPY .+$/gm)
  for (const copy of copies) {
    const pattern = / --exclude=(\S+)/.exec(copy)?.[1]
    assert.ok(pattern && matchesGlob('figure.tif', pattern) && matchesGlob('nested/figure.TIF', pattern), copy)
    assert.ok(!matchesGlob('nested/figure.png', pattern), copy)
  }
})
test('Docker COPY destinations follow WORKDIR, multiple sources, flags and stage boundaries', () => {
  const layout = dockerLayout('FROM node AS build\nWORKDIR /workspace\nCOPY a b ./rules/\nWORKDIR apps/core\nCOPY --chown=node:node src ./src\nRUN pnpm --filter @paperbanana/core build\nFROM node\nCOPY ignored /app')
  assert.deepEqual(layout.copies, [{ sources: ['a', 'b'], destination: '/workspace/rules', directory: true }, { sources: ['src'], destination: '/workspace/apps/core/src', directory: false }])
  assert.deepEqual(layout.builds, ['@paperbanana/core'])
})
test('Core, benchmark worker and Gateway imports resolve using only actual Docker COPY layouts', () => {
  const results = checkDockerBundles()
  assert.equal(results.length, 3)
  assert.deepEqual(results.map(row => row.builds.reduce((n, build) => n + build.bundles, 0)), [6, 18, 1])
})
