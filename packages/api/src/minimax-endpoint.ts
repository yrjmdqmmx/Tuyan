import { MINIMAX_REGIONS } from '../../types/src/provider-regions.js'
import { CN_MINIMAX_API_BASE } from './site.mjs'

// Server-side only. The Global deployment retains both of its existing routes.
export function minimaxApiBase(region: 'cn' | 'global') {
  if (region === 'cn' && process.env.SITE_EDITION?.trim() !== 'global') return CN_MINIMAX_API_BASE
  return MINIMAX_REGIONS[region].apiBase
}
