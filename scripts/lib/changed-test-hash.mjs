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

// Changes to the reviewed files as of the Web-only transition. Stored apart
// from the reporting script because the ledger covers that script itself.
export const postReviewDigest = '9d759de30a63191be9546ff0899b6d82029abe2a2510133f5b778a6b1210fbc0'
