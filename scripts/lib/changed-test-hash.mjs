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

// Changes to the reviewed files through the December 28 Web-only catalog update. Stored apart
// from the reporting script because the ledger covers that script itself.
export const postReviewDigest = '71b07b6e8467215546fe44df576c352aa94b2abc790de134fe1b14fee64840ba'
