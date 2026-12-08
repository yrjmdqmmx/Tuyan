import {createRefineRuntime as createRuntime} from '../../../../test-support/refine-runtime.mjs'
import type {UniversalTransport} from '../../src/universal-transport.js'

type FixtureCore = {
  configureAssetTransport(transport: Pick<UniversalTransport, 'request'>): void
  fetchWithRetry(url: string, options: RequestInit, label: string, attempts: number): Promise<Response>
  readResponseWithLimit(response: Response, limit: number, label: string): Promise<Buffer>
}

// Route asset GETs to the same offline fixture that supplies the model response.
export function installFixtureAssets(core: FixtureCore) {
  core.configureAssetTransport({async request(input) {
    const response = await core.fetchWithRetry(input.url, {method:'GET', redirect:'error'}, 'fixture asset', 1)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return {status:response.status, headers:response.headers, bytes:await core.readResponseWithLimit(response, input.maxResponseBytes, 'fixture asset')}
  }})
}

export async function createRefineRuntime(...args: Parameters<typeof createRuntime>) {
  const runtime = await createRuntime(...args)
  // The shared fixture declares a subset of its dynamically bundled Core exports.
  const legacy = runtime.legacy as typeof runtime.legacy & FixtureCore & {default: import('../../src/server.js').CoreHandler}
  installFixtureAssets(legacy)
  return {...runtime, legacy}
}
