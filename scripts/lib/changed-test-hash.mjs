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

// Changes to the reviewed files through the December 31 Web-only catalog update. Stored apart
// from the reporting script because the ledger covers that script itself.
export const postReviewDigest = 'e453a099b493fcf6559a6c3d28f95f5b52494da22f6f4f74f305338effd9c23f'
