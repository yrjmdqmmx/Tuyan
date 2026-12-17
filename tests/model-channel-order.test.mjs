import assert from 'node:assert/strict'
import test from 'node:test'
import { orderModelChannels } from '../apps/web/src/lib/modelPresentation.js'

test('every channel is stably grouped by API operator on Web without changing input', () => {
  const MODEL_PROVIDER_IDS = ['gemini', 'openai', 'bailian', 'ark', 'openrouter', 'deepseek', 'kimi', 'zhipu', 'siliconflow', 'anthropic', 'recraft', 'xai', 'bfl', 'stability', 'ideogram', 'minimax', 'mistral', 'together', 'fireworks', 'fal', 'replicate', 'runware', 'tokenhub', 'xiaomi', 'sensenova', 'stepfun', 'qianfan', 'iflytek', 'longcat', 'antling', 'novita', 'tokendance']
  const original = [...MODEL_PROVIDER_IDS]
  const expected = ['tokendance','siliconflow','tokenhub','bailian','ark','deepseek','kimi','zhipu','minimax','xiaomi','sensenova','stepfun','qianfan','iflytek','longcat','antling','gemini','openai','anthropic','recraft','xai','bfl','stability','ideogram','mistral','openrouter','together','fireworks','fal','replicate','runware','novita']
  assert.deepEqual(orderModelChannels(original), expected)
  assert.deepEqual(original, MODEL_PROVIDER_IDS)
  assert.deepEqual(orderModelChannels(['replicate','openai','bailian','siliconflow','mistral','ark','future','another']), ['siliconflow','bailian','ark','openai','mistral','replicate','future','another'])
  assert.deepEqual(orderModelChannels(['ark','bailian','together','openrouter']), ['ark','bailian','together','openrouter'])
})
