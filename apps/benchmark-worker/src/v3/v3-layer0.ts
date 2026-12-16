import type { V3Case, V3Objective } from '@paperbanana/benchmark-core'
import { evaluateV3Image } from './v3-image.js'
import { evaluateV3Vector, V3CycleError } from './v3-vector.js'
import { evaluateV3Plot } from './v3-plot.js'
export type V3Render = { objective: V3Objective; png?: Buffer; svg?: string }
export async function evaluateV3(task: V3Case, answer: Buffer | string, seed = ''): Promise<V3Render> {
  try {
    if (task.kind === 'image_edit' || task.kind === 'image_generation') {
      if (!Buffer.isBuffer(answer)) throw Error('V3_RASTER')
      return await evaluateV3Image(task, answer)
    }
    if (typeof answer !== 'string' || !answer.trim() || answer.length > 120000) throw Error('V3_SOURCE')
    if (task.kind === 'python_plot') return evaluateV3Plot(task, answer, seed)
    return await evaluateV3Vector(task, answer)
  } catch (error) {
    const message = String((error as Error).message)
    if (/V3_(?:PERTURBATION|PLOT_SANDBOX|EDIT_HASH)|FONT_UNAVAILABLE|RUNTIME_UNAVAILABLE|ENOENT/.test(message))
      throw error
    const failure = /^V3_[A-Z_]+$/.test(message) ? message : 'INVALID_OUTPUT'
    return {
      objective: {
        score: 0,
        facts: { failure },
        findings: [
          {
            code: error instanceof V3CycleError ? 'topology_direction_error' : 'execution_or_format_failure',
            anchor: error instanceof V3CycleError ? 'cycle' : 'output',
            evidence:
              task.id + ' ' + task.kind + ' ' + failure + (error instanceof V3CycleError ? ' ' + error.edge : ''),
          },
        ],
      },
    }
  }
}
