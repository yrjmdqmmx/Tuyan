const credentialField = [
  'authorization', '(?:set[_-]?)?cookie', 'password', 'phone(?:Numbers)?', 'captcha',
  'openid', 'unionid', 'nonce', 'ticket', 'code', 'state', 'code[_-]?verifier', 'client[_-]?secret',
  'token', 'secret', '(?:id|verification[_-]?status|confirmation|admin|gateway|guest|access|refresh|session|bearer)[_-]?token',
  '(?:x-goog-)?api[_-]?key', 'x-paperbanana-(?:admin|gateway)-token', 'x-plot-worker-token',
  'access[_-]?key(?:[_-]?(?:id|secret))', 'secret[_-]?access[_-]?key', 'OSSAccessKeyId',
  'Signature', 'security-token', 'x-(?:oss|amz)-(?:signature|credential|security-token)',
].join('|');
const doubleQuoted = new RegExp(String.raw`(\\?"(?:${credentialField})\\?"\s*:\s*\\?")((?:\\.|[^"\\])*)(\\?")`, 'gi');
const singleQuoted = new RegExp(String.raw`(?<![\w-])((?:['"])?(?:${credentialField})(?:['"])?\s*:\s*')((?:\\.|[^'\\])*)(')`, 'gi');
const querySecret = new RegExp(String.raw`([?&](?:key|${credentialField})=)[^&#\s"'<>]+`, 'gi');
const plainSecret = new RegExp(String.raw`(?<![\w-])((?:${credentialField})\s*[:=]\s*)(?:(?:Bearer|Basic)\s+)?[^\s,;&}"']+`, 'gi');

export function redactText(value) {
  return redactApiKeyMaps(String(value || ''))
    .replace(/(\b(?:cookie|set-cookie)\s*[:=]\s*)[^\r\n]+/gi, '$1[REDACTED]')
    .replace(doubleQuoted, '$1[REDACTED]$3')
    .replace(singleQuoted, '$1[REDACTED]$3')
    .replace(/(mongodb(?:\+srv)?:\/\/[^:@/\s]+:)[^@/\s]+(@)/gi, '$1[REDACTED]$2')
    .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[A-Za-z0-9_-]{35}|(?:AKIA|ASIA)[A-Z0-9]{16}|LTAI[A-Za-z0-9]{12,})\b/g, '[REDACTED]')
    .replace(/(\bauthorization\s*[:=]\s*)(?:(?:[\w-]+-HMAC-SHA256|Digest)\s+[^\r\n]+|[a-z][\w-]*[ \t]+[^\s,;}"']+)/gi, '$1[REDACTED]')
    .replace(querySecret, '$1[REDACTED]')
    .replace(plainSecret, '$1[REDACTED]')
    .replace(/\bBearer\s+[a-z0-9_.+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\bBasic\s+([a-z0-9+/]+=*)/gi, (match, encoded) =>
      Buffer.from(encoded, 'base64').includes(0x3a) ? 'Basic [REDACTED]' : match);
}

function redactApiKeyMaps(value) {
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

function serializedValueEnd(value, valueStart) {
  const first = value[valueStart];
  if (first === '{' || first === '[') return matchingStructuredEnd(value, valueStart);
  if (first === '"' || first === "'") return matchingQuotedEnd(value, valueStart, first);
  if (first === undefined) return -1;
  const relativeEnd = value.slice(valueStart).search(/[\s,;}&#]/);
  return relativeEnd < 0 ? value.length - 1 : valueStart + relativeEnd - 1;
}

function matchingQuotedEnd(value, valueStart, quote) {
  for (let index = valueStart + 1; index < value.length; index += 1) {
    if (value[index] === '\\') index += 1;
    else if (value[index] === quote) return index;
  }
  return value.length - 1;
}

function matchingStructuredEnd(value, valueStart) {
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

export function redactErrorForLog(error) {
  return {
    name: redactText(error?.name || 'Error'),
    message: redactText(error?.message || error || 'Unknown error'),
    stack: redactText(error?.stack || ''),
  };
}
