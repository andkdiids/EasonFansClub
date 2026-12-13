import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parseRemovedVideoMediaIds, planWebPostVideoEdit} from '../lib/web-post-video-edit'

const a='11111111-2222-4333-8444-555555555555'
const b='66666666-7777-4888-8999-aaaaaaaaaaaa'
const rows=[{id:'photo-row-01',url:'https://example.test/photo.jpg'},{id:'video-row-01',url:'/api/media/post-video/'+a+'/cover'}]

test('old edits omit videos and preserve the original attachment',()=>{
  assert.deepEqual(planWebPostVideoEdit(rows,[],[]),{retained:1,videoRows:['video-row-01'],retainedRows:['video-row-01'],removedRows:[],additions:[]})
})
test('only linked video rows are removed and an attached asset is not duplicated on retry',()=>{
  assert.deepEqual(planWebPostVideoEdit(rows,['photo-row-01','video-row-01'],[b]),{retained:0,videoRows:['video-row-01'],retainedRows:[],removedRows:['video-row-01'],additions:[b]})
  assert.deepEqual(planWebPostVideoEdit(rows,[],[a]).additions,[])
  assert.throws(()=>planWebPostVideoEdit(rows,['video-row-01'],[a]))
  assert.throws(()=>parseRemovedVideoMediaIds(['video-row-01','video-row-01']))
})
