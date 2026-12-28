import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { REFERENCE_UPLOAD_PLATFORM } from '../../../packages/api/src/reference-upload.js'

import { loadConfig } from '../src/config.js'

const validEnv = {
  PAPERBANANA_GATEWAY_TOKEN: 'service-secret',
  PAPERBANANA_SINGLE_REPLICA: 'true',
  PAPERBANANA_STRICT_OBJECT_STORAGE: 'true',
  PAPERBANANA_PROVIDER_EGRESS_MODE: 'disabled',
  MONGODB_URI: 'mongodb://mongo.internal:27017',
  MONGODB_BUSINESS_DB: 'paperbanana_business',
  PAPERBANANA_BUCKET: 'paperbanana-private',
  OSS_REGION: 'oss-cn-hongkong',
  OSS_INTERNAL_ENDPOINT: 'https://oss-cn-hongkong-internal.aliyuncs.com',
  OSS_PUBLIC_ENDPOINT: 'https://oss-cn-hongkong.aliyuncs.com',
  OSS_ACCESS_KEY_ID: 'access-id',
  OSS_ACCESS_KEY_SECRET: 'access-secret',
}

test('startup config requires an explicit provider egress mode', () => {
  for (const value of ['', 'Disabled', 'sg', 'direct', ' disabled ']) {
    assert.throws(
      () => loadConfig({ ...validEnv, PAPERBANANA_PROVIDER_EGRESS_MODE: value }),
      /PAPERBANANA_PROVIDER_EGRESS_MODE must be exactly disabled or sg-required/,
    )
  }
})

test('sg-required accepts only the fixed credential-free Singapore proxy origin', () => {
  const accepted = loadConfig({
    ...validEnv,
    PAPERBANANA_PROVIDER_EGRESS_MODE: 'sg-required',
    PAPERBANANA_SG_PROXY_URL: 'http://10.77.0.2:3128',
  })
  assert.deepEqual(accepted.providerEgress, {
    mode: 'sg-required',
    proxyUrl: 'http://10.77.0.2:3128',
    directHosts: ['tokendance.space', 'ark.cn-beijing.volces.com'],
  })

  for (const value of [
    '',
    'https://10.77.0.2:3128',
    'http://user:password@10.77.0.2:3128',
    'http://10.77.0.2:3128/path',
    'http://10.77.0.2:3128?target=evil',
    'http://10.77.0.2:3128#fragment',
    'http://127.0.0.1:3128',
    'http://10.77.0.3:3128',
    'http://10.77.0.2:8080',
    'not-a-url',
  ]) {
    assert.throws(
      () => loadConfig({
        ...validEnv,
        PAPERBANANA_PROVIDER_EGRESS_MODE: 'sg-required',
        PAPERBANANA_SG_PROXY_URL: value,
      }),
      /PAPERBANANA_SG_PROXY_URL must be the approved Singapore proxy origin/,
    )
  }
})

test('CN always keeps Ark and TokenDance direct without widening the Global routing policy', () => {
  const env = { ...validEnv, PAPERBANANA_PROVIDER_EGRESS_MODE: 'sg-required', PAPERBANANA_SG_PROXY_URL: 'http://10.77.0.2:3128' }
  for (const SITE_EDITION of ['cn', 'global']) {
    const cn = SITE_EDITION === 'cn'
    const mandatory = ['tokendance.space', 'ark.cn-beijing.volces.com']
    assert.deepEqual(loadConfig({...env, SITE_EDITION}).providerEgress.directHosts, cn ? mandatory : undefined)
    assert.deepEqual(loadConfig({...env, SITE_EDITION, PAPERBANANA_PROVIDER_DIRECT_HOSTS: 'tokendance.space,api.fireworks.ai'}).providerEgress.directHosts,
      cn ? [...mandatory, 'api.fireworks.ai'] : ['tokendance.space', 'api.fireworks.ai'])
  }
})

