import type { SubscriptionTier, TierEntitlements, TierEntitlementErrorCode, TierEntitlementError } from '../../types/src/index.js'
export type { SubscriptionTier, TierEntitlements, TierEntitlementErrorCode, TierEntitlementError }

export const ENTITLEMENT_CONTRACT_VERSION: 1
export const RECOMMENDED_SUBSCRIPTION_TIER: 'pro'
export const TIER_ENTITLEMENT_ERROR_CODE: TierEntitlementErrorCode
export const ENTITLEMENT_TIER_ORDER: readonly SubscriptionTier[]
export const ENTITLEMENT_TIERS: Readonly<Record<SubscriptionTier, TierEntitlements>>
export const FREE_JOURNAL_IDS: readonly string[]
export const PLUS_JOURNAL_IDS: readonly string[]
export const FREE_PUBLICATION_PALETTE_IDS: readonly string[]
export const FREE_SEMANTIC_PALETTE_IDS: readonly string[]
export const PLUS_SEMANTIC_PALETTE_IDS: readonly string[]
export const FREE_INFOGRAPHIC_TEMPLATE_IDS: readonly string[]
export const PLUS_INFOGRAPHIC_TEMPLATE_IDS: readonly string[]
export const FREE_TEMPLATE_ICON_IDS: readonly string[]
export const PLUS_TEMPLATE_ICON_IDS: readonly string[]

export function normalizeSubscriptionTier(tier: unknown): SubscriptionTier
export function resolveEntitlements(tier: unknown): TierEntitlements
export function tierMeets(current: unknown, required: SubscriptionTier): boolean
export function activeSubscriptionTier(membership: unknown, nowMs?: number): SubscriptionTier
export function requiredTierForJournal(id?: string | null): 'free' | 'plus' | 'pro'
export function isJournalUnlocked(tier: SubscriptionTier, id?: string | null): boolean
export function isPublicationPaletteUnlocked(tier: SubscriptionTier, id: string): boolean
export function isSemanticPaletteUnlocked(tier: SubscriptionTier, id: string): boolean
export function requiredTierForInfographicTemplate(id: string): 'free' | 'plus' | 'pro'
export function isInfographicTemplateUnlocked(tier: SubscriptionTier, id: string): boolean
export function isScientificIconUnlocked(tier: SubscriptionTier, id: string, indexInCategory: number, categoryTotal: number): boolean

type Options = { siteEdition?: 'cn' | 'global' }
type Violation = Omit<TierEntitlementError, 'error' | 'code'> & {
  code: TierEntitlementErrorCode
  status: 403
  messageZh: string
  messageEn: string
}
export function createEntitlementError(input: Options & Pick<Violation, 'feature' | 'currentTier' | 'requiredTier'>): Error & Violation
export function assertManagedTaskEntitlement(tier: SubscriptionTier, spec: object, request?: object | null, options?: Options): void
export function assertByokJobEntitlement(tier: SubscriptionTier, body: object, options?: Options): void
export function assertFigureActionEntitlement(tier: SubscriptionTier, body: object, options?: Options): void
export function assertWorkspaceWriteEntitlement(tier: SubscriptionTier, previous: object | null, next: object, options?: Options): void
export function checkManagedTaskEntitlement(...args: Parameters<typeof assertManagedTaskEntitlement>): Violation | null
export function checkByokJobEntitlement(...args: Parameters<typeof assertByokJobEntitlement>): Violation | null
export function checkFigureActionEntitlement(...args: Parameters<typeof assertFigureActionEntitlement>): Violation | null
export function checkWorkspaceWriteEntitlement(...args: Parameters<typeof assertWorkspaceWriteEntitlement>): Violation | null
