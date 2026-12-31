import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash } from 'node:crypto'
import type { CandidateProgress } from '../../../packages/types/src/workflow.js'

type FirstRender = { png: Buffer | string; svg?: string }
type Publish = (render: FirstRender) => Promise<void>
const publishers = new AsyncLocalStorage<Publish | undefined>()

// Each candidate owns exactly one publisher. Child panels must never replace
// the parent composition, and concurrent renders must not share a slot.
export function withDraft<T>(publish: Publish | undefined, run: () => T) {
  return publishers.run(publish, run)
}
export async function publishDraft(render: FirstRender, panel: unknown) {
  if (!panel) await publishers.getStore()?.(render)
}

export const fileHash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

export function draftPublisher(
  format: string | undefined,
  save: (content: string, mime: string, encoding: 'base64'|'utf8') => Promise<NonNullable<CandidateProgress['draft']>>,
  commit: (draft: NonNullable<CandidateProgress['draft']>) => Promise<unknown>,
): Publish {
  return async ({png, svg}) => {
    if (format === 'svg' && !svg) return
    const draft = format === 'svg' && svg
      ? await save(svg, 'image/svg+xml', 'utf8')
      : await save(typeof png === 'string' ? png : png.toString('base64'), 'image/png', 'base64')
    await commit(draft)
  }
}