test('disabled provider egress does not require or expose a proxy URL', () => {
  assert.deepEqual(loadConfig(validEnv).providerEgress, { mode: 'disabled' })
})

test('direct provider routes are explicit, exact and limited to the two measured domestic origins', () => {
  assert.deepEqual(loadConfig({ ...validEnv, PAPERBANANA_PROVIDER_DIRECT_HOSTS: 'tokendance.space,ark.cn-beijing.volces.com' }).providerEgress,
    { mode: 'disabled', directHosts: ['tokendance.space', 'ark.cn-beijing.volces.com'] })
  for (const hosts of ['', '*', 'openrouter.ai', 'tokendance.space.evil.example', 'https://tokendance.space', 'tokendance.space:443', 'tokendance.space,', 'tokendance.space,tokendance.space', ' tokendance.space']) {
    assert.throws(() => loadConfig({ ...validEnv, PAPERBANANA_PROVIDER_DIRECT_HOSTS: hosts }), /PAPERBANANA_PROVIDER_DIRECT_HOSTS/)
  }
})

test('business OSS supports an explicit cross-region public server endpoint without relaxing endpoint validation', () => {
  const original = loadConfig(validEnv).oss
  assert.equal(original.serverEndpointMode, 'internal')
  const publicConfig = loadConfig({ ...validEnv, PAPERBANANA_OSS_SERVER_ENDPOINT_MODE: 'public' }).oss
  assert.deepEqual(publicConfig, { ...original, serverEndpointMode: 'public' })
  for (const value of ['', 'direct', ' public', 'PUBLIC']) {
    assert.throws(() => loadConfig({ ...validEnv, PAPERBANANA_OSS_SERVER_ENDPOINT_MODE: value }), /PAPERBANANA_OSS_SERVER_ENDPOINT_MODE/)
  }
  assert.throws(() => loadConfig({ ...validEnv, PAPERBANANA_OSS_SERVER_ENDPOINT_MODE: 'public', OSS_INTERNAL_ENDPOINT: validEnv.OSS_PUBLIC_ENDPOINT }), /OSS_INTERNAL_ENDPOINT/)
})

