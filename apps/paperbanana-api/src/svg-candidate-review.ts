import { numericReviewContract } from '../../../packages/api/src/numeric-review.js'

// Programmatic DSL renderers and native vectors have separate validation
// contracts. A model-authored SVG uses the same evidence gate on both paths.
export function svgCandidateReview(body: Record<string, any>, engine: string) {
  const localQualityChecks =
    body.generationPath === 'model-v1' || (body.generationPath === 'smart-v2' && engine === 'llm-svg')
  const numeric = localQualityChecks ? numericReviewContract(body) : undefined
  return {
    localQualityChecks,
    numeric,
    evidence: numeric ? { numericReviewRequired: true, numericReviewContract: numeric } : {}
  }
}
