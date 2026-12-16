import assert from 'node:assert/strict'
import test from 'node:test'
import { rejectedRecoverySourceToken, validateRejectedRecoverySnapshot, type RejectedRecoverySource } from '@/lib/rejected-post-recovery-snapshot'

const rich=(text:string,src='/media/trusted.png')=>({type:'doc',content:[{type:'paragraph',content:[{type:'text',text,marks:[{type:'bold'}]},{type:'image',attrs:{src}}]}]})
const source:RejectedRecoverySource={
  postId:'post',authorId:'owner',updatedAt:'2026-12-16T01:00:00.000Z',title:'原帖标题',content:'正文 #原始话题',
  richContent:rich('正文 #原始话题'),boardId:'current',visibility:'PRIVATE',topicNames:['原始话题'],
  media:[{id:'photo',type:'IMAGE',url:'/media/trusted.png',livePhotoId:null},{id:'video',type:'VIDEO',url:'/media/video',livePhotoId:null},
    {id:'live',type:'LIVE_PHOTO',url:'/api/media/live-photo/current/cover',livePhotoId:'current'}],
  immutable:{publicationStatus:'SCHEDULED',scheduledPublishAt:'2026-12-18T00:00:00.000Z',expiryType:'CUSTOM',expiresAt:'2026-12-18T01:00:00.000Z',
    stickerId:null,pollId:'original-poll',concertShowId:'original-show',contentType:'NORMAL'},
}
const unchanged={sourceToken:rejectedRecoverySourceToken(source),title:source.title,content:source.content,richContent:source.richContent,
  boardId:source.boardId,visibility:source.visibility,attachmentIds:source.media.map(m=>m.id),removedAttachmentIds:[],topicNames:source.topicNames}
const validate=(payload:unknown,s=source)=>validateRejectedRecoverySnapshot(payload,s,new Set(['active']))
test('no-op and complete changed rich content, media, topic and settings',()=>{
  const same=validate(unchanged)
  if(same.status!=='valid')throw Error(JSON.stringify(same))
  assert.equal(same.changed,false)
  const modified=validate({...unchanged,title:'新的标题',content:'新正文 #新话题',richContent:rich('新正文 #新话题'),
    topicNames:['额外话题'],boardId:'active',visibility:'PUBLIC',attachmentIds:['live','photo'],removedAttachmentIds:['video']})
  if(modified.status!=='valid')throw Error(JSON.stringify(modified))
  assert.equal(modified.changed,true)
  assert.deepEqual(modified.snapshot.immutable,source.immutable)
  assert.deepEqual(modified.snapshot.topicNames,['新话题','额外话题'])
  assert.deepEqual(modified.snapshot.attachmentIds,['live','photo'])
  assert.match(JSON.stringify(modified.snapshot.richContent),/"bold"/u)
})
test('rejects partial, stale, unauthorized, ambiguous or conflicting snapshot data',()=>{
  for(const bad of [
    {title:'only'}, {...unchanged,title:'new',richContent:null}, {...unchanged,title:'new',content:'stale'}, {...unchanged,richContent:rich(source.content,'https://other-user.test/known-object.png')},
    {...unchanged,attachmentIds:['photo']}, {...unchanged,attachmentIds:['another-post','live','video']},
    {...unchanged,attachmentIds:['photo','video'],removedAttachmentIds:['video']}, {...unchanged,boardId:'disabled'},
    {...unchanged,scheduledPublishAt:null}, {...unchanged,topicNames:['$non-topic']}, {...unchanged,richContent:rich('different')},
  ])assert.equal(validate(bad).status,'invalid',JSON.stringify(bad))
  assert.deepEqual(validate(unchanged,{...source,updatedAt:'2026-12-16T01:00:01.000Z'}),{status:'conflict',reason:'STALE_SOURCE'})
  assert.deepEqual(validate(unchanged,{...source,media:[...source.media.slice(0,2),{...source.media[2],type:'IMAGE',livePhotoId:null}]}),{status:'conflict',reason:'STALE_SOURCE'})
})
