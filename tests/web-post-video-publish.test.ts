import assert from 'node:assert/strict'
import type {Prisma} from '@prisma/client'
import {test} from 'node:test'
import {claimPostVideosForNewPost, parseRequestedWebPostVideoIds} from '../lib/web-post-video-publish'

const uid='owner', post='post'
const asset='32ab3123-37b1-4072-8bb1-c20d39effea9'
const p={enabled:true,maxDurationSeconds:15 as const,maxBytes:8_000_000,maxCount:1,maxPixels:2_000_000,maxFrameRate:60,maxConcurrentUploads:1,maxReservedUploadBytes:8_000_000}
const eligible = {id: asset, ownerId: uid, consumedByPostId: null, durationMs: 15000, width: 180, height: 240,
  frameRate: 25, outputBytes: 1234, videoKey: 'private-key', coverKey: 'private-cover'}

function isolated(rows: object[], count: number) {
  const calls: {action: string; args: object}[]=[]
  const tx={
    webPostVideoAsset: {
      findMany: async (args: object) => {calls.push({action:'select',args});return rows},
      updateMany: async (args: object) => {calls.push({action:'claim',args});return {count}},
    },
    postMedia:{createMany: async(args:object)=>{calls.push({action:'media',args})}},
  } as unknown as Prisma.TransactionClient
  return {tx,calls}
}

test('only a READY owned video is attached and older readers receive a static safe URL', async()=>{
  assert.deepEqual(parseRequestedWebPostVideoIds(undefined),[])
  assert.throws(()=>parseRequestedWebPostVideoIds([asset,asset]),/invalid_web_post_video_ids/)
  assert.throws(()=>parseRequestedWebPostVideoIds(['https://example.invalid']),/invalid_web_post_video_ids/)
  const {tx,calls}=isolated([eligible],1)
  const now=new Date()
  await claimPostVideosForNewPost(tx,uid,post,[asset],p,2,now)
  const predicate={ownerId:uid,state:'READY',expiresAt:{gt:now},consumedByPostId:null,id:{in:[asset]}}
  assert.deepEqual((calls[0].args as {where:object}).where,predicate)
  assert.deepEqual(calls[1],{action:'claim',args:{where:predicate,data:{consumedByPostId:post}}})
  const url='/api/media/post-video/'+asset+'/cover'
  assert.deepEqual(calls[2],{action:'media',args:{data:[{postId:post,type:'IMAGE',url,thumbnail:url,width:180,height:240,sortOrder:2}]}})
})

test('cross-owner, old, over-limit, and raced claims do not create post media', async()=>{
  for (const [rows,count] of [
    [[{...eligible,ownerId:'another'}],1], [[{...eligible,durationMs:15001}],1], [[],0], [[eligible],0],
  ] as [object[],number][]) {
    const {tx,calls}=isolated(rows,count)
    await assert.rejects(claimPostVideosForNewPost(tx,uid,post,[asset],p,0))
    assert.equal(calls.some(call=>call.action==='media'),false)
  }
})
