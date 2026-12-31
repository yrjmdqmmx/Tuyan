import type { ThinkingSnapshotRole } from '../../../packages/types/src/thinking.js'
import {runPlusOptimize,readPlusOptimize} from './plus-optimize.js'
import {createPlusBudget} from './plus-budget.js'
import { operationalMetrics } from './operational-metrics.js'
import {plusThinking,plusPhase,resolvePlusPlan,type PlusPhase} from './plus-plan.js'
import {sourceProtocolMismatch,assertSourceProtocolTask,type SourceProtocolSnapshot} from './source-provenance.js'
import { normalizeUniversalRoute, universalCredential, UniversalApiError } from '../../../packages/api/src/universal-api.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { createHash, randomUUID } from 'node:crypto'
import type { Db } from 'mongodb'
import { isLocalInputFailure, publicExecutionFailure } from '../../../packages/api/src/execution-errors.js'
import { TokenDanceError } from '../../../packages/api/src/tokendance.js'
import { auditedChannelContract } from '../../../packages/api/src/audited-channel-contracts.js'
import type { createTokenDanceService } from './tokendance-service.js'

type ConnectionService = ReturnType<typeof createTokenDanceService>
type Task = { bailianAsync?: boolean; sourceProtocol?: SourceProtocolSnapshot; admissionVersion?: 1; jobId: string; kind: string; body: any; routeSecrets: Record<string, string>; numCandidates?: number; maxCriticRounds?: number }
type FatalState = { error?: unknown; onFatal?: (error: unknown) => void }
type Context = { task: Task; scope: string; counts: Map<string, number>; fatal: FatalState; stepId?: string; stageDefault?: ThinkingSnapshotRole; thinkingRole?: 'main' | 'vision' | 'image'; plusPhase?:PlusPhase }
const version = 'tokendance-workflow-v2-reference-budget'
const isReferenceValidationError = isLocalInputFailure

function uncertainCallError(error: unknown) {
  const cause = error instanceof Error ? error : new Error(String(error))
  const uncertainty = { uncertain: true, requestState: 'unknown', recoveryAction: 'review_request' }
  try { return Object.assign(cause, uncertainty) }
  catch { return Object.assign(new Error(cause.message, { cause }), uncertainty) }
}

function stopCalls(current: Context, error: unknown) {
  if (!current.fatal.error) {
    current.fatal.error = error
    current.fatal.onFatal?.(error)
  }
}

function assertCallsAllowed(current: Context) {
  if (current.fatal.error) throw Object.assign(new Error('任务已暂停，未发起新的模型调用。', { cause: current.fatal.error }), { workflowStopped: true, requestState: 'not_sent' })
}

/** Paid calls are durably claimed BEFORE transport and committed AFTER their
 * complete result is stored. An abandoned claim is never automatically retried. */
