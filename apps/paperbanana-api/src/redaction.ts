const credentialField = [
  'authorization', '(?:set[_-]?)?cookie', 'password', 'phone(?:Numbers)?', 'captcha',
  'openid', 'unionid', 'nonce', 'ticket', 'code[_-]?verifier', 'client[_-]?secret',
  'token', 'secret', '(?:id|verification[_-]?status|confirmation|admin|gateway|guest|access|refresh|session|bearer)[_-]?token',
  '(?:x-goog-)?api[_-]?key', 'x-paperbanana-(?:admin|gateway)-token', 'x-plot-worker-token',
  'access[_-]?key(?:[_-]?(?:id|secret))', 'secret[_-]?access[_-]?key', 'OSSAccessKeyId',
  'Signature', 'security-token', 'x-(?:oss|amz)-(?:signature|credential|security-token)',
].join('|');
// Code and state can be OAuth credentials in diagnostics, but are business
// fields in journal policies, model evidence and workflow state machines.
function fieldPatterns(fields: string) {
  return {
    doubleQuoted: new RegExp(String.raw`(\\?"(?:${fields})\\?"\s*:\s*\\?")((?:\\.|[^"\\])*)(\\?")`, 'gi'),
    singleQuoted: new RegExp(String.raw`(?<![\w-])((?:['"])?(?:${fields})(?:['"])?\s*:\s*')((?:\\.|[^'\\])*)(')`, 'gi'),
    plainSecret: new RegExp(String.raw`(?<![\w-])((?:${fields})\s*[:=]\s*)(?:(?:Bearer|Basic)\s+)?[^\s,;&}"']+`, 'gi'),
  }
}
const evidenceFields = fieldPatterns(credentialField)
const logFields = fieldPatterns(credentialField + '|code|state')
const querySecret = new RegExp(String.raw`([?&](?:key|code|state|${credentialField})=)[^&#\s"'<>]+`, 'gi');

const sensitiveKeys = new Set(['apikeys', 'catalogcredentials', 'xpaperbananagatewaytoken', 'xpaperbananaadmintoken', 'xgoogapikey'])
const sensitiveField = new RegExp('^(?:' + credentialField + ')$', 'i')
function isSensitiveKey(key: string) {
  return sensitiveKeys.has(normalizedKey(key)) || sensitiveField.test(key) || sensitiveField.test(normalizedKey(key))
}

function normalizedKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

// The independently packaged Gateway applies the same text rules; parity is tested.
export function redactSecretText(value: unknown, secrets: Array<string | undefined> = []) {
  return scrubText(String(value || ''), secrets, logFields)
}

