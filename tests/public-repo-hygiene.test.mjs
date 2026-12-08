import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function trackedFiles(prefixes) {
  const output = execFileSync('git', ['ls-files', '--', ...prefixes], {
    cwd: repoRoot,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return output.split('\n').filter(Boolean)
}

function isPrivateOrDocIpv4(ip) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true
  const [a, b] = parts
  if (a === 10 || a === 127 || a === 0) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 192 && b === 0 && parts[2] === 2) return true
  if (a === 198 && b === 51 && parts[2] === 100) return true
  if (a === 203 && b === 0 && parts[2] === 113) return true
  return false
}

const TEXT_EXT = /\.(?:[cm]?js|[cm]?ts|jsx|tsx|py|sh|ya?ml|json|conf|md|html|css|wxml|wxss)$/i
const ACTIVE_PREFIXES = ['.github/workflows', 'deploy/hangzhou', 'apps', 'packages', 'scripts']
const LOCAL_PATH_RE = /(?:\/Users\/[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\[A-Za-z0-9._-]+\\)/
const ROOT_PUBLIC_SSH_RE = /\broot@([0-9]{1,3}(?:\.[0-9]{1,3}){3})\b/g

test('active repository code, scripts, and workflows contain no local home paths or hardcoded public root SSH targets', () => {
  const violations = []
  for (const rel of trackedFiles(ACTIVE_PREFIXES)) {
    if (!TEXT_EXT.test(rel)) continue
    // Historical test fixtures / generated test files under apps/*/tests may assert path-sanitization behavior.
    if (/(?:^|\/)tests?\//.test(rel) || /\.test\.[cm]?[jt]sx?$/.test(rel)) continue
    const text = readFileSync(path.join(repoRoot, rel), 'utf8')
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      if (LOCAL_PATH_RE.test(line)) {
        violations.push(`${rel}:${i + 1}: hardcoded local user path`)
      }
      for (const match of line.matchAll(ROOT_PUBLIC_SSH_RE)) {
        if (!isPrivateOrDocIpv4(match[1])) {
          violations.push(`${rel}:${i + 1}: hardcoded public root SSH target`)
        }
      }
    }
  }
  assert.deepEqual(violations, [], `Public repository hygiene violations:\n${violations.join('\n')}`)
})
