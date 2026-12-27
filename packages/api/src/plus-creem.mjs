// Server only. Keep keys inside the transport closure, out of errors and service metadata.
export const creemError = (code, status = 503) => Object.assign(Error(code), { code, status });
const unavailable = () => creemError('PROMPT_MODERATION_UNAVAILABLE');

export function assertCreemEdition(env) {
  if (env.SITE_EDITION?.trim() === 'global') return;
  if (env.CREEM_MODERATION_ENABLED === 'true') throw Error('CREEM_MODERATION_GLOBAL_ONLY');
  if (env.CREEM_CUSTOMER_CREDITS_ENABLED === 'true') throw Error('CREEM_CUSTOMER_CREDITS_GLOBAL_ONLY');
}

export function createCreemTransport(env, fetchImpl = globalThis.fetch) {
  if (env.SITE_EDITION?.trim() !== 'global') throw Error('CREEM_GLOBAL_ONLY');
  const apiKey = env.CREEM_API_KEY?.trim();
  if (!apiKey) throw Error('CREEM_API_KEY_REQUIRED');
  const test = apiKey.startsWith('creem_test_');
  const value = env.CREEM_API_BASE_URL?.trim() || (test ? 'https://test-api.creem.io' : 'https://api.creem.io');
  const base = URL.parse(value);
  if (!/^https:\/\//i.test(value) || !base || base.username || base.password || /[?#]/.test(value) ||
      !/^\/(v1\/?)?$/.test(base.pathname)) throw Error('CREEM_API_BASE_URL_INVALID');
  if (test && base.hostname === 'api.creem.io') throw Error('CREEM_TEST_KEY_REQUIRES_SANDBOX');
  const timeout = env.CREEM_MODERATION_TIMEOUT_MS || '8000';
  if (!/^\d+$/.test(timeout) || Number(timeout) < 100 || Number(timeout) > 30000) {
    throw Error('CREEM_MODERATION_TIMEOUT_INVALID');
  }
  return async (path, body) => {
    const failed = () => creemError('CREEM_UPSTREAM_UNAVAILABLE');
    let response, data;
    try {
      response = await fetchImpl(base.origin + '/v1' + path, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(Number(timeout)),
        headers: { 'x-api-key': apiKey, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      data = await response.json();
    } catch {
      throw failed();
    }
    if (!response.ok) {
      if (response.status >= 400 && response.status < 500 && data?.error?.code === 'insufficient_balance')
        throw creemError('PLUS_INSUFFICIENT_CREDITS', 409);
      throw Object.assign(failed(), { upstreamStatus: response.status });
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw failed();
    return data;
  };
}

export function createCreemModerator(env, fetchImpl) {
  assertCreemEdition(env);
  if (env.CREEM_MODERATION_ENABLED !== 'true') return;
  const request = createCreemTransport(env, fetchImpl);
  return async function moderatePrompt(userId, operationKey, prompt) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw unavailable();
    const externalId = userId + ':' + operationKey;
    let result;
    try {
      result = await request('/moderation/prompt', { prompt, external_id: externalId });
    } catch {
      throw unavailable();
    }
    if (result.decision === 'flag' || result.decision === 'deny') throw creemError('PROMPT_MODERATION_BLOCKED', 400);
    if (result.decision !== 'allow' || result.object !== 'moderation_result' ||
        typeof result.id !== 'string' || !/^[\w.-]{1,200}$/.test(result.id) ||
        result.prompt !== prompt || (result.external_id != null && result.external_id !== externalId) ||
        (result.usage !== undefined && (!result.usage || typeof result.usage !== 'object' || Array.isArray(result.usage)))) {
      throw unavailable();
    }
    return { moderationId: result.id, moderationDecision: 'allow' };
  };
}

// A disabled/unconfigured Global installation can serve read-only traffic but cannot generate.
export async function requireScreen(moderator, userId, key, prompt) {
  const result = await moderator?.(userId, key, prompt);
  if (result?.moderationDecision !== 'allow' || !result.moderationId) throw unavailable();
  return result;
}
