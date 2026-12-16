import { createHmac } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { canonicalHash, type V3Case, type V3Plot, type V3Finding } from '@paperbanana/benchmark-core'
type Pair = [number, number]
export type V3Primitives = {
  bars: Pair[][]
  lines: Pair[][]
  points: Pair[]
  segments: Pair[][]
  texts: [string, number, number][]
  x: [number, string][]
  y: [number, string][]
  xlabel: string
  ylabel: string
  xlim: Pair
  ylim: Pair
  scale: string[]
}
type Render = { marks: V3Primitives; png: string }
const near = (a: number, b: number) => Math.abs(a - b) < 1e-5
function same(p: Pair, q: Pair) {
  return near(p[0], q[0]) && near(p[1], q[1])
}
export function checkV3Plot(p: V3Plot, m: V3Primitives) {
  const hr = p.kind === 'forest',
    numeric = hr ? m.x : m.y,
    categories = hr ? m.y : m.x
  const ordered = [...categories].filter(([, s]) => !!s).sort((a, b) => a[0] - b[0])
  const labels = ordered.length === p.labels.length && ordered.every((t, i) => t[1] === p.labels[i])
  const ticks =
    (hr ? m.xlabel : m.ylabel) === p.axis &&
    m.scale.every((s) => s === 'linear') &&
    p.ticks.every((t) => numeric.some(([v, s]) => near(t, v) && s.trim() && near(t, Number(s.replace('−', '-')))))
  const lim = (hr ? m.xlim : m.ylim).toSorted((a, b) => a - b)
  const span = lim[1] - lim[0]
  const values =
    labels &&
    p.values.every(
      (v, i) =>
        v >= lim[0] - 1e-6 &&
        v <= lim[1] + 1e-6 &&
        m.texts.some(
          ([s, x, y]) =>
            s.trim() &&
            near(Number(s), v) &&
            Math.abs((hr ? y : x) - ordered[i][0]) < 0.46 &&
            Math.abs((hr ? x : y) - v) < span * 0.25
        )
    )
  const expected: Pair[] = ordered.map(([pos], i) => (hr ? [p.values[i], pos] : [pos, p.values[i]]))
  const vertical = m.lines.filter(
    (l) => l.length === 2 && l.every(([x]) => near(x, 1)) && Math.abs(l[0][1] - l[1][1]) >= p.labels.length - 1
  )
  const nonVertical = m.lines.filter((l) => !vertical.includes(l))
  const isZeroBaseline = (l: Pair[]) => l.length === 2 && near(l[0][1], 0) && near(l[1][1], 0)
  const barNonBaselineLines = p.kind === 'bar' ? m.lines.filter((l) => !isZeroBaseline(l)) : m.lines
  const isHorizSeg = (s: Pair[]) => s.length === 2 && near(s[0][1], s[1][1]) && !near(s[0][0], s[1][0])
  const isCiEndCap = (s: Pair[]) => {
    if (!hr || s.length !== 2 || !near(s[0][0], s[1][0])) return false
    const spanY = Math.abs(s[0][1] - s[1][1])
    if (spanY <= 1e-6 || spanY > 0.35) return false
    const midY = (s[0][1] + s[1][1]) / 2
    const x = s[0][0]
    return ordered.some(
      ([y], i) => near(midY, y) && (near(x, p.low![i]) || near(x, p.high![i]))
    )
  }
  const hrLineSegments = hr ? nonVertical.filter((l) => isHorizSeg(l) || isCiEndCap(l)) : []
  const hrPointLines = hr ? nonVertical.filter((l) => !isHorizSeg(l) && !isCiEndCap(l)) : nonVertical
  const hrAllSegments = hr ? [...m.segments, ...hrLineSegments] : []
  const hrCiBars = hrAllSegments.filter(isHorizSeg)
  const hrUnknownSegments = hrAllSegments.filter((s) => !isHorizSeg(s) && !isCiEndCap(s))
  const normSeg = (s: Pair[]): [Pair, Pair] => (s[0][0] <= s[1][0] ? [s[0], s[1]] : [s[1], s[0]])
  const marks =
    p.kind === 'bar'
      ? m.bars.map((b) => b[1])
      : p.kind === 'scatter'
        ? m.points
        : hr
          ? [...m.points, ...hrPointLines.flat()]
          : m.lines.flat()
  const exclusive =
    (p.kind === 'bar' || !m.bars.length) &&
    (hr || p.kind === 'line' || !barNonBaselineLines.length) &&
    (hr || p.kind === 'scatter' || !m.points.length) &&
    (hr || !m.segments.length) &&
    (!hr || (ordered.every(([y], i) => near(y, i)) && !hrUnknownSegments.length))
  const positions =
    labels &&
    exclusive &&
    marks.length === expected.length &&
    expected.every((p, i) => same(p, marks[i])) &&
    (p.kind !== 'bar' || m.bars.every((b) => near(b[0][1], 0))) &&
    (p.kind !== 'line' || m.lines.length === 1)
  const intervals =
    !hr ||
    (vertical.length === 1 &&
      !hrUnknownSegments.length &&
      hrCiBars.length === expected.length &&
      ordered.every(([y], i) =>
        hrCiBars.some((raw) => {
          const seg = normSeg(raw)
          return same(seg[0], [p.low![i], y]) && same(seg[1], [p.high![i], y])
        })
      ))
  return { labels, ticks, values, positions, intervals }
}
export function perturbV3(plot: V3Plot, secret: string) {
  if (secret.length < 16) throw Error('V3_PERTURBATION_SEED_REQUIRED')
  const bytes = createHmac('sha256', secret).update(canonicalHash(plot)).digest()
  const hidden = structuredClone(plot)
  hidden.values = plot.values.map((v, i) => {
    const step = plot.kind === 'forest' ? 0.01 : 1
    const delta = (1 + (bytes[i % 32] % 4)) * step * (bytes[i % 32] % 2 ? 1 : -1)
    if (hidden.low && hidden.high) {
      hidden.low[i] = Number((hidden.low[i] + delta).toFixed(4))
      hidden.high[i] = Number((hidden.high[i] + delta).toFixed(4))
    }
    return Number((v + delta).toFixed(4))
  })
  return hidden
}
function sandbox(source: string, data: V3Plot): Render {
  const script = readFileSync(new URL('./v3-plot.py', import.meta.url), 'utf8')
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'v3-plot-')))
  try {
    const python = process.env.TUYAN_V3_SANDBOX_PYTHON
    const local = process.platform === 'darwin' && python
    const image = process.env.TUYAN_V3_PLOT_IMAGE
    if (!local && (!image || !/^[a-z0-9][a-z0-9.:_/@-]+$/.test(image))) throw Error('V3_PLOT_SANDBOX_REQUIRED')
    const base = ['-I', '-B', '-c', script]
    const env = {
      PATH: '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin',
      HOME: dir,
      MPLCONFIGDIR: dir,
      TMPDIR: dir,
      OPENBLAS_NUM_THREADS: '1',
    }
    let args: string[]
    if (local) {
      const exe = realpathSync(python)
      const profile = `(version 1)(deny default)(import "system.sb")(deny network*)
   (allow process-exec (literal ${JSON.stringify(exe)})(literal ${JSON.stringify(join(dirname(dirname(exe)), 'Resources/Python.app/Contents/MacOS/Python'))}))
   (allow sysctl-read file-read-metadata)
   (allow file-read* file-map-executable (subpath "/System")(subpath "/usr")(subpath "/opt/homebrew")(subpath "/Library/Fonts")(subpath "/Library/Frameworks/Python.framework")
    (subpath "/private/etc")(subpath "/private/var/db/timezone")(subpath "/dev")
    (subpath ${JSON.stringify(dirname(dirname(python)))})(subpath ${JSON.stringify(dirname(dirname(exe)))}))
   (allow file-read* file-write* (subpath ${JSON.stringify(dir)})(literal "/dev/null"))`
      args = ['-p', profile, python, ...base]
    } else
      args = [
        'run',
        '--rm',
        '--pull=never',
        '--network=none',
        '--read-only',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges',
        '--pids-limit=32',
        '--user=10001:10001',
        '--memory=768m',
        '--cpus=1',
        '--tmpfs=/tmp:rw,noexec,nosuid,size=64m',
        '-e',
        'MPLCONFIGDIR=/tmp',
        '-e',
        'OPENBLAS_NUM_THREADS=1',
        '--entrypoint=python',
        '-i',
        image!,
        ...base,
      ]
    const result = spawnSync(local ? '/usr/bin/sandbox-exec' : 'docker', args, {
      cwd: dir,
      env,
      input: JSON.stringify({ data, source }),
      timeout: 30000,
      maxBuffer: 16000000,
      killSignal: 'SIGKILL',
    })
    if (result.error && (result.error as NodeJS.ErrnoException).code === 'ETIMEDOUT')
      throw Error('V3_DRAW_TIMEOUT')
    if (
      result.error ||
      [125, 126, 127].includes(result.status ?? 0) ||
      result.stderr?.toString().includes('ModuleNotFoundError')
    )
      throw Error('V3_PLOT_SANDBOX_UNAVAILABLE')
    if (result.status !== 0) throw Error('V3_DRAW_FAILED')
    return JSON.parse(result.stdout.toString())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
export function evaluateV3Plot(task: V3Case, source: string, secret: string) {
  const data = task.plot!,
    hidden = perturbV3(data, secret)
  const normal = sandbox(source, data),
    second = sandbox(source, hidden)
  const facts = { public: checkV3Plot(data, normal.marks), perturbed: checkV3Plot(hidden, second.marks) }
  const findings: V3Finding[] = []
  const details = (dataset: string, name: string) => {
    const p = dataset === 'public' ? data : hidden
    if (name === 'intervals') return 'reference x=1.0; intervals ' + JSON.stringify([p.low, p.high])
    if (name === 'ticks') return p.axis + ' ' + JSON.stringify(p.ticks)
    if (name === 'labels') return JSON.stringify(p.labels)
    return p.labels.map((n, i) => n + '=' + p.values[i]).join(', ')
  }
  for (const [dataset, checks] of Object.entries(facts))
    for (const [name, ok] of Object.entries(checks)) {
      if (!ok)
        findings.push({
          code: 'quantitative_formula_error',
          anchor: dataset + '-' + name,
          evidence: `${task.id} ${dataset} ${name} disagree with expected ${details(dataset, name)}`,
        })
    }
  return {
    png: Buffer.from(normal.png, 'base64'),
    objective: { score: findings.length ? 0 : 10, findings, facts },
  }
}
