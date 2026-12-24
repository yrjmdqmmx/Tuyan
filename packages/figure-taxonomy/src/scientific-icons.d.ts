export const SCIENTIFIC_ICON_PATHS: Readonly<Record<string, string>>
export const SCIENTIFIC_ICON_IDS: readonly string[]
export type ScientificIcon = Readonly<{
  id: string
  nameZh: string
  nameEn: string
  category: string
  tagsZh: readonly string[]
  tagsEn: readonly string[]
  source: string
  license: 'Apache-2.0' | 'MIT' | 'CC0-1.0'
  attribution: string
  viewBox: string
  svgBody: string
}>
export const SCIENTIFIC_ICONS: readonly ScientificIcon[]
