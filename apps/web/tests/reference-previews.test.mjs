import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import ReferenceLibraryPanel from '../src/components/ReferenceLibraryPanel.jsx'
import { referenceThumbnailPath } from '../src/lib/referenceGallery.js'
import { JOURNAL_REFERENCES } from '../../../packages/figure-taxonomy/src/references.js'
import { referenceIsUsable } from '../../../packages/figure-taxonomy/src/index.js'
import {
  PREVIEW_WIDTH,
  buildReferencePreviews,
  checkReferencePreviews,
  loadSharp,
} from '../../../scripts/figures/build-reference-previews.mjs'

const script = fileURLToPath(new URL('../../../scripts/figures/build-reference-previews.mjs', import.meta.url))
const publicDir = fileURLToPath(new URL('../public', import.meta.url))

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

test('committed reference thumbnails pass the --check gate', () => {
  const output = execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' })
  assert.match(output, /Reference previews OK: \d+ PNG files/u)
})

test('every usable gallery reference has a bundled WebP thumbnail', () => {
  const usable = JOURNAL_REFERENCES.filter((reference) => referenceIsUsable(reference) && reference.localPreviewUrl)
  assert.ok(usable.length > 6)
  for (const reference of usable) {
    const thumbnail = referenceThumbnailPath(reference.localPreviewUrl)
    assert.ok(thumbnail, `${reference.id} uses a bundled PNG path`)
    assert.ok(fs.existsSync(path.join(publicDir, thumbnail)), `${reference.id} thumbnail ${thumbnail}`)
  }
})

test('build makes downscaled WebP twins and check flags missing, orphan and stale thumbnails', async () => {
  const sharp = loadSharp()
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reference-previews-'))
  const outputDir = path.join(sourceDir, 'previews')
  const png = (width, height) => sharp({ create: { width, height, channels: 3, background: '#3f8170' } }).png().toBuffer()
  try {
    fs.writeFileSync(path.join(sourceDir, 'wide.g001.png'), await png(1200, 600))
    fs.writeFileSync(path.join(sourceDir, 'small.g002.png'), await png(320, 200))
    fs.mkdirSync(outputDir)
    fs.writeFileSync(path.join(outputDir, 'gone.g003.webp'), 'stale')

    const { results, removed } = await buildReferencePreviews({ sourceDir, outputDir })
    assert.deepEqual(removed, ['gone.g003'])
    assert.deepEqual(results.map(({ name, width, height }) => [name, width, height]), [['small.g002', 320, 200], ['wide.g001', PREVIEW_WIDTH, 240]])
    assert.equal((await sharp(path.join(outputDir, 'wide.g001.webp')).metadata()).format, 'webp')
    assert.deepEqual(await checkReferencePreviews({ sourceDir, outputDir }), { checked: 2, problems: [] })

    fs.writeFileSync(path.join(sourceDir, 'wide.g001.png'), await png(600, 1200))
    fs.rmSync(path.join(outputDir, 'small.g002.webp'))
    fs.writeFileSync(path.join(outputDir, 'orphan.g004.webp'), 'stale')
    const { problems } = await checkReferencePreviews({ sourceDir, outputDir })
    assert.equal(problems.length, 3)
    assert.match(problems.join('\n'), /small\.g002\.png: missing previews\/small\.g002\.webp/u)
    assert.match(problems.join('\n'), /wide\.g001\.webp: 480x240, expected 480x960/u)
    assert.match(problems.join('\n'), /orphan\.g004\.webp: orphan preview/u)
  } finally {
    fs.rmSync(sourceDir, { recursive: true, force: true })
  }
})

test('gallery grid loads the WebP thumbnail, falls back to the original, and previews the full image', () => {
  const requests = []
  const references = [
    { id: 'journal_pbio.1002128.g001', titleZh: '本地参考', shortIntroZh: '本地介绍', detailZh: '本地详情', title: 'Local', summary: 'Local', visualCategory: '流程图', researchDomain: '通用', keywords: [], localPreviewUrl: '/reference-library/pbio.1002128.g001.png', imageUrl: 'https://cdn.example.test/pbio.1002128.g001.png' },
    { id: 'remote-only', titleZh: '远程参考', shortIntroZh: '远程介绍', detailZh: '远程详情', title: 'Remote', summary: 'Remote', visualCategory: '流程图', researchDomain: '通用', keywords: [], imageUrl: 'https://cdn.example.test/remote.png' },
  ]
  render(React.createElement(ReferenceLibraryPanel, {
    references,
    selectedIds: [],
    pageInfo: { page: 1, pageSize: 12, totalItems: 2, totalPages: 1, facets: { visualCategories: [], researchDomains: [] } },
    isLoading: false,
    error: '',
    onToggle() {},
    onClear() {},
    onRequest: (request) => requests.push(request.page),
  }))
  fireEvent.click(screen.getByRole('button', { name: /打开参考图库/ }))

  const cardImage = (title) => screen.getByRole('button', { name: `预览 ${title} 大图` }).querySelector('img')
  const local = cardImage('本地参考')
  assert.equal(local.getAttribute('src'), '/reference-library/previews/pbio.1002128.g001.webp')
  assert.equal(local.getAttribute('loading'), 'lazy')
  assert.equal(local.getAttribute('decoding'), 'async')
  assert.equal(local.getAttribute('alt'), '本地参考')
  assert.equal(cardImage('远程参考').getAttribute('src'), 'https://cdn.example.test/remote.png')

  fireEvent.error(local)
  assert.equal(cardImage('本地参考').getAttribute('src'), '/reference-library/pbio.1002128.g001.png', 'broken thumbnail falls back to the original')
  fireEvent.error(cardImage('本地参考'))
  fireEvent.click(screen.getByRole('button', { name: /图片加载失败，重试/ }))
  assert.deepEqual(requests, [1])
  assert.equal(cardImage('本地参考').getAttribute('src'), '/reference-library/previews/pbio.1002128.g001.webp', 'retry tries the thumbnail again')

  fireEvent.click(screen.getByRole('button', { name: '预览 本地参考 大图' }))
  const preview = document.querySelector('.image-preview-dialog img')
  assert.ok(screen.getByText('本地详情'))
  assert.equal(preview.getAttribute('src'), '/reference-library/pbio.1002128.g001.png', 'large preview requests the original PNG')
})