test('benchmark API is disabled by default and enabled only with isolated Mongo, OSS and immutable code provenance', () => {
  assert.equal(loadConfig(validEnv).benchmark, undefined)
  const buildCodeSha = 'eb31b2b3da4cbc73a436711f7183fef9df119c6b'
  const benchmarkEnv = {
    ...validEnv,
    PAPERBANANA_BENCH_API_ENABLED: 'true',
    PAPERBANANA_BENCH_MONGODB_URI: 'mongodb://benchmark-api:secret@mongodb:27017/paperbanana_benchmark',
    PAPERBANANA_BENCH_MONGO_DB: 'paperbanana_benchmark',
    PAPERBANANA_BENCH_OSS_REGION: 'oss-cn-hongkong',
    PAPERBANANA_BENCH_OSS_ACCESS_KEY_ID: 'bench-read-id',
    PAPERBANANA_BENCH_OSS_ACCESS_KEY_SECRET: 'bench-read-secret',
    PAPERBANANA_BENCH_OSS_BUCKET: 'paperbanana-bench-private',
    PAPERBANANA_BENCH_OSS_INTERNAL_ENDPOINT: 'https://oss-cn-hongkong-internal.aliyuncs.com',
    PAPERBANANA_BENCH_OSS_PUBLIC_ENDPOINT: 'https://oss-cn-hongkong.aliyuncs.com',
    PAPERBANANA_CODE_SHA: buildCodeSha,
    PAPERBANANA_BENCH_REVIEW_SIGNING_SECRET: 'review-signing-secret',
  }
  const enabled = loadConfig(benchmarkEnv, buildCodeSha)
  assert.equal(enabled.benchmark?.mongodb.database, 'paperbanana_benchmark')
  assert.equal(enabled.benchmark?.oss.bucket, 'paperbanana-bench-private')
  assert.equal(enabled.benchmark?.oss.serverEndpointMode, 'internal')
  assert.equal(enabled.benchmark?.codeSha, buildCodeSha)
  const publicEndpointMode = loadConfig({
    ...benchmarkEnv,
    PAPERBANANA_BENCH_OSS_SERVER_ENDPOINT_MODE: 'public',
  }, buildCodeSha)
  assert.equal(publicEndpointMode.benchmark?.oss.serverEndpointMode, 'public')
  assert.deepEqual(publicEndpointMode.oss, enabled.oss, 'Bench endpoint mode must not change the main business OSS config')
  for (const value of ['', 'PUBLIC', ' public ', 'direct', 'internal,public']) {
    assert.throws(
      () => loadConfig({
        ...benchmarkEnv,
        PAPERBANANA_BENCH_OSS_SERVER_ENDPOINT_MODE: value,
      }, buildCodeSha),
      /PAPERBANANA_BENCH_OSS_SERVER_ENDPOINT_MODE must be exactly internal or public/,
    )
  }
  assert.throws(
    () => loadConfig({ ...validEnv, PAPERBANANA_BENCH_OSS_SERVER_ENDPOINT_MODE: 'direct' }),
    /PAPERBANANA_BENCH_OSS_SERVER_ENDPOINT_MODE must be exactly internal or public/,
  )
  assert.throws(() => loadConfig(benchmarkEnv, 'a'.repeat(40)), /PAPERBANANA_BUILD_PROVENANCE_MISMATCH/)
  assert.throws(() => loadConfig({ ...validEnv, PAPERBANANA_BENCH_API_ENABLED: 'true' }), /PAPERBANANA_CODE_SHA|PAPERBANANA_BENCH/)
})

test('startup config requires the internal gateway token', () => {
  assert.throws(
    () => loadConfig({ ...validEnv, PAPERBANANA_GATEWAY_TOKEN: '' }),
    /PAPERBANANA_GATEWAY_TOKEN is required/,
  )
})

test('startup config rejects multi-replica mode until job leases exist', () => {
  assert.throws(
    () => loadConfig({ ...validEnv, PAPERBANANA_SINGLE_REPLICA: 'false' }),
    /PAPERBANANA_SINGLE_REPLICA=true is required/,
  )
})

test('object storage is mandatory without a selectable fallback mode', () => {
  assert.equal('strictObjectStorage' in loadConfig(validEnv), false)
})

test('startup config requires Mongo and private OSS settings', () => {
  for (const name of ['MONGODB_URI', 'PAPERBANANA_BUCKET', 'OSS_REGION', 'OSS_ACCESS_KEY_ID', 'OSS_ACCESS_KEY_SECRET']) {
    assert.throws(
      () => loadConfig({ ...validEnv, [name]: '' }),
      new RegExp(`${name} is required`),
    )
  }
})

test('startup config defaults the business database and never enables path-style OSS', () => {
  const config = loadConfig({ ...validEnv, MONGODB_BUSINESS_DB: '' })

  assert.equal(config.mongodb.database, 'paperbanana_business')
  assert.equal(config.oss.region, 'oss-cn-hongkong')
  assert.equal(config.oss.bucket, 'paperbanana-private')
  assert.equal(config.oss.pathStyle, false)
})

test('startup config provides bounded admission and readiness defaults', () => {
  const config = loadConfig(validEnv)

  assert.deepEqual(config.admission, {
    maxActive: 8,
    maxPending: 2,
    maxPerOwner: 5,
    maxPerIp: 40,
  })
  assert.equal(config.readinessProbeTimeoutMs, 2000)
  assert.equal(config.referenceImageMaxBytes, REFERENCE_UPLOAD_PLATFORM.maxBytes)
  assert.equal(config.referenceImageMaxCount, REFERENCE_UPLOAD_PLATFORM.maxCount)
  assert.equal(config.referenceImageMaxTotalBytes, REFERENCE_UPLOAD_PLATFORM.maxTotalBytes)
  assert.equal(config.providerImageMaxBytes, 20 * 1024 * 1024)
})

