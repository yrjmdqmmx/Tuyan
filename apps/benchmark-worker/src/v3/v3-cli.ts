import { readFileSync, realpathSync, mkdirSync } from 'node:fs'
import { join, resolve, relative, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  V3_MODELS,
  V3_PUBLIC_CASES,
  loadV3Holdouts,
  v3ProfileId,
  type V3Charges,
  type V3Lifecycle,
} from '@paperbanana/benchmark-core'
import { V3Run, load, v3Jobs } from './v3-runner.js'
import { dispatchV3, preflightV3, validateV3Provider } from './v3-providers.js'
import { exportV3Blind, importV3Ballots, readV3Ballots } from './v3-blind-review.js'
import { buildV3Release } from './v3-release.js'

type Plan = {
  models: string[]
  budgetUsd: number
  ceilingsUsd: Record<string, number>
  reviewProjectCostUsd?: number | null
  charges?: Record<string, V3Charges>
  lifecycles?: Record<string, V3Lifecycle>
  batchSize?: number
}
async function main() {
  const [command, folder, ...files] = process.argv.slice(2)
  if (
    !folder ||
    ![
      '--preflight',
      '--run',
      '--evaluate-l0',
      '--export-blind-packs',
      '--import-reviews',
      '--build-release',
    ].includes(command)
  )
    throw Error('V3_USAGE')
  process.umask(0o077)
  const dir = resolve(folder)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const root = fileURLToPath(new URL('../../../../', import.meta.url))
  function external(path: string) {
    const rel = relative(root, realpathSync(path))
    if (!rel.startsWith('../') && !isAbsolute(rel)) throw Error('V3_EXTERNAL_DIRECTORY_REQUIRED')
  }
  external(dir)
  const plan = load<Plan>(join(dir, 'plan.json'))
  const models = plan.models.map((name) => {
    const model = V3_MODELS.find((m) => m.route.provider + '/' + m.route.modelId === name)
    if (!model) throw Error('V3_MODEL')
    return model
  })
  if (command === '--preflight') {
    for (const model of models) {
      let status = 'unverified'
      try {
        status = await preflightV3(model)
      } catch {}
      console.log(JSON.stringify({ route: model.route, profileId: v3ProfileId(model), status }))
    }
    return
  }
  for (const path of [process.env.TUYAN_V3_HOLDOUT_FILE, process.env.TUYAN_V3_COMMITMENTS_FILE, ...files])
    if (path) external(path)
  const holdouts = loadV3Holdouts()
  const seed = readFileSync(join(dir, 'perturbation.seed'), 'utf8').trim()
  if (seed.length < 16) throw Error('V3_SEED')
  const run = new V3Run(dir, v3Jobs(models, [...V3_PUBLIC_CASES, ...holdouts]), plan.budgetUsd, seed)
  if (command === '--run') {
    if (process.env.TUYAN_V3_ALLOW_PAID !== 'yes') throw Error('V3_PAID_DISABLED')
    for (const job of run.jobs) validateV3Provider(job)
    const concurrencyPerProvider = Number(process.env.TUYAN_V3_CONCURRENCY || 2)
    const maxPollRounds = Number(process.env.TUYAN_V3_POLL_ROUNDS || 40)
    const pollIntervalMs = Number(process.env.TUYAN_V3_POLL_MS || 6000)
    const skipFrozenUnknown = process.env.TUYAN_V3_SKIP_UNKNOWN_SLOTS === 'yes'
    const ledger = await run.run(plan.ceilingsUsd, dispatchV3, {
      concurrencyPerProvider,
      maxPollRounds,
      pollIntervalMs,
      skipFrozenUnknown,
      log: (line) => console.error(line),
    })
    const summary: Record<string, number> = {}
    for (const r of Object.values(ledger.records)) summary[r.status] = (summary[r.status] || 0) + 1
    console.log(JSON.stringify(summary))
    return
  }
  if (command === '--evaluate-l0') return run.evaluate()
  const entries = run.entries(plan.charges)
  if (command === '--export-blind-packs') return exportV3Blind(dir, entries, plan.batchSize)
  if (command === '--import-reviews') {
    importV3Ballots(dir, entries, files)
    return
  }
  const release = await buildV3Release(dir, entries, readV3Ballots(dir, entries), {
    seed,
    lifecycles: plan.lifecycles,
    reviewProjectCostUsd: plan.reviewProjectCostUsd ?? null,
    commitments: Object.fromEntries(holdouts.map((t) => [t.id, t.commitmentHash!])),
  })
  console.log(JSON.stringify({ releaseHash: release.releaseHash, samples: release.samples.length }))
}
main().catch((error) => {
  const code = String(error?.message)
  console.error(/^V3_[A-Z0-9_]+$/.test(code) ? code : 'V3_LOCAL_INPUT_OR_RUNTIME_ERROR')
  process.exitCode = 1
})
