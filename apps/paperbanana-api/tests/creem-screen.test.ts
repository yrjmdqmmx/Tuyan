import assert from 'node:assert/strict'
import test from 'node:test'
import { generationOwner, screenModelPrompt } from '../src/creem-screen.js'
import { loadConfig } from '../src/config.js'

test('Global intermediate and upscale prompts require fresh allows before any model invocation', async () => {
  const env = {SITE_EDITION:'global',CREEM_MODERATION_ENABLED:'true',CREEM_API_KEY:'fixture'}
  const prompts: string[] = []
  await generationOwner.run('user',async () => {
    const fetchImpl:typeof fetch = async (_url, options) => {
      const body = JSON.parse(String(options?.body))
      assert.match(body.external_id,/^user:/)
      prompts.push(body.prompt)
      return Response.json({...body,id:'mod-test',object:'moderation_result',decision:'flag'})
    }
    await assert.rejects(screenModelPrompt('Upscale the diagram',env,fetchImpl),
      {status:400,workflowStopped:true,requestState:'not_sent'})
    await assert.rejects(screenModelPrompt('Fixed edit',{SITE_EDITION:'global'},fetchImpl),{status:503})
    await screenModelPrompt('Private',{SITE_EDITION:'cn'},fetchImpl)
  })
  assert.deepEqual(prompts,['Upscale the diagram'])
  assert.throws(()=>loadConfig({...env,SITE_EDITION:'cn'}),/CREEM_MODERATION_GLOBAL_ONLY/)
  assert.throws(()=>loadConfig({SITE_EDITION:'cn',CREEM_CUSTOMER_CREDITS_ENABLED:'true'}),/CREEM_CUSTOMER_CREDITS_GLOBAL_ONLY/)
})
