import assert from 'node:assert/strict'
import {test} from 'node:test'
import {normalizeCoverage,verifyCoverage,directHistoryControl} from './packet-phase-coverage.mjs'
const d='digest:fixture:notifications', f='digest:fixture:forum'
const pn='prepared:not-applicable:notifications', pf='prepared:not-applicable:forum'
test('verified history and prepared phases do not turn missing digests into measurements',async()=>{
 const scenarios={
  good:[{},{},{[d]:1,[pn]:1},{[d]:3,[pn]:2},{[d]:3,[pn]:2,[f]:2,[pf]:4}],
  preparedOnly:[{},{},{[pn]:1},{[pn]:2},{[pn]:2,[pf]:4}],
  observerContaminated:[{},{[pn]:1},{[pn]:2},{[pn]:3},{[pn]:3,[pf]:4}],
  reset:[{[pn]:3},{[pn]:3},{[pn]:1},{[pn]:2},{[pn]:2,[pf]:4}],
  unknown:[null,null,null,null,null],
 }
 for(const [name,snap] of Object.entries(scenarios)){
  const stages=[]
  const r=await verifyCoverage({snapshot:async()=>snap.shift(),preparedRead:async()=>{stages.push('prepared');return 1},
   notificationRead:async()=>stages.push('notification'),forumRead:async()=>stages.push('forum')})
  assert.deepEqual(stages,['prepared','notification','forum'])
  assert.equal(r.covered,name==='good')
  assert.equal(r.preparedCovered,name==='good'||name==='preparedOnly')
  if(name==='observerContaminated')assert.equal(r.quiet,false)
  if(name==='reset')assert.equal(r.prepared[pn],null)
  if(name==='unknown')assert.equal(r.prepared,null)
 }
})
test('per-session direct control executes the prepared statement even when history is unavailable',async()=>{
 const env={PACKET_LOAD_QA_ACK:'disposable-local-database',PACKET_LOAD_QA_DATABASE_URL:'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'}
 for(const available of [true,false]){
  let count=0
  const db={$transaction:async fn=>fn({$queryRaw:async (arr,...values)=>{
   const sql=arr.join('?')
   if(sql.includes('setup_consumers'))return [{ENABLED:available?'YES':'NO'}]
   if(sql.includes('AS beforeId'))return [{threadId:13n,beforeId:20n}]
   if(sql.includes('AS hits')){assert.deepEqual(values,[13n,20n]);return [{hits:1n}]}
   assert.match(sql,/FROM SystemNotification/); count++; return [{count:7n}]
  }})}
  assert.equal(await directHistoryControl({env,db}),available?1:null)
  assert.equal(count,1)
 }
})
test('coverage normalizer drops unknown or sensitive values',()=>assert.deepEqual(normalizeCoverage([{source:'digest',scope:'fixture',family:'forum',requests:2n,raw:'omit'},
{source:'raw sql',scope:'fixture',family:'forum',requests:'4'}]),{'digest:fixture:forum':2}))
