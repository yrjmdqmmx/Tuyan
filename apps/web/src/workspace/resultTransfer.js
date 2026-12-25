import { ui } from '../lib/siteText.js';
// Generated result bytes: size-capped streaming reads with a format check, and
// the account result contract. `GET /api/workspace/results/:id?delivery=url`
// may answer `{ delivery: 'url', format, url, thumbUrl?, expiresAt, size }`;
// the bytes are then read straight from storage instead of as base64 inside
// JSON. Older servers, or an answer with `delivery: 'inline'`, keep returning
// `{ format, base64 }`, which callers handle exactly as before.
export const RESULT_DELIVERY_QUERY = '?delivery=url';
export const RESULT_MAX_BYTES = 10_000_000;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export const resultMime = format => format === 'svg' ? 'image/svg+xml' : 'image/png';

const integrity = message => Object.assign(new Error(message), { integrity: true });
/** @typedef {{ tooLarge?: string, notPng?: string, notSvg?: string }} ResultMessages */
const DEFAULT_MESSAGES = Object.freeze({ tooLarge: ui('结果超过当前 10 MB 保存上限'), notPng: ui('返回的图片不是 PNG，未错误标记格式或覆盖已有版本。'), notSvg: ui('返回的文件不是 SVG') });

/**
 * Reads at most `maxBytes` and checks the PNG signature or SVG root. Errors
 * thrown here carry `integrity: true`; transport failures do not.
 * @param {Response} response @param {string} format @param {number} [maxBytes] @param {ResultMessages} [messages]
 * @returns {Promise<Uint8Array<ArrayBuffer>>}
 */
export async function readResultBody(response, format, maxBytes = RESULT_MAX_BYTES, messages = DEFAULT_MESSAGES) {
  const text = { ...DEFAULT_MESSAGES, ...messages };
  if (Number(response.headers.get('content-length')) > maxBytes) throw integrity(text.tooLarge);
  if (!response.body) throw new Error(ui('结果读取失败'));
  const reader = response.body.getReader(), chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { await reader.cancel(); throw integrity(text.tooLarge); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  if (format === 'png' && !PNG_SIGNATURE.every((value, index) => bytes[index] === value)) throw integrity(text.notPng);
  if (format === 'svg' && !/<svg[\s/>]/i.test(new TextDecoder().decode(bytes))) throw integrity(text.notSvg);
  return bytes;
}

// Once storage proves unreachable from this page (CORS, network, an expired
// signature), the rest of the session asks for inline results directly.
let signedDeliveryUnavailable = false;
export function resetSignedDelivery() { signedDeliveryUnavailable = false; }

/**
 * Reads one saved account result. `readJson(query)` requests the result
 * endpoint with the given query string and returns its parsed JSON.
 * Returns the server JSON, plus `bytes` when it was delivered by URL.
 * @param {(query: string) => Promise<any>} readJson
 * @param {{ fetcher?: typeof fetch, maxBytes?: number, messages?: ResultMessages, timeoutMs?: number }} [options]
 */
export async function readAccountResult(readJson, { fetcher = fetch, maxBytes = RESULT_MAX_BYTES, messages, timeoutMs = 45000 } = {}) {
  const data = await readJson(signedDeliveryUnavailable ? '' : RESULT_DELIVERY_QUERY);
  if (data?.delivery !== 'url') return data;
  const text = { ...DEFAULT_MESSAGES, ...messages };
  if (Number(data.size) > maxBytes) throw integrity(text.tooLarge);
  let target;
  try { target = new URL(data.url); } catch { throw integrity(ui('返回的结果地址格式无效')); }
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw integrity(ui('返回的结果地址格式无效'));
  try {
    // Signed storage URLs carry their own authorization: no cookies, no redirects.
    const response = await fetcher(target.href, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) throw new Error(ui('结果读取失败'));
    return { ...data, bytes: await readResultBody(response, data.format, maxBytes, messages) };
  } catch (error) {
    if (/** @type {any} */ (error)?.integrity) throw error;
    signedDeliveryUnavailable = true;
    return readJson('');
  }
}
