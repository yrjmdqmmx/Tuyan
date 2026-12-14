import type { JournalCheckMode, ResolvedJournalSpecs } from '../../../packages/api/src/journal-specs.js'
import type { JournalRule, JournalSelection } from '../../../packages/api/src/journal-rules.js'
import type { PreflightCheckItem } from '../../../packages/types/src/index.js'
import type { auditVector } from './preflight-vector.js'

type Audit = ReturnType<typeof auditVector>
const familyKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const sans = /^(?:sans-serif|arial(?: narrow)?|helvetica(?: neue)?|verdana|calibri|roboto|inter|segoe ui|苹方|黑体|微软雅黑|.*\bsans(?:\s.*)?)$/i

// Check declared font choices only. The rendered glyphs and embedded fonts
// still require manual review, as recorded by the original source rules.
export function journalVisualChecks(
  checks: PreflightCheckItem[],
  resolved: ResolvedJournalSpecs,
  stage: JournalSelection['stage'],
  mode: JournalCheckMode,
  vector?: Audit
) {
  const { rules, effective: specs } = resolved
  const { font, stroke, panels } = specs
  const stageIds = new Set(resolved.stageRules.map(r => r.id))
  const targetIds = new Set(resolved.productionTarget.map(r => r.id))
  const annotate = (check: PreflightCheckItem, ruleId: string) => {
    if (stage === 'production' || (!targetIds.has(ruleId) && (mode !== 'production-target' || stageIds.has(ruleId)))) return
    check.advisoryInCurrentStage = true
    check.sourceStage = 'production'
    if (mode === 'stage' && check.requirement === 'hard') check.requirement = 'recommendation'
    check.text = '终稿排版参考（当前阶段不强制）。' + check.text
  }
  const ids = new Set(rules.map(r => r.id))
  for (const c of checks) if (ids.has(c.id)) annotate(c, c.id)
  const add = (id: string, rule: JournalRule | undefined, met: boolean | null, text: string) => {
    if (!rule) return
    const check: PreflightCheckItem = {
      id, field:rule.field, requirement:rule.requirement, sourceIds:rule.sourceIds,
      status:met === null || vector?.uncertain ? 'uncheckable' : met ? 'checked' : 'unmet', text
    }
    annotate(check, rule.id)
    checks.push(check)
  }
  if (!vector) return
  const { typography, strokes, panelLabels, primaryFamilies } = vector
  const eps = 1e-7
  if (font?.minPt !== undefined) {
    add('journal-font-min', rules.find(r => r.field === 'font' && r.value?.minPt !== undefined),
      typography.textCount ? !typography.smallTextCount : null, `可测量文字至少 ${font.minPt} pt。`)
  }
  if (font?.maxPt !== undefined) {
    const max = panels?.labelPt ? vector.ordinaryMaxFontPt : typography.maxFontPt
    add('journal-font-max', rules.find(r => r.field === 'font' && r.value?.maxPt !== undefined),
      max === null ? null : max <= font.maxPt + eps,
      `普通文字上限 ${font.maxPt} pt${max === null ? '，未测得普通文字' : '，实测最大 ' + Number(max.toFixed(2)) + ' pt'}。`)
  }
  if (font?.families?.length || font?.preferSansSerif) {
    const names = (font.families ?? []).map(familyKey)
    const unmatched = primaryFamilies.filter(name =>
      !(names.includes(familyKey(name)) || (font.preferSansSerif && sans.test(name))))
    const expected = [font.preferSansSerif && '无衬线字体', font.families?.join(' / ')].filter(Boolean).join('，优先 ')
    add('journal-font-family', rules.find(r => r.field === 'font' && (r.value?.families || r.value?.preferSansSerif)),
      primaryFamilies.length ? !unmatched.length : null,
      `字体声明应使用${expected}。${unmatched.length ? '请核对 ' + unmatched.join('、') + '。' : ''}实际字形与嵌入情况需人工核对。`)
  }
  const strokeRule = rules.find(r => r.field === 'stroke' && r.value)
  if (stroke?.minPt !== undefined) {
    add('journal-stroke-min', strokeRule, strokes.strokedCount ? !strokes.thinStrokeCount : null,
      `可测量线宽至少 ${stroke.minPt} pt。${strokeRule?.chemicalBonds ? '化学结构的键线与粗线须分开核对。' : ''}`)
  }
  if (stroke?.maxPt !== undefined) {
    add('journal-stroke-max', strokeRule, vector.maxStrokePt === null ? null : vector.maxStrokePt <= stroke.maxPt + eps,
      `可测量线宽上限 ${stroke.maxPt} pt。`)
  }
  if (panels?.case) {
    const {labels, consistent} = panelLabels
    const ok = panels.case === 'either' ? consistent : labels.every(s => panels.case === 'lower' ? /[a-z]/.test(s) : /[A-Z]/.test(s))
    const expected = {lower:'小写字母 a、b、c', upper:'大写字母 A、B、C', either:'统一大小写'}[panels.case]
    add('journal-panel-case', rules.find(r => r.field === 'panels' && r.value?.case), labels.length ? ok : null,
      `面板标号应使用${expected}。${labels.length ? '识别到 ' + labels.slice(0, 26).join('、') + '。' : ''}`)
  }
  if (specs.whiteBackground) {
    add('journal-background', rules.find(r => r.field === 'background' && r.value?.whiteRequired),
      vector.hasWhiteBackground, '核对是否有覆盖完整图幅的白色背景。')
  }
  if (specs.dpi && vector.images.length) {
    const { min, max, exclusiveMin } = specs.dpi
    const valid = vector.images.every(({dpi,maxDpi}) => Number.isFinite(dpi) && Number.isFinite(maxDpi) && dpi > 0)
    const ok = vector.images.every(({dpi,maxDpi}) =>
      (min === undefined || (exclusiveMin ? dpi > min : dpi + eps >= min)) && (max === undefined || maxDpi <= max + eps))
    const bounds = [min != null && (exclusiveMin ? '>' : '≥') + min, max != null && '≤' + max].filter(Boolean)
    add('journal-embedded-ppi', rules.find(r => r.field === 'dpi' && r.value), valid ? ok : null,
      '按最终排版尺寸核对每张内嵌位图的横纵分辨率，均应 ' + bounds.join(' 且 ') + ' ppi。')
  }
}
