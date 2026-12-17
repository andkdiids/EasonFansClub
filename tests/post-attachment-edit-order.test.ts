import assert from 'node:assert/strict'
import test from 'node:test'
import {legacyRetainedAttachmentOrder,parsePostAttachmentEdit,planPostAttachmentEdit,postAttachmentRevision} from '../lib/post-attachment-edit-order'

const post={title:'title',content:'body',boardId:'board-1',visibility:'PRIVATE',richContent:null}
const rows=[{id:'video-a',url:'/video-a',sortOrder:0},{id:'image-a',url:'/image-a',sortOrder:1},
  {id:'video-b',url:'/video-b',sortOrder:2},{id:'image-b',url:'/image-b',sortOrder:3}]
const revision=postAttachmentRevision('post-1',rows,post)

test('ordered edits consume retained ID, image occurrence and video asset slots exactly once',()=>{
  const plan=planPostAttachmentEdit(parsePostAttachmentEdit({version:1,revision,kinds:'EVIEI',existingIds:['video-a','image-b']})!,
    ['image-b','video-a'],2,1)
  assert.deepEqual(plan,[{kind:'E',id:'video-a'},{kind:'V',index:0},{kind:'I',index:0},{kind:'E',id:'image-b'},{kind:'I',index:1}])
  assert.throws(()=>planPostAttachmentEdit(parsePostAttachmentEdit({version:1,revision,kinds:'EEE',existingIds:['foreign','video-a','image-b']})!,['image-a','video-a','image-b'],0,0))
  assert.throws(()=>parsePostAttachmentEdit({version:1,revision,kinds:'EE',existingIds:['image-a','image-a']}))
})

test('legacy users can reorder existing pictures without moving videos into a separate group',()=>{
  assert.deepEqual(legacyRetainedAttachmentOrder(rows,['image-b','image-a'],['video-a','video-b']),['video-a','image-b','video-b','image-a'])
  assert.deepEqual(legacyRetainedAttachmentOrder(rows,['image-b'],['video-a','video-b']),['video-a','video-b','image-b'])
})

test('revision rejects stale source or editable text changes but ignores views',()=>{
  assert.notEqual(postAttachmentRevision('post-1',rows,{...post,title:'updated'}),revision)
  assert.notEqual(postAttachmentRevision('post-1',rows.map(r=>({...r,url:r.url+'/changed'})),post),revision)
  assert.equal(postAttachmentRevision('post-1',rows,{...post,...{views:99}}),revision)
})
