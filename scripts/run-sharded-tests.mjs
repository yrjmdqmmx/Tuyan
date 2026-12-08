// Keep Node's package working directory and preload flags for every selected test.
import { spawnSync } from 'node:child_process'
import { globSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'

export function parseShard(value) {
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value)
  if (!match) throw new Error('Expected --shard I/N with 1 <= I <= N')
  const index = Number(match[1])
  const total = Number(match[2])
  if (!Number.isSafeInteger(total) || index > total) throw new Error('Invalid shard index or total')
  return { index, total }
}

// Same file shapes as Node 24's default test discovery (with type stripping).
const extensions = '{js,mjs,cjs,ts,mts,cts}'
const defaultPattern = `**/{test,test/**/*,test-*,*[._-]test}.${extensions}`
const exclude = path => path.split(sep).includes('node_modules')

export function collectTests(inputs, cwd = '.') {
  const files = new Set()
  for (const input of inputs) {
    const literal = resolve(cwd, input)
    const matches = statSync(literal, { throwIfNoEntry: false }) ? [input] : globSync(input, { cwd, exclude })
    if (!matches.length) throw new Error('No match for ' + input)
    for (const match of matches) {
      const path = resolve(cwd, match)
      if (statSync(path).isDirectory()) {
        const pattern = relative(cwd, path).split(sep).includes('test') ? `**/*.${extensions}` : defaultPattern
        for (const file of globSync(pattern, { cwd: path, exclude })) {
          const child = join(path, file)
          if (statSync(child).isFile()) files.add(relative(cwd, child))
        }
      } else {
        files.add(relative(cwd, path))
      }
    }
  }
  if (!files.size) throw new Error('No test files found')
  return [...files].sort()
}

export function selectShard(files, { index, total }, cwd = '.') {
  const ranked = files.map(file => ({ file, size: statSync(resolve(cwd, file)).size }))
    .sort((a, b) => b.size - a.size || (a.file < b.file ? -1 : 1))
  const buckets = Array.from({ length: Math.min(total, files.length) }, () => ({ size: 0, files: [] }))
  for (const { file, size } of ranked) {
    const lightest = buckets.reduce((a, b) => a.size <= b.size ? a : b)
    lightest.files.push(file)
    lightest.size += Math.max(1, size)
  }
  return buckets[index - 1]?.files.sort() ?? []
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    options: { shard: { type: 'string' }, import: { type: 'string', multiple: true, default: [] } },
    allowPositionals: true,
  })
  const shard = parseShard(values.shard)
  const all = collectTests(positionals)
  const files = selectShard(all, shard)
  console.log('Shard %s: %d of %d test files', values.shard, files.length, all.length)
  for (const file of files) console.log(file)
  if (files.length) {
    const result = spawnSync(process.execPath, [
      ...values.import.flatMap(module => ['--import', module]),
      '--test', '--test-concurrency=2', ...files,
    ], { stdio: 'inherit' })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  }
}
