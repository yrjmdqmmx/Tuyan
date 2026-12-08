// Grid thumbnails for the Web reference library. The gallery shows these small
// WebP files first and only fetches the original PNG for the large preview.
// Rebuild: node scripts/figures/build-reference-previews.mjs
// Verify:  node scripts/figures/build-reference-previews.mjs --check
// Run the rebuild after adding, replacing or removing any
// apps/web/public/reference-library/*.png file.
import fs from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

export const REFERENCE_SOURCE_DIR = path.join(root, 'apps/web/public/reference-library')
export const REFERENCE_PREVIEW_DIR = path.join(REFERENCE_SOURCE_DIR, 'previews')
export const PREVIEW_WIDTH = 480
export const PREVIEW_QUALITY = 80
const PREVIEW_EFFORT = 6
const SAFE_BASENAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u

let sharpModule = null

// sharp is a devDependency of apps/web; the API package is a fallback so the
// script also works in installs that filtered the web workspace out.
export function loadSharp() {
  if (sharpModule) return sharpModule
  for (const anchor of ['apps/web/package.json', 'apps/paperbanana-api/package.json', 'package.json']) {
    try {
      sharpModule = createRequire(path.join(root, anchor))('sharp')
      return sharpModule
    } catch (error) {
      if (error?.code !== 'MODULE_NOT_FOUND') throw error
    }
  }
  throw new Error('sharp is not installed. Run `pnpm install --frozen-lockfile` first.')
}

const listFiles = (dir, extension) => fs.existsSync(dir)
  ? fs.readdirSync(dir, {withFileTypes: true}).filter((entry) => entry.isFile() && entry.name.endsWith(extension)).map((entry) => entry.name.slice(0, -extension.length)).sort()
  : []

export function expectedPreviewSize({width, height}) {
  const targetWidth = Math.min(PREVIEW_WIDTH, width)
  return {width: targetWidth, height: Math.max(1, Math.round(height * targetWidth / width))}
}

function assertSafeBasename(name) {
  if (!SAFE_BASENAME.test(name)) throw new Error(`Unsupported reference image file name: ${name}.png`)
}

export async function buildReferencePreviews({sourceDir = REFERENCE_SOURCE_DIR, outputDir = REFERENCE_PREVIEW_DIR} = {}) {
  const sharp = loadSharp()
  const sources = listFiles(sourceDir, '.png')
  sources.forEach(assertSafeBasename)
  fs.mkdirSync(outputDir, {recursive: true})
  const results = []
  for (const name of sources) {
    const sourcePath = path.join(sourceDir, `${name}.png`)
    const outputPath = path.join(outputDir, `${name}.webp`)
    const info = await sharp(sourcePath)
      .resize({width: PREVIEW_WIDTH, fit: 'inside', withoutEnlargement: true})
      .webp({quality: PREVIEW_QUALITY, effort: PREVIEW_EFFORT})
      .toFile(outputPath)
    results.push({name, sourceBytes: fs.statSync(sourcePath).size, previewBytes: info.size, width: info.width, height: info.height})
  }
  const keep = new Set(sources)
  const removed = listFiles(outputDir, '.webp').filter((name) => !keep.has(name))
  removed.forEach((name) => fs.rmSync(path.join(outputDir, `${name}.webp`)))
  return {results, removed}
}

export async function checkReferencePreviews({sourceDir = REFERENCE_SOURCE_DIR, outputDir = REFERENCE_PREVIEW_DIR} = {}) {
  const sharp = loadSharp()
  const sources = listFiles(sourceDir, '.png')
  const previews = new Set(listFiles(outputDir, '.webp'))
  const problems = []
  if (!sources.length) problems.push(`No reference PNG files found in ${path.relative(root, sourceDir) || sourceDir}`)
  for (const name of sources) {
    if (!SAFE_BASENAME.test(name)) { problems.push(`${name}.png: unsupported file name`); continue }
    if (!previews.has(name)) { problems.push(`${name}.png: missing previews/${name}.webp`); continue }
    const [source, preview] = await Promise.all([
      sharp(path.join(sourceDir, `${name}.png`)).metadata(),
      sharp(path.join(outputDir, `${name}.webp`)).metadata().catch((error) => ({error})),
    ])
    if (preview.error || preview.format !== 'webp') { problems.push(`previews/${name}.webp: not a decodable WebP image`); continue }
    // Dimensions follow the source, so a replaced PNG with another shape
    // cannot keep a stale thumbnail unnoticed.
    const expected = expectedPreviewSize(source)
    if (preview.width !== expected.width || Math.abs(preview.height - expected.height) > 1) {
      problems.push(`previews/${name}.webp: ${preview.width}x${preview.height}, expected ${expected.width}x${expected.height} from ${source.width}x${source.height} source; rebuild previews`)
    }
  }
  const expectedNames = new Set(sources)
  for (const name of previews) {
    if (!expectedNames.has(name)) problems.push(`previews/${name}.webp: orphan preview without ${name}.png`)
  }
  const unexpected = fs.existsSync(outputDir)
    ? fs.readdirSync(outputDir).filter((entry) => !entry.endsWith('.webp') && !entry.startsWith('.'))
    : []
  unexpected.forEach((entry) => problems.push(`previews/${entry}: unexpected file`))
  return {checked: sources.length, problems}
}

async function main(argv) {
  const relativeOutput = path.relative(root, REFERENCE_PREVIEW_DIR)
  if (argv.includes('--check')) {
    const {checked, problems} = await checkReferencePreviews()
    if (problems.length) {
      console.error(`Reference previews are out of date (${problems.length} problem${problems.length === 1 ? '' : 's'}):`)
      problems.forEach((problem) => console.error(`  - ${problem}`))
      console.error('Run `node scripts/figures/build-reference-previews.mjs` to rebuild.')
      process.exitCode = 1
      return
    }
    console.log(`Reference previews OK: ${checked} PNG files have matching WebP thumbnails in ${relativeOutput}.`)
    return
  }
  const {results, removed} = await buildReferencePreviews()
  const sourceBytes = results.reduce((sum, item) => sum + item.sourceBytes, 0)
  const previewBytes = results.reduce((sum, item) => sum + item.previewBytes, 0)
  console.log(`Built ${results.length} WebP thumbnails in ${relativeOutput} (${(sourceBytes / 1048576).toFixed(1)} MiB PNG -> ${(previewBytes / 1048576).toFixed(2)} MiB WebP).`)
  if (removed.length) console.log(`Removed ${removed.length} orphan thumbnail(s): ${removed.join(', ')}`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error?.stack || error)
    process.exitCode = 1
  })
}