function scrubText(text: string, secrets: Array<string | undefined>, fields: typeof logFields) {
  for (const secret of secrets) {
    if (secret && secret.length >= 6) text = text.split(secret).join('[REDACTED]')
  }
  return redactApiKeyMaps(text)
    .replace(/(\b(?:cookie|set-cookie)\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(fields.doubleQuoted, '$1[REDACTED]$3')
    .replace(fields.singleQuoted, '$1[REDACTED]$3')
    .replace(/(mongodb(?:\+srv)?:\/\/[^:@/\s]+:)[^@/\s]+(@)/gi, '$1[REDACTED]$2')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{35}|(?:AKIA|ASIA)[A-Z0-9]{16}|LTAI[A-Za-z0-9]{12,})\b/g, '[REDACTED]')
    .replace(/(\bauthorization\s*[:=]\s*)(?:(?:[\w-]+-HMAC-SHA256|Digest)\s+[^\r\n]+|[a-z][\w-]*[ \t]+[^\s,;}"']+)/gi, '$1[REDACTED]')
    .replace(querySecret, '$1[REDACTED]')
    .replace(fields.plainSecret, '$1[REDACTED]')
    .replace(/\bBearer\s+[a-z0-9_.+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+([a-z0-9+/]+=*)/gi, (match, encoded) =>
      Buffer.from(encoded, 'base64').includes(0x3a) ? 'Basic [REDACTED]' : match);
}

function redactApiKeyMaps(value: string) {
  const keyPattern = /\b(?:api[_-]?keys?|catalog[_-]?credentials)(?:\\?["'])?\s*[:=]\s*/gi;
  let redacted = '';
  let cursor = 0;
  let match;
  while ((match = keyPattern.exec(value))) {
    const valueStart = match.index + match[0].length;
    const valueEnd = serializedValueEnd(value, valueStart);
    redacted += value.slice(cursor, valueStart) + '"[REDACTED]"';
    if (valueEnd < 0) return redacted;
    cursor = valueEnd + 1;
    keyPattern.lastIndex = cursor;
  }
  return redacted + value.slice(cursor);
}

function serializedValueEnd(value: string, valueStart: number) {
  const first = value[valueStart];
  if (first === '{' || first === '[') return matchingStructuredEnd(value, valueStart);
  if (first === '"' || first === "'") return matchingQuotedEnd(value, valueStart, first);
  if (first === undefined) return -1;
  const relativeEnd = value.slice(valueStart).search(/[\s,;}&#]/);
  return relativeEnd < 0 ? value.length - 1 : valueStart + relativeEnd - 1;
}

function matchingQuotedEnd(value: string, valueStart: number, quote: string) {
  for (let index = valueStart + 1; index < value.length; index += 1) {
    if (value[index] === '\\') index += 1;
    else if (value[index] === quote) return index;
  }
  return value.length - 1;
}

function matchingStructuredEnd(value: string, valueStart: number) {
  const stack = [];
  let quote = '';
  for (let index = valueStart; index < value.length; index += 1) {
    const character = value[index];
    if (quote) {
      if (character === '\\') {
        index += 1;
      } else if (character === quote) {
        quote = '';
      }
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
    } else if (character === '{' || character === '[') {
      stack.push(character);
    } else if (character === '}' || character === ']') {
      const expected = character === '}' ? '{' : '[';
      if (stack.at(-1) !== expected) return value.length - 1;
      stack.pop();
      if (!stack.length) return index;
    }
  }
  return value.length - 1;
}

export function redactLogValue(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactSecretText(value)
  if (value === null || typeof value !== 'object') return value
  if (seen.has(value)) return '[CIRCULAR]'
  seen.add(value)

  if (Array.isArray(value)) return value.map((item) => redactLogValue(item, seen))
  if (value instanceof Error) {
    return { name: redactSecretText(value.name), message: redactSecretText(value.message) }
  }

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      (['body', 'requestbody', 'code', 'state'].includes(normalizedKey(key)) || isSensitiveKey(key)) ? '[REDACTED]' : redactLogValue(item, seen),
    ]),
  )
}

// Asset URLs are consumed by authorized clients. Preserve the individual OSS
// signing parameters there while still removing provider keys. Diagnostics
// (including a URL embedded in an error) always use full text redaction.
function redactMediaUrl(url: string, secrets: Array<string | undefined>) {
  if (!/^https?:\/\//i.test(url) || !/[?&](?:Signature|x-oss-signature)=/i.test(url)) return redactSecretText(url, secrets)
  const signedPart = /([?&](?:OSSAccessKeyId|Signature|security-token|x-oss-(?:credential|signature|security-token))=[^&#\s]*)/gi
  return url.split(signedPart).map((part, index) => index % 2 ? part : redactSecretText(part, secrets)).join('')
}

// Scrub JSON as a value when it contains a credential. A header embedded
// inside a quoted stage string must never truncate the enclosing evidence.
export function redactEvidenceText(text: string, secrets: Array<string | undefined> = []): string {
  const clean = scrubText(text, secrets, evidenceFields)
  if (clean === text || !/^\s*[\[{]/.test(text)) return clean
  try {
    return JSON.stringify(redactPublicValue(JSON.parse(text), '', true, secrets))
  } catch {
    return clean
  }
}

export function redactPublicValue(value: any, key = '', artifact = false, secrets: Array<string | undefined> = []): any {
  if (isSensitiveKey(key) || (!artifact && ['code','state'].includes(key.toLowerCase()))) return '[REDACTED]'
  if (typeof value === 'string') {
    if (artifact && (key === 'url' || key === 'thumbUrl')) return redactMediaUrl(value, secrets)
    return artifact ? redactEvidenceText(value, secrets) : redactSecretText(value, secrets)
  }
  if (Array.isArray(value)) return value.map(entry => redactPublicValue(entry, '', artifact, secrets))
  if (!value || typeof value !== 'object' || value instanceof Date) return value
  return Object.fromEntries(Object.entries(value).map(([field, entry]) => [field, redactPublicValue(entry, field, artifact, secrets)]))
}

export function redactMediaValue(value: unknown) {
  return redactPublicValue(value, '', true)
}

export function redactClientIp(ip: string) {
  const value = String(ip || '')
  if (!value || value === 'unknown') return value
  if (value.includes(':')) {
    const parts = value.split(':').filter(Boolean)
    if (parts.length <= 2) return `${parts[0] || ''}:*`
    return `${parts.slice(0, 3).join(':')}:*`
  }
  const parts = value.split('.')
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.*`
  return value.replace(/.{3}$/, '***')
}
