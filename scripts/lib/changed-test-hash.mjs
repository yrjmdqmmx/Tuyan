import { createHash } from 'node:crypto'

// Length-delimited blob bytes, not diff formatting or abbreviated object IDs.
export function changedTestHash(before, after) {
  const hash = createHash('sha256')
  for (const content of [before, after]) {
    const bytes = Buffer.from(content)
    hash.update(String(bytes.length) + ':').update(bytes)
  }
  return hash.digest('hex')
}

// Changes to the reviewed files through the December 21 Web-only catalog update. Stored apart
// from the reporting script because the ledger covers that script itself.
export const postReviewDigest = 'bc9a44a2511906dba2cc073d461e0f5f85f315396fb1bc031f106d3c69c66515'
