import assert from 'node:assert/strict'
import test from 'node:test'

import { redactLogValue } from '../src/redaction.js'
import { createLogger } from '../src/logger.js'

test('redacts authorization, service tokens, admin tokens, and provider API keys recursively', () => {
  const input = {
    authorization: 'Bearer user-secret',
    requestBody: { caption: 'must not be logged' },
    nested: {
      gatewayToken: 'gateway-body-secret',
      adminToken: 'admin-body-secret',
      apiKey: 'provider-secret',
      apiKeys: { gemini: 'gemini-secret' },
      safe: 'visible',
    },
  }

  assert.deepEqual(redactLogValue(input), {
    authorization: '[REDACTED]',
    requestBody: '[REDACTED]',
    nested: {
      gatewayToken: '[REDACTED]',
      adminToken: '[REDACTED]',
      apiKey: '[REDACTED]',
      apiKeys: '[REDACTED]',
      safe: 'visible',
    },
  })
})

test('redacts Gemini key query parameters from strings without hiding safe URL parts', () => {
  const value = 'request failed: https://generativelanguage.googleapis.com/v1/models/x?key=gemini-secret&alt=json'

  assert.equal(
    redactLogValue(value),
    'request failed: https://generativelanguage.googleapis.com/v1/models/x?key=[REDACTED]&alt=json',
  )
})

test('redacts sensitive headers case-insensitively', () => {
  assert.deepEqual(
    redactLogValue({ Authorization: 'Bearer x', 'X-Paperbanana-Gateway-Token': 'service-secret' }),
    { Authorization: '[REDACTED]', 'X-Paperbanana-Gateway-Token': '[REDACTED]' },
  )
})

test('structured logger applies redaction before writing fields', () => {
  const lines: string[] = []
  const logger = createLogger((line) => lines.push(line))

  logger.error('provider failed', {
    body: { apiKeys: { gemini: 'body-secret' } },
    authorization: 'Bearer auth-secret',
    url: 'https://generativelanguage.googleapis.com/v1/models/x?key=url-secret',
  })

  assert.equal(lines.length, 1)
  assert.doesNotMatch(lines[0], /body-secret|auth-secret|url-secret/)
  assert.match(lines[0], /\[REDACTED\]/)
})

test('directory management keys never reach structured logs',()=>{
 const result=JSON.stringify(redactLogValue({catalogCredentials:{accessKeyId:'EXAMPLE_AK',secretAccessKey:'EXAMPLE_SK'},secretAccessKey:'EXAMPLE_SECRET',sessionToken:'EXAMPLE_TOKEN'}))
 assert.doesNotMatch(result,/EXAMPLE_/)
})

test('Core and Gateway scrub the same credential corpus and retain adjacent diagnostics', async () => {
  const { redactSecretText, redactPublicValue } = await import('../src/redaction.js')
  const { redactText } = await import(new URL('../../auth-gateway/src/redaction.js', import.meta.url).href)
  const sensitive = 'private-fixture'
  const basic = Buffer.from('user:' + sensitive).toString('base64')
  const samples = [
    [`Authorization: Basic ${basic} safe`, basic],
    [`Authorization: OSS ${sensitive}:signature safe`, sensitive],
    [`Authorization: OSS4-HMAC-SHA256 Credential=${sensitive}, Signature=${sensitive}\nsafe`, sensitive],
    [`Basic ${basic} safe`, basic],
    [`Bearer ${sensitive} safe`, sensitive],
    [`Cookie: a=${sensitive}; b=other\nsafe`, sensitive],
    [JSON.stringify({apiKeys:{primary:sensitive,nested:[sensitive]},safe:true}), sensitive],
    [`apiKey={"nested":["${sensitive}"]} safe`, sensitive],
    [`https://store.test/file?OSSAccessKeyId=${sensitive}&Signature=${sensitive}&safe=1`, sensitive],
    [`?x-oss-credential=${sensitive}&x-oss-signature=${sensitive}&security-token=${sensitive}&safe=1`, sensitive],
    [JSON.stringify({'x-oss-signature':sensitive,'X-Goog-Api-Key':sensitive,safe:true}), sensitive],
    ['sk-example-fixture12345 safe', 'sk-example-fixture12345'],
  ]
  for (const [sample, secret] of samples) {
    const clean = redactSecretText(sample)
    assert.equal(clean, redactText(sample))
    assert.ok(!clean.includes(secret))
    assert.match(clean, /safe/)
    assert.match(clean, /\[REDACTED\]/)
  }
  assert.equal(redactSecretText('a private-fixture b',[sensitive]),'a [REDACTED] b')
  assert.deepEqual(redactPublicValue({apiKeys:{nested:[sensitive]},images:[{cookie:sensitive}],safe:true}),
    {apiKeys:'[REDACTED]',images:[{cookie:'[REDACTED]'}],safe:true})
})

test('authorized media retain OSS download credentials while log URLs redact them', async () => {
  const { redactClientIp, redactMediaValue, redactPublicValue } = await import('../src/redaction.js')
  const url = 'https://store.test/file?x-oss-credential=download-id&x-oss-signature=download-signature'
  assert.equal(redactMediaValue([{image:{url}}])[0].image.url,url)
  assert.equal(redactMediaValue({thumbUrl:url}).thumbUrl,url)
  assert.doesNotMatch(redactMediaValue({thumbUrl:url+'&api_key=provider-secret'}).thumbUrl,/provider-secret/)
  assert.doesNotMatch(redactPublicValue({url}).url,/download-(id|signature)/)
  assert.doesNotMatch(redactMediaValue([{url:url+'&api_key=provider-secret'}])[0].url,/provider-secret/)
  assert.equal(redactClientIp('192.0.2.20'),'192.0.2.*')
  assert.equal(redactClientIp('2001:db8:1:2::1'),'2001:db8:1:*')
})

test('journal policy codes and workflow state survive redaction of an embedded diagnostic', async () => {
  const { redactEvidenceText, redactMediaValue } = await import('../src/redaction.js')
  const record = {code:'policy-nature-generate',state:'passed',diagnostic:'Cookie: session=fixture-cookie',after:true}
  const expected = {...record, diagnostic:'Cookie: [REDACTED]'}
  assert.deepEqual(JSON.parse(redactEvidenceText(JSON.stringify(record))),expected)
  assert.deepEqual(redactMediaValue(record),expected)
  assert.equal(redactEvidenceText('{ "code": "policy-nature-generate" }'),'{ "code": "policy-nature-generate" }')
})
