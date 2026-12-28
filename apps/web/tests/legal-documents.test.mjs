import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const page = async name => {
  const source=await readFile(new URL('../public/'+name+'.html',import.meta.url),'utf8')
  return new window.DOMParser().parseFromString(source,'text/html')
}

for (const name of ['terms-of-service','privacy-policy','membership-terms']) {
  test(name+' follows the domestic legal pack without draft text, old channels or conflicting periods',async()=>{
    const doc=await page(name)
    const text=doc.body.textContent
    assert.match(text,/Ningbo Topology Technology Co\., Ltd\./)
    assert.doesNotMatch(text,/初稿模板|DRAFT TEMPLATE|\[fill in|请补充|Sealos|Sealaf|香港|新加坡|Google|OpenAI|OpenRouter|日历月|Ultra|¥599|Zhejiang-XXXX/)
    for (const phrase of ['阿里云百炼','火山方舟','浙ICP备2026071869号-3','浙公网安备33020302002351号','内容安全举报：dingyi@tuyansci.cn'])
      assert.ok(text.includes(phrase),phrase)
  })
}

test('privacy policy explains domestic processing, deletion exemptions and minors',async()=>{
  const text=(await page('privacy-policy')).body.textContent
  for(const phrase of ['托管会员使用以下渠道','自有 API 密钥（BYOK）','模型管理中选择的境内服务商','阿里云杭州','DirectMail','不向中国大陆境外传输或备份','IP 地址','User-Agent','不进行跨网站或跨应用行为追踪','无显式水印','注销账号','6 个月（180 天）','未满 14 周岁','15 个工作日内','微信 / GitHub','不持久保存第三方访问令牌'])
    assert.ok(text.includes(phrase),phrase)
})

test('domestic terms specify BYOK, attribution, reporting, liability and jurisdiction', async()=>{
  const text=(await page('terms-of-service')).body.textContent
  for (const phrase of ['境内模型自带密钥','GB 45438-2025','隐式标识','不少于 6 个月','3 个工作日内','重大过失','宁波市海曙区）有管辖权','中华人民共和国法律'])
    assert.ok(text.includes(phrase),phrase)
})

test('domestic checkout matches the three paid plans, refund and invoice timelines',async()=>{
  const doc=await page('membership-terms')
  assert.deepEqual([...doc.querySelectorAll('tbody tr')].map(row=>[...row.cells].map(c=>c.textContent)),[
    ['Plus','¥29','2,000','1'],['Pro','¥79','6,000','2'],['Max','¥199','16,000','4']])
  for (const phrase of ['membership-20261227-v3','31 枚科研图标','86 枚科研图标','162 枚科研图标','自有 API 密钥','30 个自然日','不自动续费','3 个工作日内','5 个工作日内','原路发起退款','红字发票'])
    assert.ok(doc.body.textContent.includes(phrase),phrase)
  assert.ok(doc.querySelector('#invoice'))
})
