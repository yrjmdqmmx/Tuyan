const unavailable = () => Object.assign(Error('PROMPT_MODERATION_UNAVAILABLE'), {
  code: 'PROMPT_MODERATION_UNAVAILABLE', status: 503,
});

// Keep the key in the transport closure, out of service metadata and errors.
export function createCreemModerator(env, fetchImpl = globalThis.fetch) {
  if (env.CREEM_MODERATION_ENABLED !== 'true') return;
  const apiKey = env.CREEM_API_KEY?.trim();
  if (!apiKey) throw Error('CREEM_API_KEY_REQUIRED');
  const value = env.CREEM_API_BASE_URL ?? 'https://api.creem.io/v1';
  const base = URL.parse(value);
  if (!/^https:\/\//i.test(value) || !base || base.username || base.password || /[?#]/.test(value)) {
    throw Error('CREEM_API_BASE_URL_INVALID');
  }
  const url = base.href.replace(/\/+$/, '') + '/moderation/prompt';
  const timeout = env.CREEM_MODERATION_TIMEOUT_MS ?? '8000';
  if (!/^\d+$/.test(timeout) || Number(timeout) < 100 || Number(timeout) > 30000) {
    throw Error('CREEM_MODERATION_TIMEOUT_INVALID');
  }

  return async function moderatePrompt(userId, operationKey, prompt) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw unavailable();
    const externalId = `${userId}:${operationKey}`;
    let result;
    try {
      const response = await fetchImpl(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(Number(timeout)),
        headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, external_id: externalId }),
      });
      if (!response.ok) throw unavailable();
      result = await response.json();
    } catch {
      // Never forward transport errors, response text, or prompt contents.
      throw unavailable();
    }
    if (result?.object !== 'moderation_result' || typeof result.id !== 'string' || !result.id.trim() ||
        result.prompt !== prompt || (result.external_id != null && result.external_id !== externalId) ||
        (result.usage !== undefined && (!result.usage || typeof result.usage !== 'object' || Array.isArray(result.usage)))) {
      throw unavailable();
    }
    if (result.decision === 'flag' || result.decision === 'deny') {
      throw Object.assign(Error('PROMPT_MODERATION_BLOCKED'), { code: 'PROMPT_MODERATION_BLOCKED', status: 400 });
    }
    if (result.decision !== 'allow') throw unavailable();
    return { moderationId: result.id, moderationDecision: 'allow' };
  };
}
