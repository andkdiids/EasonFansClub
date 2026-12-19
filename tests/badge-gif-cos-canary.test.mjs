import assert from 'node:assert/strict'
import {settings,syntheticPass,canaryKeys} from '../scripts/badge-gif-cos-canary.mjs'
const env={GIF_CANARY_BUCKET:'ecfc-assets-1306412725',GIF_CANARY_POSTER_BUCKET:'ecfc-1306412725',GIF_CANARY_REGION:'ap-guangzhou',
  GIF_CANARY_RELEASE_SHA:'1'.repeat(40),GIF_CANARY_WEB_SECRET_ID:'fixture-web',GIF_CANARY_WORKER_SECRET_ID:'fixture-worker',
  GIF_CANARY_POSTER_SECRET_ID:'fixture-poster',GIF_CANARY_CLEANUP_SECRET_ID:'fixture-cleanup',GIF_CANARY_WEB_SECRET_KEY:'dummy',
  GIF_CANARY_WORKER_SECRET_KEY:'dummy',GIF_CANARY_CLEANUP_SECRET_KEY:'dummy',GIF_CANARY_WEB_PRINCIPAL:'web-role',GIF_CANARY_WORKER_PRINCIPAL:'worker-role',GIF_CANARY_POSTER_PRINCIPAL:'poster-role',GIF_CANARY_CLEANUP_PRINCIPAL:'cleanup-role',GIF_CANARY_SCOPE_CONFIRMED:'ONE_SYNTHETIC_PAIR_EXISTING_BUCKET',
  GIF_CANARY_CONFIRMED_UNVERSIONED:'1',GIF_CANARY_RUN_ID:'1743b23b-5046-4435-9329-70a2d1e69029',GIF_CANARY_LEASE_ID:'a3cfd407-9246-411b-8a59-b3ae94cb07f9'}
assert.ok(settings(env).distinctPrincipals)
for(const patch of [{GIF_CANARY_BUCKET:'ecfc-1306412725'},{GIF_CANARY_REGION:'ap-shanghai'},{GIF_CANARY_WORKER_SECRET_ID:env.GIF_CANARY_WEB_SECRET_ID},{BADGE_GIF_DETAIL_ENABLED:'1'},{GIF_CANARY_CLEANUP_PRINCIPAL:'worker-role'}])assert.throws(()=>settings({...env,...patch}))
const prefix='https://ecfc-assets-1306412725.cos.ap-guangzhou.myqcloud.com'
const keys=canaryKeys(env.GIF_CANARY_RUN_ID,env.GIF_CANARY_LEASE_ID)
const actions=[]
const files=new Map()
const fake={
  sign:async (role,key)=>{assert.equal(role,key===keys.raw?'WORKER':'WEB');return prefix+'/'+key+'?q-signature=test'},
  put:async (role,key,data,nonce)=>{assert.equal(role,key===keys.raw?'WEB':'WORKER');files.set(key,{data,nonce});actions.push('put')},
  remove:async (role,key)=>{assert.equal(role,'CLEANUP');assert.ok(files.has(key));files.delete(key);actions.push('delete')},
}
const mock=(unsafe=false)=>async (href,opts)=>{
  assert.equal(opts.redirect,'error')
  const u=new URL(href);assert.equal(u.origin,prefix)
  if(u.searchParams.has('prefix'))return new Response('<ListBucketResult><Key>'+u.searchParams.get('prefix')+'</Key></ListBucketResult>')
  const f=files.get(u.pathname.slice(1))
  if(!f)return new Response(null,{status:404})
  if(!u.search)return new Response(null,{status:unsafe?206:403})
  return new Response(f.data,{headers:{'x-cos-meta-ecfc-gif-canary':f.nonce,'cache-control':'private, no-store, max-age=0'}})
}
await assert.rejects(syntheticPass({...env,GIF_CANARY_SCOPE_CONFIRMED:'no'},fake,mock()))
assert.equal(actions.length,0)
assert.equal((await syntheticPass(env,fake,mock())).listing.ready,'OPAQUE_CANARY_KEY_VISIBLE')
assert.equal(files.size,0)
assert.deepEqual(actions,['put','put','delete','delete'])
await assert.rejects(syntheticPass(env,fake,mock(true)))
assert.equal(files.size,0)
await assert.rejects(syntheticPass(env,{...fake,sign:async ()=> 'https://ecfc.fans/p?q-signature=no'},mock()))
assert.equal(files.size,0)
console.log('PASS: explicit canary, two dedicated roles, opaque listing observed, fail-closed public object, bounded cleanup and host checks')