test('startup config rejects unsafe admission and readiness bounds', () => {
  const invalid = [
    ['PAPERBANANA_MAX_ACTIVE_JOBS', '0'],
    ['PAPERBANANA_MAX_ACTIVE_JOBS', '65'],
    ['PAPERBANANA_MAX_PENDING_JOBS', '-1'],
    ['PAPERBANANA_MAX_PENDING_JOBS', '33'],
    ['PAPERBANANA_MAX_JOBS_PER_OWNER', '0'],
    ['PAPERBANANA_MAX_JOBS_PER_IP', '41'],
    ['PAPERBANANA_READINESS_PROBE_TIMEOUT_MS', '99'],
    ['PAPERBANANA_READINESS_PROBE_TIMEOUT_MS', '10001'],
    ['PAPERBANANA_MAX_REFERENCE_BYTES', '0'],
    ['PAPERBANANA_MAX_REFERENCE_BYTES', String(REFERENCE_UPLOAD_PLATFORM.maxBytes + 1)],
    ['PAPERBANANA_MAX_REFERENCE_BYTES', String(20 * 1024 * 1024)],
    ['PAPERBANANA_MAX_REFERENCE_IMAGES', String(REFERENCE_UPLOAD_PLATFORM.maxCount + 1)],
    ['PAPERBANANA_MAX_REFERENCE_IMAGES', '1.5'],
    ['PAPERBANANA_MAX_REFERENCE_TOTAL_BYTES', 'invalid'],
    ['PAPERBANANA_MAX_REFERENCE_TOTAL_BYTES', '1.5'],
    ['PAPERBANANA_MAX_REFERENCE_TOTAL_BYTES', '0'],
    ['PAPERBANANA_MAX_REFERENCE_TOTAL_BYTES', String(REFERENCE_UPLOAD_PLATFORM.maxTotalBytes + 1)],
    ['PAPERBANANA_MAX_PROVIDER_IMAGE_BYTES', String(5 * 1024 * 1024 - 1)],
    ['PAPERBANANA_MAX_PROVIDER_IMAGE_BYTES', String(50 * 1024 * 1024 + 1)],
  ]

  for (const [name, value] of invalid) {
    assert.throws(() => loadConfig({ ...validEnv, [name]: value }), new RegExp(name))
  }
})

test('deployment template reference limits match the shared upload contract and startup parser', () => {
  const template = readFileSync(new URL('../../../deploy/hk-single-host/scripts/generate-runtime-secrets.sh', import.meta.url), 'utf8')
  const env = { ...validEnv }
  for (const [key, expected] of Object.entries({
    PAPERBANANA_MAX_REFERENCE_IMAGES: REFERENCE_UPLOAD_PLATFORM.maxCount,
    PAPERBANANA_MAX_REFERENCE_BYTES: REFERENCE_UPLOAD_PLATFORM.maxBytes,
    PAPERBANANA_MAX_REFERENCE_TOTAL_BYTES: REFERENCE_UPLOAD_PLATFORM.maxTotalBytes,
  })) {
    const value = template.match(new RegExp(`^${key}=(\\d+)$`, 'm'))?.[1]
    assert.equal(Number(value), expected, key)
    Object.assign(env, { [key]: value })
  }
  assert.doesNotThrow(() => loadConfig(env))
})

