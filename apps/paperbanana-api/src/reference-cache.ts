import { CURATED_REFERENCES } from '../../../packages/figure-taxonomy/src/library.js'

// Only trusted library metadata is cached. Upload bytes, IDs, and live reports
// stay task-local. The caller checks current rights and freezes the actual bytes.
const library = new Map(CURATED_REFERENCES.map(row => [row.id, row] as const))
function observation(row: typeof CURATED_REFERENCES[number]) {
  return {
    content: `Style reference ${row.id} (${row.figureTypeId}): ${row.summary}`,
    layout: `${row.id}: ${row.layout}, density: ${row.density}`,
    suggestions: row.designLessons.map((text: string) => `${row.id}: ${text}`),
    uncertainties: [`${row.id}: Curated metadata only. Labels and connections were not transcribed. Do not transfer: ${row.doNotTransfer.join(' ')}`],
  }
}
const cache = new Map<string, ReturnType<typeof observation>>()
export async function referenceReport<T>(references: { id: string; source?: string }[], images: T[],
  assist: boolean, live: (images: T[]) => Promise<string>) {
  if (!assist || references.length !== images.length) return live(images)
  const cards = [], pending: T[] = []
  for (const [index, ref] of references.entries()) {
    const row = ref.source === 'journal-curated' && library.get(ref.id)
    if (!row) { pending.push(images[index]); continue }
    const card = cache.get(row.id) ?? observation(row)
    cache.set(row.id, card)
    cards.push(card)
  }
  if (!cards.length) return live(images)
  const report = JSON.stringify({
    content: cards.map(c => c.content).join('\n'), layout: cards.map(c => c.layout).join('\n'),
    actual_text: [], connections: [], problems: [],
    suggestions: cards.flatMap(c => c.suggestions), uncertainties: cards.flatMap(c => c.uncertainties),
  })
  if (!pending.length) return report
  const uploaded = await live(pending)
  if (!uploaded.trim()) throw new Error('参考图片观察报告为空，未开始候选生成。')
  return uploaded + '\n' + report
}
