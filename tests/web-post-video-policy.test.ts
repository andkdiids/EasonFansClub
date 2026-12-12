import test from 'node:test'
import assert from 'node:assert/strict'
import { checkFinalOutput, checkSubmission, checkTrimRange, checkUploadReservation, parseVideoPolicy } from '../lib/web-post-video-policy'

const settings = {enabled:true,maxDurationSeconds:60,maxBytes:100,maxCount:2,maxPixels:10_000,maxFrameRate:60,maxConcurrentUploads:2,maxReservedUploadBytes:120}
const sample = {durationMs:100_000,bytes:90,width:100,height:100,frameRate:30}
const policy = (maxDurationSeconds: 15|30|60|null) => parseVideoPolicy({...settings,maxDurationSeconds})
test('strict config enumerates modes and demands all explicit positive resource limits',()=>{
  for (const v of [15,30,60,null]) assert.equal(parseVideoPolicy({...settings,maxDurationSeconds:v}).maxDurationSeconds,v)
  for (const patch of [{maxDurationSeconds:undefined},{maxDurationSeconds:'30'},{maxDurationSeconds:0},{maxBytes:undefined},{maxCount:0},{maxPixels:Infinity},{maxReservedUploadBytes:99}]) assert.throws(()=>parseVideoPolicy({...settings,...patch}),/invalid_policy/)
})
test('trim bounds accept exact and shorter limits, retain resources under unlimited',()=>{
  for (const mode of [15,30,60] as const) {
    const p=policy(mode)
    assert.deepEqual(checkTrimRange(sample,40_000,40_000+mode*1000,p),{startMs:40_000,endMs:40_000+mode*1000})
    assert.doesNotThrow(()=>checkTrimRange(sample,0,1,p))
    assert.throws(()=>checkTrimRange(sample,0,mode*1000+1,p),/duration_limit/)
  }
  assert.doesNotThrow(()=>checkTrimRange(sample,0,100_000,policy(null)))
  assert.throws(()=>checkTrimRange({...sample,bytes:101},0,100_000,policy(null)),/resource_limit/)
  for (const [a,b] of [[-1,20],[0,0],[2,1],[1.5,20],[0,100_001],['0',100]]) assert.throws(()=>checkTrimRange(sample,a,b,policy(null)),/invalid_range/)
})
test('reprobed output, not client range, decides limits and overflow-safe resource cost',()=>{
  assert.doesNotThrow(()=>checkFinalOutput({...sample,durationMs:30_000},policy(30)))
  assert.throws(()=>checkFinalOutput({...sample,durationMs:30_001},policy(30)),/duration_limit/)
  assert.throws(()=>checkFinalOutput({...sample,width:Number.MAX_SAFE_INTEGER},policy(null)),/resource_limit/)
  assert.throws(()=>checkFinalOutput({...sample,frameRate:NaN},policy(null)),/invalid_probe/)
})
test('fresh submission settings govern additions, retained historical media works even when disabled',()=>{
  const assets = new Map([['new',{ownerId:'u',state:'READY' as const,measured:{...sample,durationMs:31_000},consumedByPostId:null}],['foreign',{ownerId:'other',state:'READY' as const,measured:sample,consumedByPostId:null}],['claimed',{ownerId:'u',state:'READY' as const,measured:sample,consumedByPostId:'other-post'}]])
  const retained = new Set(['historical'])
  assert.deepEqual(checkSubmission('u','p',['historical'],retained,assets,parseVideoPolicy({...settings,enabled:false,maxDurationSeconds:15})),[])
  assert.deepEqual(checkSubmission('u','p',[],retained,assets,policy(15)),[])
  assert.deepEqual(checkSubmission('u','p',['historical','new'],retained,assets,policy(60)),['new'])
  assert.throws(()=>checkSubmission('u','p',['historical','new'],retained,assets,policy(30)),/duration_limit/)
  assert.throws(()=>checkSubmission('u','p',['historical','new'],retained,assets,parseVideoPolicy({...settings,maxCount:1})),/count_limit/)
  for (const id of ['foreign','claimed','invented']) assert.throws(()=>checkSubmission('u','p',[id],retained,assets,policy(null)),/unavailable_asset/)
  assert.throws(()=>checkSubmission('u','p',['historical','historical'],retained,assets,policy(null)),/invalid_assets/)
})
test('count and total reservation limits apply independently of duration',()=>{
  const p=policy(null)
  assert.doesNotThrow(()=>checkUploadReservation(50,1,70,p))
  assert.throws(()=>checkUploadReservation(51,1,70,p),/upload_quota/)
  assert.throws(()=>checkUploadReservation(50,2,70,p),/upload_quota/)
  assert.throws(()=>checkUploadReservation(101,0,0,p),/resource_limit/)
  assert.throws(()=>checkUploadReservation(99,NaN,0,p),/invalid_quota/)
})
