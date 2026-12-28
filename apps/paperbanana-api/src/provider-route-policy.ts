// Only reviewed API origins may be assigned to a regional proxy. Account-specific
// cloud resources and vendors with HK regional restrictions stay on the SG policy.
export const HONG_KONG_ELIGIBLE_HOSTS: readonly string[] = [
  'openrouter.ai', 'api.x.ai', 'api.novita.ai', 'api.stability.ai',
  'api.together.ai', 'api.ideogram.ai', 'api.runware.ai', 'api.mistral.ai',
  'api.bfl.ai', 'api.us.bfl.ai', 'api.eu.bfl.ai', 'queue.fal.run', 'api.fal.ai',
  'external.api.recraft.ai', 'api.replicate.com', 'api.minimax.io',
]

// Both are also classified as official egress hosts on Global deployments.
export const CN_DIRECT_HOSTS = ['tokendance.space', 'ark.cn-beijing.volces.com'] as const
export const DIRECT_ELIGIBLE_HOSTS: readonly string[] = [...CN_DIRECT_HOSTS, 'api.fireworks.ai']

const targetHosts = new Set([
  'bedrock-runtime.us-east-1.amazonaws.com', 'bedrock-runtime.us-east-2.amazonaws.com', 'bedrock-runtime.us-west-2.amazonaws.com',
  'api.openai.com',
  'api.anthropic.com', 'zenmux.ai',
  'api.x.ai',
  'external.api.recraft.ai',
  'api.bfl.ai', 'api.eu.bfl.ai', 'api.us.bfl.ai',
  'api.stability.ai', 'api.ideogram.ai', 'api.minimax.io', 'api.mistral.ai',
  'api.together.ai', 'api.fireworks.ai', 'queue.fal.run', 'api.fal.ai', 'runware.ai', 'api.replicate.com', 'api.runware.ai', 'api.novita.ai',
  'generativelanguage.googleapis.com',
  'openrouter.ai',
  'tokendance.space',
  'ark.cn-beijing.volces.com',
])

export function isOfficialEgressHost(hostname: string): boolean {
  // Azure resource names vary. Classify them for REQUIRED proxy routing only;
  // the proxy still requires an operator-added exact resource hostname ACL. No wildcard egress grant.
  return targetHosts.has(hostname) || /^(?:[a-z0-9-]+\.)*fal\.media$/.test(hostname) || /^[a-z0-9][a-z0-9-]{1,62}\.(?:openai\.azure\.com|services\.ai\.azure\.com)$/.test(hostname) || /^api\.[a-z0-9.-]+\.bfl\.ai$/.test(hostname)
}
