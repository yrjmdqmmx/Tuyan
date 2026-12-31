import { candidateConcurrency } from './execution-concurrency.js'
import { createUniversalTransport } from './universal-transport.js'
import { createUniversalRuntime } from './universal-adapters.js'
import { ensureJobHistoryIndexes } from './job-history.js'
import { createImageLibrary } from './image-library.js'
import { createTokenDanceService } from './tokendance-service.js'
import { createProviderWorkflow } from './provider-workflow.js'
import type { Db } from 'mongodb'
import { createAdminOperations } from './admin-operations.js'
import path from 'node:path'
import { createHash } from 'node:crypto'

import { loadConfig } from './config.js'
import { loadBuildProvenance } from './build-provenance.js'
import { createMongoBenchmarkRepository, verifyScientificV2EvidenceMetadata } from './benchmark-repository.js'
import { createBenchmarkService } from './benchmark-service.js'
import { createFileOnlyV3Service } from './scientific-v3-service.js'
import { configureCoreServices } from './core-services.js'
import { listenWithCleanup } from './listen.js'
import { createLogger } from './logger.js'
import { createMongoAdapter } from './mongo-adapter.js'
import { createOssAdapter } from './oss-adapter.js'
import { createProviderEgress } from './provider-egress.js'
import { prepareRuntime } from './runtime.js'
import { createServer, type CoreHandler } from './server.js'
import { createScientificV2RegistryAuthority } from './scientific-v2-production-bridge.js'
import { createGracefulShutdown } from './shutdown.js'
import { createProcessObservation, operationalMetrics } from './operational-metrics.js'
import { createDatabaseObservation } from './operations-snapshot.js'
import { createOperationsRead } from './operations-read.js'

const serviceName = 'paperbanana-api'
const version = '0.1.0'
const logger = createLogger()

