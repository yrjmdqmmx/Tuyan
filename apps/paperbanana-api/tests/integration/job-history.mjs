import assert from 'node:assert/strict'
import { MongoClient } from 'mongodb'
import { readJobHistory, legacyReferenceLimitLog } from '../../src/job-history.ts'

const uri = process.env.HISTORY_TEST_MONGO_URI
if (!uri || new URL(uri).hostname !== '127.0.0.1') throw Error('Dedicated loopback Mongo required')
const client = new MongoClient(uri)
try {
  const db = client.db('history_test')
  const jobs = db.collection('paperbanana_jobs')
  const owner = { $or: [{userId:'alice'}, {userId:{$in:[null,'']},user_id:'alice'}] }
  const page = async body => {
    const response = await readJobHistory(db,'alice',owner,body)
    assert.ok(!response.error)
    return response
  }
  const createdAt = new Date('2026-01-01T00:00:00Z')
  const heavy = 'detail-only'.repeat(50_000)
  const asset = {filename:'result.png',objectKey:'key',storage:'bucket',url:'visible'}
  const metadata = {status:'failed', client_platform:'windows', methodContent:'summary', caption:'caption',
    negativePrompt:'negative', referenceImages:[asset], providerCalls:[{requestId:'call'}]}
  await jobs.insertMany([
    {_id:'c',userId:'alice',createdAt,...metadata, resultImages:[{...asset,description:heavy,
      review:{history:[heavy],note:'visible verdict',status:'passed'}}],
      stages:[{id:'1',type:'plan',text:heavy},{id:'2',type:'image',image:asset}],
      logs:[legacyReferenceLimitLog,...Array.from({length:15},(_,i)=>String(i))], materialReads:[heavy]},
    {_id:'b',user_id:'alice',createdAt,resultImages:[{review:'historical verdict'}]},
    {_id:'a',userId:'alice',createdAt}, {_id:'string',userId:'alice',createdAt:createdAt.toISOString()},
    {_id:'number',userId:'alice',createdAt:1}, {_id:'missing',userId:'alice'},
    {_id:'explicit-null',userId:'alice',createdAt:null},
    {_id:'foreign',userId:'bob',user_id:'alice',createdAt}, {_id:'gone',userId:'alice',createdAt},
  ])
  await db.collection('paperbanana_task_deletions').insertOne({userId:'alice',jobId:'gone'})
  const first = await page({limit:2})
  assert.deepEqual(first.rows.map(j=>j._id),['c','b'])
  assert.ok(first.hasMore && first.nextCursor)
  assert.equal(first.nextOffset,2)
  const [row, historical] = first.rows
  for (const [key,value] of Object.entries(metadata)) assert.deepEqual(row[key],value)
  assert.deepEqual(row.stages,[{id:'1',type:'plan'},{id:'2',type:'image',image:asset}])
  assert.deepEqual(row.resultImages,[{...asset,review:{note:'visible verdict',status:'passed'}}])
  assert.equal(historical.resultImages[0].review,'historical verdict')
  assert.equal(row.historyReferenceLimit,true)
  assert.deepEqual(row.logs,Array.from({length:10},(_,i)=>String(i+5)))
  assert.ok(!JSON.stringify(row).includes('detail-only'))
  assert.equal((await jobs.findOne({_id:'c'})).stages[0].text,heavy)
  await jobs.insertOne({_id:'z',userId:'alice',createdAt})
  await jobs.deleteOne({_id:'b'})
  const ids = []
  let cursor = first.nextCursor
  while (cursor) {
    const next = await page({limit:1,cursor})
    ids.push(next.rows[0]._id)
    assert.equal(next.nextOffset,null)
    assert.equal(next.hasMore, next.nextCursor !== null)
    cursor = next.nextCursor
  }
  assert.deepEqual(ids,['a','string','number','missing','explicit-null'])
  console.log('PASS real Mongo history projection, type order, ownership, deletion markers and concurrent keyset pagination')
} finally {
  await client.close()
}
