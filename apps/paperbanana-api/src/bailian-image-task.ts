import type { ImageChannelCheckpoint } from '../../../packages/api/src/image-channel-adapters.js'

const origin = 'https://dashscope.aliyuncs.com'
export const BAILIAN_ASYNC_IMAGE_URL = origin + '/api/v1/services/aigc/image-generation/generation'
export const BAILIAN_MULTIMODAL_URL = origin + '/api/v1/services/aigc/multimodal-generation/generation'
export const BAILIAN_TASK_PREFIX = origin + '/api/v1/tasks/'
export const checkpointedMultimodalModel = /^(?:qwen-image-3\.5|(?:qwen-image-3\.0|wan2\.7-image)(?:-pro)?)$/

export function validBailianTaskId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(value)
}

export function checkBailianTaskOutput(taskId: string, output?: {task_id?: string; task_status?: string; message?: string; code?: string}) {
  if (output?.task_id !== undefined && output.task_id !== taskId) {
    throw Object.assign(new Error('百炼返回的任务 ID 与原调用不匹配。'), {terminal:true})
  }
  if (output?.task_status && ['FAILED', 'CANCELED', 'UNKNOWN'].includes(output.task_status)) {
    throw Object.assign(new Error(`Bailian task ${taskId}: ${output.task_status} ${output.message || output.code || ''}`), {terminal:true})
  }
}

type Journal = {
  pending?(): Promise<ImageChannelCheckpoint | undefined>
  checkpoint?(value: ImageChannelCheckpoint): Promise<void>
  plusUsageEnabled?(): boolean
  bindBailianTask?(model: string, taskId: string): Promise<void>
}

export async function runBailianImageTask(
  model: string,
  journal: Journal | undefined,
  submit: () => Promise<string>,
  readResult: (taskId: string) => Promise<string>,
) {
  const managed = journal?.plusUsageEnabled?.()
  if (!journal?.pending || !journal.checkpoint || (managed && !journal.bindBailianTask)) {
    throw Object.assign(new Error('缺少百炼任务恢复能力，未提交生图请求。'), {localInputFailure:true, requestState:'not_sent'})
  }
  const previous = await journal.pending()
  let taskId: string
  if (previous !== undefined) {
    if (!previous || previous.provider !== 'bailian' || previous.model !== model || previous.failed || !validBailianTaskId(previous.taskId)) {
      throw Object.assign(new Error('百炼任务检查点无效，请核对原调用。'), {uncertain:true, requestState:'unknown'})
    }
    taskId = previous.taskId
  } else {
    taskId = await submit()
    if (!validBailianTaskId(taskId)) throw new Error('Bailian did not return a valid task ID')
    // Publish a resumable checkpoint only after the paid claim owns this ID.
    if (managed) await journal.bindBailianTask!(model, taskId)
    await journal.checkpoint({provider:'bailian', model, taskId})
  }
  try {
    return await readResult(taskId)
  } catch (error: any) {
    if (error?.terminal) throw error
    if (error?.name === 'PlusBudgetValidationError' || error?.billingStatus === 'unknown') {
      // Refusing a GET does not make the original paid POST a not-sent call.
      throw Object.assign(new Error(error.message, {cause:error}), {uncertain:true, requestState:'unknown', recoveryAction:'review_request'})
    }
    throw Object.assign(new Error(error?.message || '百炼任务查询失败。', {cause:error}), {
      pollOnly:true, recoveryAction:'resume', requestState:'unknown', uncertain:false,
    })
  }
}