test('startup config requires distinct internal and public OSS endpoints', () => {
  for (const env of [
    { ...validEnv, OSS_INTERNAL_ENDPOINT: '' },
    { ...validEnv, OSS_PUBLIC_ENDPOINT: '' },
    { ...validEnv, OSS_PUBLIC_ENDPOINT: validEnv.OSS_INTERNAL_ENDPOINT },
    { ...validEnv, OSS_INTERNAL_ENDPOINT: validEnv.OSS_PUBLIC_ENDPOINT },
    { ...validEnv, OSS_PUBLIC_ENDPOINT: 'http://127.0.0.1:9000' },
    { ...validEnv, OSS_PUBLIC_ENDPOINT: 'https://oss-cn-hongkong.aliyuncs.com:8443/' },
  ]) {
    assert.throws(() => loadConfig(env), /OSS_(INTERNAL|PUBLIC)_ENDPOINT/)
  }

  const config = loadConfig(validEnv)
  assert.equal(config.oss.internalEndpoint, validEnv.OSS_INTERNAL_ENDPOINT)
  assert.equal(config.oss.publicEndpoint, validEnv.OSS_PUBLIC_ENDPOINT)
})

test('Hong Kong routing requires the fixed private proxy, reviewed exact hosts and SG mode', () => {
  const env = {...validEnv, PAPERBANANA_PROVIDER_EGRESS_MODE:'sg-required', PAPERBANANA_SG_PROXY_URL:'http://10.77.0.2:3128', PAPERBANANA_HK_PROXY_URL:'http://10.78.0.1:3128', PAPERBANANA_PROVIDER_HK_HOSTS:'openrouter.ai,api.x.ai'}
  assert.deepEqual(loadConfig(env).providerEgress, {mode:'sg-required',proxyUrl:'http://10.77.0.2:3128',directHosts:['tokendance.space','ark.cn-beijing.volces.com'],hongkong:{proxyUrl:'http://10.78.0.1:3128',hosts:['openrouter.ai','api.x.ai']}})
  for (const hosts of ['', '*', 'api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'api.bfl.ai.evil.example', 'openrouter.ai,openrouter.ai', 'https://openrouter.ai', 'openrouter.ai:443', ' openrouter.ai', 'api.fireworks.ai']) {
    assert.throws(()=>loadConfig({...env,PAPERBANANA_PROVIDER_HK_HOSTS:hosts}), /PAPERBANANA_PROVIDER_HK_HOSTS/)
  }
  for (const url of ['', 'http://10.77.0.1:3128', 'http://10.78.0.1:3128/path', 'http://user:secret@10.78.0.1:3128', 'http://10.78.0.1:3128?x=1', 'https://10.78.0.1:3128']) {
    assert.throws(()=>loadConfig({...env,PAPERBANANA_HK_PROXY_URL:url}), /PAPERBANANA_HK_PROXY_URL/)
  }
  assert.throws(()=>loadConfig({...env,PAPERBANANA_PROVIDER_EGRESS_MODE:'disabled'}), /PAPERBANANA_PROVIDER_HK_HOSTS/)
  assert.throws(()=>loadConfig({...env,PAPERBANANA_HK_PROXY_URL:undefined}), /PAPERBANANA_HK_PROXY_URL/)
  assert.throws(()=>loadConfig({...env,PAPERBANANA_PROVIDER_HK_HOSTS:undefined}), /PAPERBANANA_PROVIDER_HK_HOSTS/)
  assert.deepEqual(loadConfig({...validEnv,PAPERBANANA_PROVIDER_DIRECT_HOSTS:'api.fireworks.ai'}).providerEgress,{mode:'disabled',directHosts:['api.fireworks.ai']})
})


test('eight running plus thirty-two queued tasks can share NAT without merging account quotas',()=>{
 const c=loadConfig({...validEnv,PAPERBANANA_MAX_ACTIVE_JOBS:'8',PAPERBANANA_MAX_PENDING_JOBS:'32',PAPERBANANA_MAX_JOBS_PER_OWNER:'2',PAPERBANANA_MAX_JOBS_PER_IP:'40'});
 assert.deepEqual(c.admission,{maxActive:8,maxPending:32,maxPerOwner:2,maxPerIp:40});
});
