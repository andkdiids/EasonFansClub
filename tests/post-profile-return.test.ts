import assert from 'node:assert/strict'
import test from 'node:test'
import { postProfileSafeSource } from '../lib/post-profile-return'
import { validPostProfileIdentity } from '../lib/post-profile-card'

test('profile return only accepts actual local post/list surfaces, never arbitrary redirects',()=>{
  for(const path of ['/posts/a?commentPage=2&sort=floor#reply-b','/forum?sort=latest#fish-post=a','/search?query=qa','/trending','/'])assert.equal(postProfileSafeSource(path),true,path)
  for(const path of ['https://evil.invalid','//evil.invalid','/\\evil.invalid','/login','/api/posts/a','/posts/new','/posts/new/','/posts/a/edit','/admin','/forum\u0000'])assert.equal(postProfileSafeSource(path),false,path)
  assert.equal(validPostProfileIdentity({id:'author-1',uid:42,name:'Fixture'}),true)
  assert.equal(validPostProfileIdentity({id:'author-1',uid:0,name:'Archived'}),false)
  assert.equal(validPostProfileIdentity({id:'',uid:42,name:'Missing'}),false)
})
