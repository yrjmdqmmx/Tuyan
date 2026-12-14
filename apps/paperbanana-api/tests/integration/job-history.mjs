import assert from 'node:assert/strict'
import { MongoClient } from 'mongodb'
import { readJobHistory, legacyReferenceLimitLog } from '../../src/job-history.ts'
import { defaultJournalSelection, journalSnapshot } from '../../../../packages/api/src/journal-rules.js'
import { normalizeJob } from '../../../../packages/api/src/jobs.js'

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
  const journalSelection = {...defaultJournalSelection('nature'),stage:'production'}
  const journalProfile = journalSnapshot(journalSelection)
  const historicalProfile = journalSnapshot(defaultJournalSelection('cell-reports'))
  const journalCheck = {ruleVersion:journalProfile.version,checks:[{id:'journal-check'}],sources:journalProfile.sources}
  const context = {journalSelection,figureTypeId:'workflow',sourceContentType:'schematic',materialFiles:[{id:'evidence'}]}
  const metadata = {status:'failed', client_platform:'windows', methodContent:'summary', caption:'caption',
    negativePrompt:'negative', referenceImages:[asset], providerCalls:[{requestId:'call'}]}
  await jobs.insertMany([
    {_id:'c',userId:'alice',createdAt,...metadata, journalProfile, journalSelection,
      generationContext:{...context,journalProfile,materialFiles:[{id:'evidence',text:heavy}]},
      resultImages:[{...asset,journalCheck,description:heavy,
      review:{history:[heavy],note:'visible verdict',status:'passed'}}],
      stages:[{id:'1',type:'plan',text:heavy},{id:'2',type:'image',image:asset}],
      logs:[legacyReferenceLimitLog,...Array.from({length:15},(_,i)=>String(i))], materialReads:[heavy]},
    {_id:'b',user_id:'alice',createdAt,generationContext:{journalProfile:historicalProfile},resultImages:[{review:'historical verdict'}]},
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
  assert.deepEqual(row.resultImages,[{...asset,journalCheck,review:{note:'visible verdict',status:'passed'}}])
  assert.deepEqual(row.journalProfile,journalProfile, 'retain complete rules and sources for ZIP downloads')
  assert.deepEqual(row.journalSelection,journalSelection)
  assert.equal(Object.hasOwn(row.generationContext,'journalProfile'),false,'omit an identical snapshot only on list reads')
  assert.deepEqual(row.generationContext,context)
  assert.deepEqual((await jobs.findOne({_id:'c'})).generationContext.journalProfile,journalProfile)
  assert.deepEqual(historical.generationContext.journalProfile,historicalProfile)
  assert.ok(!Object.hasOwn(historical,'journalProfile'))
  assert.deepEqual(normalizeJob(row).journalProfile,journalProfile)
  assert.deepEqual(normalizeJob(row).result_images[0].journalCheck,journalCheck)
  assert.deepEqual(normalizeJob(historical).journalProfile,historicalProfile)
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
  const alternate = {...journalProfile,sources:journalProfile.sources.slice(1)}
  await jobs.insertMany([
    {_id:'different',userId:'alice',createdAt,journalProfile,generationContext:{journalProfile:historicalProfile}},
    {_id:'disabled',userId:'alice',createdAt,journalProfile:null,generationContext:{journalProfile:historicalProfile}},
    {_id:'different-sources',userId:'alice',createdAt,journalProfile,generationContext:{journalProfile:alternate}},
  ])
  const all = (await page({limit:20})).rows
  assert.deepEqual(all.find(j=>j._id==='different').journalProfile,journalProfile)
  assert.equal(all.find(j=>j._id==='disabled').journalProfile,null)
  assert.equal(normalizeJob(all.find(j=>j._id==='disabled')).journalProfile,null)
  assert.deepEqual(all.find(j=>j._id==='different-sources').generationContext.journalProfile,alternate)
  for (const id of ['different','disabled']) assert.deepEqual(all.find(j=>j._id===id).generationContext.journalProfile,historicalProfile)
  assert.ok(!Object.hasOwn(all.find(j=>j._id==='a'),'generationContext'))
  console.log('PASS real Mongo history projection, type order, ownership, deletion markers and concurrent keyset pagination')
} finally {
  await client.close()
}