export function createProviderWorkflow({ db, service, now = () => Date.now(), plusEnabled=process.env.PAPERBANANA_PLUS_PREPARED==='true' }: { db: Db; service: ConnectionService; now?: () => number; plusEnabled?:boolean }) {
  const context = new AsyncLocalStorage<Context>()
  const plusBudget = createPlusBudget(db)
  const instanceId = randomUUID()
  const queued = new Map<string, ReturnType<typeof setInterval>>()
  function stopQueueLease(id:string) {
    clearInterval(queued.get(id))
    queued.delete(id)
  }
  function renewQueueLease(id:string) {
    stopQueueLease(id)
    const timer=setInterval(async()=>{
      try {
        const renewed=await executions.updateOne({_id:id,state:'queued',instanceId,expiresAt:{$gt:new Date(now())}},
          {$set:{leaseUntil:new Date(now()+45_000)}})
        if(!renewed.matchedCount && queued.get(id)===timer)stopQueueLease(id)
      } catch { operationalMetrics.increment('workflow.queue_lease_failed') }
    },10_000)
    timer.unref()
    queued.set(id,timer)
  }
  const executions = db.collection<any>('paperbanana_provider_executions')
  const steps = db.collection<any>('paperbanana_provider_steps')
  const chunks = db.collection<any>('paperbanana_provider_step_chunks')
  const jobs = db.collection<any>('paperbanana_jobs')
  // New audited models need durable calls even when older clients omit thinkingConfig.
  const refreshedChannel = (task: Task) => ['main', 'vision'].map(role => {
    const route = task.body.modelRoutes?.[role]
    const provider = route?.accessProvider || task.body.provider
    const model = route?.modelId || task.body[role === 'main' ? 'mainModelName' : 'referenceVisionModelName']
    return auditedChannelContract(provider, model)?.refreshAccounting ? provider : undefined
  }).find(Boolean)
  const managedChannel = (task: Task) => ['runware','tokenhub','xiaomi','sensenova','stepfun','qianfan','iflytek','longcat', 'antling','novita','xai','fal','replicate','bfl','custom','tokendance'].find(channel => Boolean(task.routeSecrets[channel])) || (task.bailianAsync ? 'bailian' : undefined) || refreshedChannel(task) || (task.body.thinkingSnapshot ? Object.keys(task.routeSecrets).find(channel => Boolean(task.routeSecrets[channel])) : undefined)
  const isManaged = (task: Task) => Boolean(managedChannel(task) || task.body.thinkingSnapshot)
  const expires = () => new Date(now() + 7 * 86400_000)
  async function acceptingData(userId: string) {
    try { await service.accepting(userId) }
    catch (error: any) {
      if (error?.name === 'TokenDanceError' && error.status === 409) {
        for (const collection of [executions, steps, chunks]) await collection.deleteMany({ userId })
      }
      throw error
    }
  }
  async function writeResult(id: string, userId: string, output: any) {
    await acceptingData(userId)
    const text = JSON.stringify(output), size = 512 * 1024, count = Math.ceil(text.length / size)
    if (count > 200) throw new TokenDanceError(502, '模型结果超过任务恢复存储限制。', 'review_request', 0, true)
    const rows = Array.from({ length: count }, (_, i) => ({ _id: `${id}:${i}`, userId, expiresAt: expires(), data: service.cipher!.seal(text.slice(i * size, (i + 1) * size), `${id}:${i}`) }))
    if (rows.length) await chunks.insertMany(rows)
    await acceptingData(userId)
    return count
  }
  async function readResult(id: string, count: number) {
    const parts = []
    for (let i = 0; i < count; i++) {
      const row = await chunks.findOne({ _id: `${id}:${i}` })
      if (!row) throw new TokenDanceError(409, '恢复结果已过期或不完整，请核对原任务。', 'review_request', 0, true)
      parts.push(service.cipher!.open(row.data, `${id}:${i}`))
    }
    return JSON.parse(parts.join(''))
  }
  async function call<T>(descriptor: unknown, operation: () => Promise<T>, role?: 'main'|'vision'|'image', stageDefault?: ThinkingSnapshotRole): Promise<T> {
    const current = context.getStore()
    if (!current || current.task.kind==='optimize') return operation()
    assertCallsAllowed(current)
    const thinkingRole = role || (Array.isArray(descriptor) ? ({text:'main',vision:'vision',image:'image'} as const)[descriptor[0] as 'text'|'vision'|'image'] : undefined)
    const phase=Array.isArray(descriptor)&&descriptor[0]==='materials'?'material':current.plusPhase
    if (current.task.body.plusPreset) stageDefault = undefined
    const thinking = stageDefault ?? plusThinking(current.task.body,thinkingRole ? current.task.body.thinkingSnapshot?.roles?.[thinkingRole] : undefined,thinkingRole,phase)
    if (thinking && Array.isArray(descriptor) && (thinking.provider !== descriptor[1] || thinking.modelId !== descriptor[2])) throw Object.assign(new Error('模型调用与原任务思考配置不一致，未发送。'), {name:'ThinkingConfigValidationError',localInputFailure:true,requestState:'not_sent'})
    // Keep descriptors byte-identical for all historical tasks.
    const digest = createHash('sha256').update(JSON.stringify(thinking ? [descriptor, {thinking}] : descriptor)).digest('hex')
    const occurrence = current.counts.get(digest) || 0
    current.counts.set(digest, occurrence + 1)
    const id = `${current.task.jobId}:${current.scope}:${digest}:${occurrence}`
    const existing = await steps.findOne({ _id: id })
    if (existing?.state === 'complete') { operationalMetrics.increment('workflow.cache_hit'); return readResult(id, existing.chunks) }
    if (existing && !['rejected','awaiting'].includes(existing.state)) {
      operationalMetrics.increment('workflow.unknown_blocked')
      throw new TokenDanceError(409, '上次调用结果不确定，已暂停以避免重复扣费，请核对所用渠道的调用记录。', 'review_request', 0, true)
    }
    if (existing?.retryAt && existing.retryAt.getTime() > now()) {
      operationalMetrics.increment('workflow.retry_wait')
      throw new TokenDanceError(429, '限流等待时间尚未结束。', 'rate_limit', Math.ceil((existing.retryAt.getTime() - now()) / 1000))
    }
    if (existing) {
      const claim = await steps.updateOne({ _id: id, state: existing.state }, { $set: { state: existing.state === 'awaiting' ? 'awaiting' : 'running', startedAt: new Date(now()) } })
      if (!claim.modifiedCount) throw new TokenDanceError(409, '该调用正在处理。', 'review_request', 0, true)
    } else {
      try { await steps.insertOne({ _id: id, userId: current.task.body.userId, jobId: current.task.jobId, taskMaterialCache: Array.isArray(descriptor)&&['materials','refine-source','refine-assets'].includes(String(descriptor[0])), state: 'running', startedAt: new Date(now()), expiresAt: expires() }) }
      catch { throw new TokenDanceError(409, '该调用已被占用，请核对任务。', 'review_request', 0, true) }
    }
    try {
      // Journal preparation can yield to another candidate. Recheck just before
      // starting this operation, without interrupting already submitted work.
      assertCallsAllowed(current)
      // Composite steps (e.g. reference selection) may contain multiple paid
      // calls. Keep their own checkpoints when the enclosing step fails later.
      operationalMetrics.increment('workflow.started')
      const result = await context.run({ ...current, scope: current.scope + '/' + digest + ':' + occurrence, counts: new Map(), stepId:id, stageDefault, thinkingRole: thinkingRole || current.thinkingRole,plusPhase:phase }, operation)
      const count = await writeResult(id, current.task.body.userId, result)
      await steps.updateOne({ _id: id, state: { $in: ['running','awaiting'] } }, { $set: { state: 'complete', chunks: count, completedAt: new Date(now()) } })
      operationalMetrics.increment('workflow.completed')
      return result
    } catch (error: any) {
      if (error?.status === 429) {
        operationalMetrics.increment('workflow.rate_limit')
        operationalMetrics.observe('workflow.retry_after', Number(error.retryAfterSeconds || 0) * 1000)
      }
      const rejected = error?.managedAuthRejected || error?.workflowStopped || isReferenceValidationError(error) || (['TokenDanceError', 'UniversalApiError'].includes(error?.name) && !error.uncertain && (error.requestState === 'not_sent' || Boolean(error.recoveryAction) || error.requestState === 'rejected'))
      let failure = rejected || error?.pollOnly ? error : uncertainCallError(error)
      // Publish the fatal outcome synchronously, before any journal read/write
      // can yield or fail. Sibling candidates must not begin another paid call.
      if (!rejected || error?.managedAuthRejected || ['TokenDanceError', 'UniversalApiError'].includes(error?.name)) stopCalls(current, failure)
      try {
        const saved = await steps.findOne({_id:id})
        const polling = error?.pollOnly && !saved?.pendingFailed
        const state = polling && saved?.pending ? 'awaiting' : rejected || polling ? 'rejected' : 'unknown'
        if (state === 'unknown') {
          failure = uncertainCallError(error)
          stopCalls(current, failure)
        }
        operationalMetrics.increment(`workflow.${state}`)
        await steps.updateOne({ _id: id }, { $set: { state, retryAt: new Date(now() + (error?.retryAfterSeconds || 0) * 1000) } })
      } catch {
        operationalMetrics.increment('workflow.journal_failed')
        // The original request outcome stays unknown if its journal cannot be
        // finalized; a database error must not turn it into a safe fallback.
        failure = uncertainCallError(error)
        stopCalls(current, failure)
      }
      throw failure
    }
  }
  function taskChannel(task: Task) {
    return managedChannel(task) || Object.keys(task.routeSecrets).find(channel => Boolean(task.routeSecrets[channel])) || task.body.provider || 'tokendance'
  }
  async function saveSnapshot(task: Task) {
    if (!service.cipher) throw new TokenDanceError(503, '任务恢复加密服务尚未配置，未发起模型请求。', undefined, 0, false, 'not_sent')
    await service.accepting(task.body.userId)
    const secrets = { ...task.routeSecrets }; delete secrets.tokendance
    await executions.insertOne({ _id: task.jobId, userId: task.body.userId, state: 'queued', instanceId, version, leaseUntil:new Date(now()+45_000),
      admissionVersion: task.admissionVersion, channel: taskChannel(task), needsTokenDance: Boolean(task.routeSecrets.tokendance),
      secret: service.cipher.seal({ task: { ...task, routeSecrets: undefined }, secrets }, task.jobId), expiresAt: expires() },
    { writeConcern: { w: 'majority', j: true, wtimeoutMS: 10_000 } })
    renewQueueLease(task.jobId)
    await acceptingData(task.body.userId)
  }
  // New authenticated jobs must be recoverable BEFORE admission acknowledges
  // them. Legacy direct run() callers retain their historical checkpoint path.
  async function prepare(task: Task) {
    if(task.body.plusBilling&&!plusEnabled)throw Object.assign(new Error('Plus 模型执行尚未启用'),{name:'PlusBudgetValidationError',localInputFailure:true,requestState:'not_sent'})
    if(task.body.plusPreset)resolvePlusPlan(task.body,{allowLegacy:false})
    if (!isManaged(task) && (!task.body.userId || task.body.userId.startsWith('guest:'))) return
    task.admissionVersion = 1
    await saveSnapshot(task)
    await plusBudget.prepare(task)
    if(task.body.plusBilling)await jobs.updateOne({_id:task.jobId},{$set:{plusBilling:{version:1,operationKey:task.body.plusBilling.operationKey}}})
  }
  async function cancelPrepared(task: Task) {
    stopQueueLease(task.jobId)
    await executions.deleteOne({ _id: task.jobId, userId: task.body.userId, instanceId, admissionVersion: 1, state: 'queued' })
  }
  async function blockSourceProtocol(task: Task, claim?: Record<string, any>) {
    if(!sourceProtocolMismatch(task))return
    const message='原任务来源协议版本或原文快照不匹配，成功调用已保留；为避免重复付费，不能自动跨版本恢复，未发起新的模型请求。'
    const prior=await executions.findOne({_id:task.jobId})
    const recovery={channel:prior?.channel||task.body.provider||'unknown',canResume:false,action:'review_request',message,...(prior?.recovery?.requestState==='unknown'?{requestState:'unknown',billingStatus:'unknown'}:{requestState:'not_sent'}),billingMessage:'本次恢复未发起新调用；原调用结果与费用记录保持不变。'}
    const changed = await executions.updateOne(claim || {_id:task.jobId}, {$set:{state:'blocked',recovery}})
    if (claim && !changed.matchedCount) return
    await jobs.updateOne({_id:task.jobId},{$set:{status:'failed',error:message,recovery,updatedAt:new Date(now())}})
    assertSourceProtocolTask(task)
  }
  async function run(task: Task, operation: () => Promise<void>, onFatal?: (error: unknown) => void) {
    await blockSourceProtocol(task)
    let old = await executions.findOne({ _id: task.jobId })
    if (!old && !task.admissionVersion && !isManaged(task)) return operation()
    const userId = task.body.userId
    if (!service.cipher) throw new TokenDanceError(503, '任务恢复加密服务尚未配置，未发起模型请求。', undefined, 0, false, 'not_sent')
    await service.accepting(userId)
    const owner = randomUUID()
    if (!old) {
      // Never recreate an expired/lost admitted snapshot as a fresh paid run.
      if (task.admissionVersion) throw new TokenDanceError(409, '原任务恢复快照已过期或缺失，未发起新的模型请求。', 'review_request', 0, false, 'not_sent')
      await saveSnapshot(task)
      old = await executions.findOne({ _id: task.jobId })
    }
    await acceptingData(userId)
    stopQueueLease(task.jobId)
    const claimed = await executions.findOneAndUpdate({ _id: task.jobId, userId, version, instanceId, state: 'queued', expiresAt: { $gt: new Date(now()) } },
      { $set: { state: 'running', owner, startedAt: new Date(now()), leaseUntil: new Date(now() + 45_000) } }, { returnDocument: 'after' })
    // A stale in-memory entry must neither execute nor overwrite the current
    // owner's job state after reconciliation/resume has claimed this snapshot.
    if (!claimed) throw Object.assign(new TokenDanceError(409, '原任务正在运行或不能恢复。'), { executionClaimLost: true })
    const heartbeat = setInterval(async () => {
      try {
        const changed=await executions.updateOne({ _id: task.jobId, owner, state: 'running' }, { $set: { leaseUntil: new Date(now() + 45_000) } })
        if(!changed.matchedCount)throw Error('lease lost')
      } catch {
        operationalMetrics.increment('workflow.running_lease_failed')
        stopCalls({task,scope:'root',counts:new Map(),fatal},Object.assign(Error('任务租约续期失败，已停止新调用。'),{executionClaimLost:true}))
      }
    }, 10_000)
    heartbeat.unref()
    const fatal: FatalState = { onFatal }
    try {
      await context.run({ task, scope: 'root', counts: new Map(), fatal }, operation)
      if (fatal.error) throw fatal.error
      if (await steps.countDocuments({ jobId: task.jobId, state: { $in: ['running', 'unknown'] } })) {
        throw uncertainCallError(new Error('存在结果未确认的模型调用，任务不能认定为完成；请核对渠道调用记录。'))
      }
      const finished = await executions.updateOne({ _id: task.jobId, owner, state: 'running' }, { $set: { state: 'complete' }, $unset: { secret: '' } })
      if (!finished.matchedCount) throw Object.assign(new Error('任务租约已失效。'), {executionClaimLost:true})
      await jobs.updateOne({ _id: task.jobId }, { $unset: { recovery: '' } })
    } catch (error: any) {
      if (error?.executionClaimLost) throw error
      await acceptingData(userId)
      const unknown = await steps.countDocuments({ jobId: task.jobId, state: { $in: ['running', 'unknown'] } }) > 0
      const local = isLocalInputFailure(error) && !unknown
      const refused = error?.requestState === 'rejected' && !error?.uncertain
      const unsafe = unknown || error?.uncertain || !error?.pollOnly && !local && !refused && (!error?.recoveryAction || error.recoveryAction === 'review_request')
      const job = await jobs.findOne({ _id: task.jobId })
      // The denial only proves this one POST was refused. Recheck the entire
      // durable manifest after sibling calls have stopped before labeling the job.
      if (error?.managedAuthRejected && !unsafe && !job?.providerCalls?.length && !job?.stages?.length &&
          (await plusBudget.summary(task.jobId, userId))?.confirmedUnbilled) error.requestState = 'not_sent'
      const failure = publicExecutionFailure(error, job?.providerCalls?.length || 0, unsafe)
      // Keep all completed checkpoints, including on local validation failure.
      // Inputs are immutable: a deterministic bad input needs correction, not an
      // automatic replay. No old unknown claim is made safe by a later error.
      const recovery = { channel: old.channel || taskChannel(task), canResume: !unsafe && !local && Boolean(error?.recoveryAction) && error.recoveryAction !== 'review_request',
        action: unsafe ? 'review_request' : local ? 'change_input' : error.recoveryAction || 'check_request',
        message: local ? '本步骤在请求发出前校验失败，请调整输入或等待修复。已成功步骤保留；本次失败步骤未发起模型调用。'
          : unsafe ? '调用结果及费用尚未确认，请核对渠道记录；自动重试已停止，成功步骤已保留。' : failure.message,
        requestState: failure.requestState, billingStatus: failure.billingStatus, billingMessage: failure.billingMessage,
        retryAt: new Date(now() + (error.retryAfterSeconds || 0) * 1000), expiresAt: expires() }
      const blocked = await executions.updateOne({ _id: task.jobId, owner, state: 'running' }, { $set: { state: 'blocked', recovery } })
      if (!blocked.matchedCount) throw Object.assign(new Error('任务租约已失效。'), {executionClaimLost:true})
      await jobs.updateOne({ _id: task.jobId }, { $set: { recovery } })
      throw error
    } finally { clearInterval(heartbeat) }
  }
  async function reconcile(jobId: string, userId?: string): Promise<'missing' | 'unchanged' | 'interrupted'> {
    const row = await executions.findOne({ _id: jobId, ...(userId ? {userId} : {}) })
    if (!row) return 'missing'
    if (!['running','queued','blocked'].includes(row.state) || ['running','queued'].includes(row.state) && row.leaseUntil?.getTime() > now()) return 'unchanged'
    const claim = { _id: jobId, state: row.state, instanceId: row.instanceId, leaseUntil: row.leaseUntil }
    if (row.version !== version) {
      // Request descriptors changed when URLs became budgeted inline images.
      // Never mistake an old paid checkpoint for a new, uncalled request.
      const recovery = { channel: row.channel || 'tokendance', canResume: false, action: 'review_request', requestState: 'unknown', billingStatus: 'unknown',
        message: '该任务使用旧执行版本，已保留成功步骤。升级后不能安全自动重放，请先核对原调用记录及费用。', expiresAt: row.expiresAt }
      const changed = await executions.updateOne(claim, { $set: { state: 'blocked', recovery } })
      if (changed.modifiedCount) await jobs.updateOne({ _id: jobId }, { $set: { status: 'failed', retryable: false, error: recovery.message, recovery, updatedAt: new Date(now()) } })
      return changed.modifiedCount ? 'interrupted' : 'unchanged'
    }
    if (!row.secret || row.expiresAt?.getTime() <= now()) {
      const recovery = { channel: row.channel || 'tokendance', canResume: false, action: 'review_request',
        message: '原任务恢复快照已过期或缺失，不能继续执行；请核对已有结果及调用记录。', expiresAt: row.expiresAt }
      const changed = await executions.updateOne(claim, { $set: { state: 'blocked', recovery } })
      if (changed.modifiedCount) await jobs.updateOne({ _id: jobId }, { $set: { status: 'failed', retryable: false, error: recovery.message, recovery, updatedAt: new Date(now()) } })
      return changed.modifiedCount ? 'interrupted' : 'unchanged'
    }
    if(row.secret&&service.cipher){
      const snapshot=service.cipher.open(row.secret,jobId)
      if (sourceProtocolMismatch(snapshot.task)) {
        try { await blockSourceProtocol(snapshot.task, claim) }
        catch (error: any) {
          if (error?.name === 'SourceProtocolVersionError') return 'interrupted'
          throw error
        }
        return 'unchanged'
      }
    }
    if (row.state === 'blocked') return 'unchanged'
    if (row.state === 'queued' && row.instanceId === instanceId && queued.has(jobId)) return 'unchanged'
    const uncertain = await steps.countDocuments({ jobId, state: { $in: ['running', 'unknown'] } })
    const neverStarted = row.admissionVersion === 1 && !row.startedAt && await steps.countDocuments({ jobId }) === 0
    const recovery = { channel: row.channel || 'tokendance', canResume: uncertain === 0, action: uncertain ? 'review_request' : 'resume',
      message: uncertain ? '服务中断时存在未确认调用，请核对记录。'
        : neverStarted ? '服务中断时原任务尚未开始；可继续原任务，无需重新提交。' : '服务曾中断，可从已保存步骤恢复。',
      ...(uncertain ? { requestState: 'unknown', billingStatus: 'unknown' }
        : neverStarted ? { requestState: 'not_sent', billingStatus: 'not_called', billingMessage: '此任务尚未发起模型调用。' } : {}), expiresAt: row.expiresAt }
    const updated = await executions.updateOne(claim, { $set: { state: 'blocked', recovery } })
    if (updated.modifiedCount) await jobs.updateOne({ _id: jobId }, { $set: { status: 'failed', retryable: false, error: recovery.message, recovery } })
    return updated.modifiedCount ? 'interrupted' : 'unchanged'
  }
  return {
    async optimize(body:any,operation:(input:any)=>Promise<any>){
      if(!plusEnabled||!service.cipher)return {code:503,businessCode:'PLUS_CORE_NOT_PREPARED',requestState:'not_sent'}
      return runPlusOptimize(body,plusBudget,(task,stepId)=>{
        const current:Context={task,stepId,scope:'optimize',counts:new Map(),fatal:{},thinkingRole:'main'}
        return context.run(current,()=>operation(task.body))
      },writeResult)
    },
    readOptimize:(id:string,userId:string)=>readPlusOptimize(id,userId,plusBudget,readResult),
    plusManagedAvailable:()=>plusEnabled,
    plusBailianWorkspace:()=>context.getStore()?.task.body.plusBilling?.bailianWorkspace,
    async transportAuthRejected() {
      const current=context.getStore()
      return Boolean(current && await plusBudget.notSent(current.task,current.stepId,{authRejected:true}))
    },
    transportNotSent:async()=>{const current=context.getStore();if(current)await plusBudget.notSent(current.task,current.stepId)},
    beforeTransport:async (url:string,init:RequestInit|undefined)=>{const current=context.getStore();if(current)assertCallsAllowed(current);return current?plusBudget.claim(current.task,current.stepId,url,init):init},
    async bindBailianTask(model:string,taskId:string){
      const current=context.getStore()
      if(!current)throw new Error('百炼任务缺少活动步骤。')
      await plusBudget.bindBailianTask(current.task,current.stepId,model,taskId)
    },
    plusOperation:(userId:string,operationKey:string)=>plusBudget.find(userId,operationKey),
    billingSummary:(jobId:string,userId:string)=>plusBudget.summary(jobId,userId),
    prepare, cancelPrepared, run, call, reconcile, active:()=>Boolean(context.getStore()),
    thinkingAvailable: () => Boolean(service.cipher),
    thinking() { const current = context.getStore(); return current?.stageDefault ?? (current?.thinkingRole ? plusThinking(current.task.body,current.task.body.thinkingSnapshot?.roles?.[current.thinkingRole],current.thinkingRole,current.plusPhase) : undefined) },
    plusUsageEnabled:()=>Boolean(context.getStore()?.task.body.plusPreset),
    stage<T>(stage:string,operation:()=>Promise<T>){const current=context.getStore();return current?.task.body.plusPreset?context.run({...current,plusPhase:plusPhase(stage)},operation):operation()},
    async pending() {
      const current = context.getStore()
      if (!current?.stepId) return undefined
      const row = await steps.findOne({_id:current.stepId})
      return row?.pending ? service.cipher!.open(row.pending, current.stepId + ':pending') : undefined
    },
    async checkpoint(value: any) {
      const current = context.getStore()
      if (!current?.stepId || !service.cipher) throw new Error('任务恢复服务未配置，不能安全提交该渠道任务。')
      if (JSON.stringify(value).length > 256000) throw new Error('渠道恢复元数据超限。')
      await acceptingData(current.task.body.userId)
      const firstManagedTask=current.task.body.plusBilling&&['runware','bailian'].includes(value.provider)
      const saved = await steps.updateOne({_id:current.stepId,...(firstManagedTask?{state:'running',pending:{$exists:false}}:{})}, {$set:{pending:service.cipher.seal(value,current.stepId + ':pending'), pendingFailed:Boolean(value.failed), state:value.failed ? 'unknown' : 'awaiting'}}, {writeConcern:{w:'majority',j:true}})
      if (!saved.matchedCount) throw new Error('渠道任务检查点已失效。')
    },
    async reconcileUser(userId: string) {
      if (!userId) return
      const active = await executions.find({ userId, $or: [{ state: { $in: ['running', 'queued'] } }, { state: 'blocked', 'recovery.canResume': true, expiresAt: { $lte: new Date(now()) } }] }).limit(100).toArray()
      for (const row of active) await reconcile(row._id)
    },
    scope<T>(name: string, operation: () => Promise<T>) {
      const current = context.getStore()
      return current ? context.run({ ...current, scope: current.scope + '/' + name, counts: new Map() }, operation) : operation()
    },
    async key(original: string) { const current = context.getStore(); return current ? (await service.credential(current.task.body.userId)).key : original },
    async record(info: unknown) { const current = context.getStore(); if (current) {
      const thinking = current.stageDefault ?? (current.thinkingRole ? plusThinking(current.task.body,current.task.body.thinkingSnapshot?.roles?.[current.thinkingRole],current.thinkingRole,current.plusPhase) : undefined)
      const recorded=await plusBudget.record(current.task,current.stepId,info)??info
      if(current.task.kind==='optimize')return
      const entry=current.task.body.plusPreset?{...(recorded as object),workflowStepId:current.stepId,plusPhase:current.plusPhase}:recorded
      await jobs.updateOne({ _id: current.task.jobId }, { $addToSet: { providerCalls: thinking ? {...(entry as object), thinking} : entry } } as any)
    } },
    async finalizePlus(jobId:string,userId:string,operationKey:string){
      if(await plusBudget.find(userId,operationKey)!==jobId)throw new TokenDanceError(403,'任务不匹配。')
      const recovery={canResume:false,action:'finalized',message:'已结束任务，按已确认的调用结算。'}
      const row=await executions.findOneAndUpdate({_id:jobId,userId,state:'blocked','recovery.canResume':true},
        {$set:{state:'finalized',recovery},$unset:{secret:''}},{returnDocument:'after'})
      if(!row&&!await executions.findOne({_id:jobId,userId,state:'finalized'}))throw new TokenDanceError(409,'任务未暂停。')
      await jobs.updateOne({_id:jobId,userId},{$set:{status:'failed',recovery,updatedAt:new Date(now())}})
      return {code:0,jobId}
    },
    async resume(jobId: string, userId: string, enqueue: (task: any) => Promise<any>, customKeys?: string, operationKey?:string) {
      if(await db.collection('paperbanana_task_deletions').findOne({userId,jobId}))throw new TokenDanceError(409,'任务已彻底删除，无法恢复。')
      await service.accepting(userId); await reconcile(jobId, userId)
      const existing = await executions.findOne({ _id: jobId, userId })
      if (existing && existing.version !== version) throw new TokenDanceError(409, '原任务使用旧执行版本，成功步骤已保留；请核对原调用记录后处理，不能自动重放。', 'review_request', 0, true)
      if(existing?.secret&&service.cipher){
        const task=service.cipher.open(existing.secret,jobId).task
        if(task.body.plusBilling?.operationKey!==operationKey || operationKey && await plusBudget.find(userId,operationKey)!==jobId)
          throw new TokenDanceError(403,'请从对应套餐任务恢复。')
        await blockSourceProtocol(task)
      }
      const pending = await executions.findOne({ _id: jobId, userId, state: 'blocked', version, 'recovery.canResume': true })
      if (!pending && existing?.needsTokenDance === false) throw new TokenDanceError(409, '原任务不可恢复，请核对原调用记录；不会重新发送请求。', 'review_request', 0, true)
      const retryAt = pending?.recovery?.retryAt?.getTime() || 0
      if (retryAt > now()) throw new TokenDanceError(429, '等待时间尚未结束，请稍后恢复原任务。', pending.recovery.action === 'retry_request' ? 'retry_request' : 'rate_limit', Math.ceil((retryAt - now()) / 1000))
      const connected = (pending?.needsTokenDance ?? (!pending?.channel || pending.channel === 'tokendance')) ? await service.credential(userId) : undefined
      const row = await executions.findOneAndUpdate({ _id: jobId, userId, state: 'blocked', version, 'recovery.canResume': true, expiresAt: { $gt: new Date(now()) }, $or: [{ 'recovery.retryAt': { $exists: false } }, { 'recovery.retryAt': { $lte: new Date(now()) } }] }, { $set: { state: 'queued', instanceId, leaseUntil:new Date(now()+45_000) } }, { returnDocument: 'before' })
      if (!row) throw new TokenDanceError(409, '原任务不可恢复、已过期或正在执行。')
      try {
        const snapshot = service.cipher!.open(row.secret, jobId)
        if (customKeys !== undefined) {
          let replacements: any
          try { replacements = JSON.parse(customKeys) } catch { throw new UniversalApiError('CREDENTIAL_MISMATCH') }
          if (!replacements || typeof replacements !== 'object' || Array.isArray(replacements)) throw new UniversalApiError('CREDENTIAL_MISMATCH')
          const merged = JSON.parse(snapshot.secrets.custom || '{}')
          for (const value of Object.values(snapshot.task.body.modelRoutes || {})) {
            if ((value as any)?.accessProvider !== 'custom') continue
            const route = normalizeUniversalRoute(value)
            if (!Object.hasOwn(merged, route.custom.connectionId) || !Object.hasOwn(replacements, route.custom.connectionId)) continue
            const apiKey = universalCredential(route, customKeys)
            merged[route.custom.connectionId] = {...merged[route.custom.connectionId], apiKey, ...(route.custom.auth === 'bearer-expiring' ? {expiresAt:replacements[route.custom.connectionId].expiresAt} : {})}
          }
          snapshot.secrets.custom = JSON.stringify(merged)
          await executions.updateOne({_id:jobId,state:'queued'},{$set:{secret:service.cipher!.seal(snapshot,jobId)}})
        }
        assertSourceProtocolTask(snapshot.task)
        const task = { ...snapshot.task, routeSecrets: { ...snapshot.secrets, ...(connected ? { tokendance: connected.key } : {}) } }
        renewQueueLease(jobId)
        return await enqueue(task)
      } catch (error) { stopQueueLease(jobId); await executions.updateOne({ _id: jobId, instanceId, state: 'queued' }, { $set: { state: 'blocked' } }); throw error }
    },
    async ensureIndexes() {
      if(plusEnabled)await plusBudget.indexes()
      for (const collection of [executions, steps, chunks]) await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
      await executions.createIndex({ userId: 1, state: 1 })
      await steps.createIndex({ jobId: 1, state: 1 })
    },
    async remove(userId: string) { for (const collection of [executions, steps, chunks]) await collection.deleteMany({ userId }) },
  }
}