async function main(): Promise<void> {
  const buildProvenance = await loadBuildProvenance()
  const config = loadConfig(process.env, buildProvenance.codeSha)
  const operationsEnabled = process.env.PAPERBANANA_OPERATIONS_ENABLED === 'true'
  const operationsToken = operationsEnabled ? process.env.PAPERBANANA_OPERATIONS_TOKEN?.trim() : undefined
  if (operationsEnabled && (!operationsToken || operationsToken.length < 32 || [config.gatewayToken, config.adminToken, config.adminTransportToken].includes(operationsToken))) {
    throw new Error('PAPERBANANA_OPERATIONS_TOKEN must be a separate read-only token of at least 32 characters')
  }
  process.env.RESVG_WASM_PATH ||= path.join(process.cwd(), 'node_modules/@resvg/resvg-wasm/index_bg.wasm')

  const mongo = createMongoAdapter(config.mongodb)
  const oss = createOssAdapter(config.oss)
  const imageLibrary = createImageLibrary({ db: mongo.db, transaction: mongo.transaction, bucket: () => oss.bucket(config.oss.bucket) })
  const imageLibraryEnabled = ['1', 'true', 'yes', 'on'].includes(String(process.env.PAPERBANANA_IMAGE_LIBRARY_ENABLED || '').trim().toLowerCase())
  const providerEgress = createProviderEgress(config.providerEgress)
  let configureDeletionCleanup: (cleanup: (userId: string) => Promise<void>) => void = () => {}
  let coreLifecycle = {
    stop() {},
    async drain() {},
  }
  const tokenDance = createTokenDanceService({ db: mongo.db, fetcher: providerEgress.fetch, secret: process.env.TOKENDANCE_ENCRYPTION_KEY, callbackUrl: process.env.TOKENDANCE_CALLBACK_URL, managementKey: process.env.TOKENDANCE_MANAGEMENT_KEY, applicationId: process.env.TOKENDANCE_APPLICATION_ID })
  const providerWorkflow = createProviderWorkflow({ db: mongo.db, service: tokenDance })
  const runtime = await prepareRuntime({
    reconcileExecution: providerWorkflow.reconcile,
    mongo,
    oss,
    providerEgress,
    configureServices: configureCoreServices,
    async loadHandler() {
      const core = await import('./core-entry.mjs')
      const transport = createUniversalTransport({officialFetch: providerEgress.fetch})
      core.configureAssetTransport(transport)
      core.configureRuntimeFetch(providerEgress.fetch)
      core.configureUniversalRuntime(createUniversalRuntime({transport}))
      core.configureJobAdmission(config.admission)
      core.configureImageLibrary(imageLibrary, imageLibraryEnabled)
      await imageLibrary.ensureIndexes()
      await ensureJobHistoryIndexes(mongo.db)
      configureDeletionCleanup = core.configureAccountDeletionDataCleanup
      core.startAccountDeletionSweep()
      coreLifecycle = {
        stop() {
          core.stopJobAdmission()
          core.stopAccountDeletionSweep()
        },
        drain: core.drainJobAdmission,
      }
      return core.default as unknown as CoreHandler
    },
    logger,
    readinessProbeTimeoutMs: config.readinessProbeTimeoutMs,
  })

  const core = await import('./core-entry.mjs')
  core.configureProviderWorkflow(providerWorkflow)
  await tokenDance.ensureIndexes()
  await providerWorkflow.ensureIndexes()
  let removeBenchmarkData = async (_userId: string) => {}
  configureDeletionCleanup(async userId => { await tokenDance.eraseUserData(userId); await providerWorkflow.remove(userId); await removeBenchmarkData(userId) })
  let adminBenchmarkDb: Db | undefined
  let benchmarkService: ReturnType<typeof createBenchmarkService> | undefined =
    !config.benchmark && process.env.TUYAN_V3_RELEASE_FILE
      ? createFileOnlyV3Service(process.env.TUYAN_V3_RELEASE_FILE)
      : undefined
  let closeBenchmark = async () => {}
  let benchmarkReady = !config.benchmark
  let benchmarkProbe = async () => {}
  if (config.benchmark) {
    const benchmarkMongo = createMongoAdapter(config.benchmark.mongodb)
    const benchmarkOss = createOssAdapter(config.benchmark.oss)
    try {
      await benchmarkMongo.connect()
      await Promise.all([benchmarkMongo.probe(), benchmarkOss.probe()])
      const benchmarkBucket = benchmarkOss.bucket(config.benchmark.oss.bucket)
      const verifyBenchmarkEvidence = async (key: string, expectedHash: string, options: { signal?: AbortSignal; timeoutMs?: number } = {}) => {
        const content = key.startsWith('bench/scientific-v2/')
          ? await benchmarkBucket.readFileExactRanges(key, config.providerImageMaxBytes, options)
          : await benchmarkBucket.readFile(key, config.providerImageMaxBytes, options) as Buffer
        if (createHash('sha256').update(content).digest('hex') !== expectedHash) throw new Error('BENCHMARK_EVIDENCE_HASH_MISMATCH')
        if (key.startsWith('bench/scientific-v2/')) {
          verifyScientificV2EvidenceMetadata(key, expectedHash, await benchmarkBucket.headFile(key))
        }
      }
      const verifyScientificReviewEvidence = async (key: string, expectedHash: string) => {
        verifyScientificV2EvidenceMetadata(key, expectedHash, await benchmarkBucket.headFile(key))
      }
      const readBenchmarkOperatorReport = async (key: string, maxBytes: number) => benchmarkBucket.readFile(key, maxBytes) as Promise<Uint8Array>
      const benchmarkRepository = createMongoBenchmarkRepository(
        benchmarkMongo.db,
        () => new Date(),
        verifyBenchmarkEvidence,
        config.benchmark.codeSha,
        readBenchmarkOperatorReport,
        {
          operatorReportSecret: config.benchmark.reviewSigningSecret,
          requireRegistryAuthority: true,
          async assertAccountAcceptingWork(userId: string, expectedGeneration?: string | void) {
            const head = await mongo.db.collection('paperbanana_account_deletions').findOne({ _id: `user:${userId}` } as any)
            const generation = head?.accountGeneration || ''
            if ((head && !(head.contractVersion === 3 && head.status === 'active')) || (expectedGeneration !== undefined && expectedGeneration !== generation)) {
              throw new Error('ACCOUNT_DELETION_IN_PROGRESS')
            }
            return generation
          },
          verifyReviewEvidence: verifyScientificReviewEvidence,
        },
      )
      await benchmarkRepository.ensureSuite()
      adminBenchmarkDb = benchmarkMongo.db
      removeBenchmarkData = async (userId) => {
        await benchmarkMongo.db.collection('paperbanana_benchmark_prompt_submissions').deleteMany({ userId })
      }
      const signEvidence = (key: string) => benchmarkBucket.getDownloadUrl(key, 15 * 60)
      benchmarkService = createBenchmarkService({
        repository: benchmarkRepository,
        signEvidence,
        v3Oss: {
          headFile: benchmarkBucket.headFile,
          readFile: benchmarkBucket.readFile,
          signEvidence,
        },
        verifyEvidence: verifyBenchmarkEvidence,
      })
      benchmarkReady = true
      benchmarkProbe = async () => { await Promise.all([benchmarkMongo.probe(), benchmarkOss.probe()]) }
      closeBenchmark = () => benchmarkMongo.close()
    } catch (error) {
      await benchmarkMongo.close().catch(() => {})
      await runtime.close().catch(() => {})
      throw error
    }
  }
  const processObservation = operationsEnabled ? createProcessObservation() : undefined
  const databaseObservation = createDatabaseObservation(mongo.db)
  const closeAll = async () => {
    processObservation?.close()
    await imageLibrary.stop()
    let failure: unknown
    try { await closeBenchmark() } catch (error) { failure = error }
    try { await runtime.close() } catch (error) { failure ||= error }
    if (failure) throw failure
  }
  const readinessProbe = async () => {
    const base = await runtime.readinessProbe()
    try { await benchmarkProbe(); benchmarkReady = true } catch { benchmarkReady = false }
    return { ...base, ready: base.ready && benchmarkReady, dependencies: { ...(base.dependencies || {}), benchmark: benchmarkReady ? 'ready' : 'unavailable' } }
  }
  const healthSnapshot = () => {
    const base = runtime.healthSnapshot()
    return { ...base, ready: base.ready && benchmarkReady, dependencies: { ...(base.dependencies || {}), benchmark: benchmarkReady ? 'ready' : 'unavailable' } }
  }

  const adminOperations = createAdminOperations({ db: mongo.db, benchmarkDb: adminBenchmarkDb,
    publicJob: async (jobId) => await runtime.handler({ request: { method: 'POST' }, body: { action: 'getJob', jobId, gatewayToken: config.gatewayToken }, headers: {}, response: { setHeader() {}, status() {} } }) as Record<string, any>,
  })
  try { await adminOperations.ensureIndexes() }
  catch (error) {
    coreLifecycle.stop()
    await closeAll().catch(() => {})
    throw error
  }
  // Existing managed images keep expiring even when new admission is disabled.
  imageLibrary.start()
  const server = createServer({
    adminOperations,
    tokenDance, providerWorkflow, resumeTokenDanceJob: core.resumeTokenDanceJob, requiresTokenDanceCredential: core.requiresTokenDanceCredential, requiresCustomCredential: core.requiresCustomCredential,
    handler: runtime.handler,
    readinessProbe,
    healthSnapshot,
    ...(operationsEnabled ? { operationsRead: createOperationsRead(mongo.db), operationsSnapshot: async () => ({
      version: 1, sampledAt: new Date().toISOString(), codeSha: buildProvenance.codeSha,
      metrics: operationalMetrics.snapshot(), admission: core.getJobAdmissionState(),
      limits: { ...config.admission, candidateConcurrency: candidateConcurrency(6, {}), singleReplica: config.singleReplica },
      process: processObservation!.snapshot(), database: await databaseObservation(),
      dependencies: healthSnapshot().dependencies,
    }) } : {}),
    config: { gatewayToken: config.gatewayToken, adminToken: config.adminToken, adminTransportToken: config.adminTransportToken, benchmarkDiscoveryToken: config.benchmarkDiscoveryToken, operationsToken, serviceName, version },
    logger,
    benchmarkService,
    ...(config.benchmark ? {
      async prepareScientificV2RegistryAuthority() {
        return createScientificV2RegistryAuthority({
          codeSha: config.benchmark!.codeSha,
          secret: config.benchmark!.reviewSigningSecret,
          async loadCurrentRegistry() {
            return runtime.handler({
              request: { method: 'POST' },
              body: { action: 'modelRegistry', gatewayToken: config.gatewayToken },
              headers: {},
              response: { setHeader() {}, status() {} },
            })
          },
        }) as unknown as Record<string, unknown>
      },
    } : {}),
  })

  const shutdown = createGracefulShutdown({
    server,
    stopAdmission: coreLifecycle.stop,
    drainJobs: coreLifecycle.drain,
    closeRuntime: closeAll,
    logger,
    forceExit(code) { process.exit(code) },
  })
  const handleSignal = (signal: string) => {
    void shutdown(signal).catch((error) => {
      logger.error('graceful shutdown failed', error)
      process.exitCode = 1
    })
  }
  process.on('SIGTERM', handleSignal)
  process.on('SIGINT', handleSignal)

  await listenWithCleanup(server, config.port, config.host, closeAll)
  logger.info('service listening', { service: serviceName, host: config.host, port: config.port })
}

// The packaged smoke imports the same exporter used by the HTTP handler without
// opening a Mongo connection. Executing the server entrypoint starts the service.
export { exportFigure } from './figure-export.js'
if (typeof module === 'undefined' || require.main === module) void main().catch((error) => {
  logger.error('startup failed', error)
  process.exitCode = 1
})
