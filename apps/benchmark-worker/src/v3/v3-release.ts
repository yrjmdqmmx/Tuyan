import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import sharp from 'sharp'
import {
  canonicalHash,
  v3ProfileId,
  v3TrackIncludes,
  V3_TRACKS,
  v3Diagnostics,
  scoreV3,
  sealV3,
  verifyV3Release,
  type V3Lifecycle,
  type V3Board,
  type V3Sample,
} from '@paperbanana/benchmark-core'
import { atomic, save, sha, type V3Entry } from './v3-runner.js'
import { checkV3Review, type V3Ballots } from './v3-blind-review.js'

export async function buildV3Release(
  dir: string,
  entries: V3Entry[],
  ballots: V3Ballots,
  options: {
    commitments: Record<string, string>
    seed: string
    reviewProjectCostUsd: number | null
    lifecycles?: Record<string, V3Lifecycle>
  }
) {
  const out = join(dir, 'public')
  mkdirSync(join(out, 'evidence'), { recursive: true, mode: 0o700 })
  const samples: V3Sample[] = [],
    boards: V3Board[] = [],
    lifecycles: Record<string, V3Lifecycle> = {}
  const escalations = []
  for (const { job, objective, png, elapsedMs, charges } of entries) {
    const { model, task, repeat } = job,
      profileId = v3ProfileId(model)
    if (
      task.visibility === 'private_holdout' &&
      (!task.commitmentHash || task.commitmentHash !== options.commitments[task.id])
    )
      throw Error('V3_COMMITMENT_DRIFT')
    lifecycles[profileId] = options.lifecycles?.[profileId] ?? model.lifecycle
    const reviews = ballots[job.id]
    for (const review of reviews) checkV3Review(review, task)
    const result = scoreV3(task, objective, reviews)
    if (result.reviewEscalations.length)
      escalations.push({
        jobId: job.id,
        findings: result.reviewEscalations.map((f) => ({
          ...f,
          reviewerId: reviews.find((r) => r.findings.includes(f))?.reviewerId,
        })),
      })
    let imageHash = null
    if (png && !repeat && task.visibility === 'public') {
      const publicPng = await sharp(png)
        .resize(1000, 800, { fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer()
      imageHash = sha(publicPng)
      atomic(join(out, 'evidence', imageHash + '.png'), publicPng)
    }
    samples.push({
      profileId,
      caseId: task.id,
      repeat,
      usable: result.usable,
      score: result.score,
      objectiveScore: result.objectiveScore,
      visualScore: result.visualScore,
      scores: result.scores,
      redLines: [...new Set(result.findings.map((f) => f.code))],
      reviewEscalations: result.reviewEscalations.length,
      elapsedMs,
      charges,
      imageHash,
    })
  }
  for (const track of V3_TRACKS)
    for (const lane of ['2K-standard', '1K-economy', 'text-code'] as const) {
      const set = entries.filter(
        ({ job }) =>
          !job.repeat &&
          job.model.tierLane === lane &&
          job.model.tracks.includes(track) &&
          v3TrackIncludes(track, job.task.kind)
      )
      if (!set.length) continue
      boards.push({
        lane,
        track,
        diagnostics: v3Diagnostics(
          track,
          set.map(({ job, objective }) => ({
            profileId: v3ProfileId(job.model),
            provider: job.model.family === 'Claude' ? 'anthropic' : job.model.route.provider,
            task: job.task,
            objective,
            reviews: ballots[job.id],
          }))
        ),
      })
    }
  const release = verifyV3Release(
    sealV3({
      samples,
      boards,
      lifecycles,
      commitments: options.commitments,
      perturbationHash: sha(options.seed),
      reviewHash: canonicalHash({ ballots, inputs: entries.map((e) => [e.job.id, e.answerHash, e.objective]) }),
      reviewProjectCostUsd: options.reviewProjectCostUsd,
    })
  )
  save(join(dir, 'reviewEscalations.json'), escalations)
  save(join(out, 'v3-release.json'), release)
  return release
}
