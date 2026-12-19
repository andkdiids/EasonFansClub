import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const bucket='ecfc-assets-1306412725', poster='ecfc-1306412725', region='ap-guangzhou'
const origin='https://ecfc-assets-1306412725.cos.ap-guangzhou.myqcloud.com'
const sha=/^[a-f0-9]{40}$/
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64')
const checksum=x=>createHash('sha256').update(x).digest('hex')
const need=(env,key)=>{const v=env[key]?.trim();assert.ok(v,'configuration missing');return v}
const flagsOff=e=>['BADGE_GIF_ADMIN_UPLOAD_ENABLED','BADGE_GIF_DETAIL_ENABLED','BADGE_GIF_WORKER_ENABLED'].every(k=>!e[k]||e[k]==='0')
const roles=['WEB','WORKER','POSTER','CLEANUP']

export function canaryKeys(run,lease) {
  assert.match(run,uuid);assert.match(lease,uuid)
  return {raw:'badge-gif/raw/'+run+'/original.gif',ready:'badge-gif/ready/'+run+'/'+lease+'/display.gif'}
}

export function settings(env) {
  assert.ok(flagsOff(env))
  assert.equal(need(env,'GIF_CANARY_BUCKET'),bucket)
  assert.equal(need(env,'GIF_CANARY_POSTER_BUCKET'),poster)
  assert.equal(need(env,'GIF_CANARY_REGION'),region)
  const release=need(env,'GIF_CANARY_RELEASE_SHA');assert.match(release,sha)
  const ids=roles.map(role=>need(env,'GIF_CANARY_'+role+'_SECRET_ID'))
  assert.equal(new Set(ids).size,ids.length)
  const principals=roles.map(role=>need(env,'GIF_CANARY_'+role+'_PRINCIPAL'))
  assert.equal(new Set(principals).size,principals.length) // verify IAM binding separately; key IDs alone do not prove distinct principals
  for(const role of ['WEB','WORKER','CLEANUP'])need(env,'GIF_CANARY_'+role+'_SECRET_KEY')
  return {release,keysPresent:true,distinctPrincipals:true,scopedDestinations:true}
}

function signed(raw,key) {
  const u=new URL(raw)
  assert.equal(u.origin,origin)
  assert.equal(u.pathname,'/'+key)
  assert.ok(u.searchParams.get('q-signature')&&!u.hash&&!u.username&&!u.password)
  return u.href
}

async function bounded(res,mx) {
  const r=res.body?.getReader()
  if(!r)return Buffer.alloc(0)
  let bytes=0
  const chunks=[]
  try{
    while(true){
      const {done,value}=await r.read()
      if(done)break
      bytes+=value.byteLength;assert.ok(bytes<=mx)
      chunks.push(value)
    }
    return Buffer.concat(chunks)
  }finally{await r.cancel().catch(()=>{})}
}

export async function protectedIdentity(env,transport=fetch) {
  const {release}=settings(env)
  const dir=realpathSync(need(env,'GIF_CANARY_RELEASE_DIR'))
  assert.ok(dir.startsWith('/home/apps/easonfansclub/releases/'))
  const file=join(dir,'.deployed-sha')
  const st=lstatSync(file)
  assert.ok(st.isFile()&&st.size<64)
  assert.equal(readFileSync(file,'utf8').trim(),release)
  for(const hostname of ['ecfc.fans','www.ecfc.fans']){
    const res=await transport('https://'+hostname+'/api/health/live',{redirect:'error',signal:AbortSignal.timeout(5500)})
    assert.equal(res.status,200)
    const actual=JSON.parse((await bounded(res,2048)).toString('utf8'))
    assert.deepEqual([actual.service,actual.ok,actual.release],['eason-fans-club',true,release])
  }
  return {release,exactRelease:true}
}

// Must be called only under the existing protected deployment lock after accepted
// prefix/route review, with clean nonces and cleanup authorization for those keys.
export async function syntheticPass(env,client,transport=fetch) {
  settings(env)
  assert.equal(env.GIF_CANARY_SCOPE_CONFIRMED,'ONE_SYNTHETIC_PAIR_EXISTING_BUCKET')
  assert.equal(env.GIF_CANARY_CONFIRMED_UNVERSIONED,'1')
  const keys=canaryKeys(need(env,'GIF_CANARY_RUN_ID'),need(env,'GIF_CANARY_LEASE_ID'))
  const nonce=env.GIF_CANARY_RUN_ID
  const authorized=[]
  const statuses={}
  try {
    for(const [name,key] of Object.entries(keys)){
      const writing=name==='raw'?'WEB':'WORKER', reading=name==='raw'?'WORKER':'WEB'
      const href=signed(await client.sign(reading,key,60),key)
      // A unique, signed missing key is required before PUT. A 403 is not absence.
      const before=await transport(href,{redirect:'error',signal:AbortSignal.timeout(7000)})
      assert.equal(before.status,404)
      await before.body?.cancel()
      authorized.push({key,reading})
      await client.put(writing,key,bytes,nonce)
      const read=await transport(href,{redirect:'error',signal:AbortSignal.timeout(7000)})
      assert.equal(read.status,200)
      assert.match(read.headers.get('cache-control')||'', /(?:^|,\s*)no-store(?:\s*,|$)/i)
      assert.equal(read.headers.get('x-cos-meta-ecfc-gif-canary'),nonce)
      assert.equal(checksum(await bounded(read,128)),checksum(bytes))
      const anon=await transport(origin+'/'+key,{redirect:'error',headers:{Range:'bytes=0-7'},signal:AbortSignal.timeout(7000)})
      assert.ok([401,403,404].includes(anon.status))
      await anon.body?.cancel()
      const listing=await transport(origin+'/?prefix='+encodeURIComponent(key)+'&max-keys=1',{redirect:'error',signal:AbortSignal.timeout(7000)})
      if(listing.status===200) {
        const xml=(await bounded(listing,8192)).toString('utf8')
        assert.match(xml,/<ListBucketResult/)
        // Absence in one list response is not proof; COS listing is eventually consistent.
        statuses[name]=xml.includes('<Key>'+key+'</Key>')?'OPAQUE_CANARY_KEY_VISIBLE':'ANONYMOUS_LIST_ALLOWED'
      }else{
        assert.ok([401,403,404].includes(listing.status));await listing.body?.cancel()
        statuses[name]='ANONYMOUS_LIST_DENIED'
      }
    }
  }finally{
    let clean=true
    for(const {key,reading} of authorized){
      try{
        const href=signed(await client.sign(reading,key,60),key)
        const rd=await transport(href,{redirect:'error',signal:AbortSignal.timeout(7000)})
        const own=rd.status===200&&rd.headers.get('x-cos-meta-ecfc-gif-canary')===nonce
        await rd.body?.cancel()
        if(own)await client.remove('CLEANUP',key)
        else if(rd.status!==404)throw Error('cannot prove ownership of fixture')
        const deleted=await transport(href,{redirect:'error',signal:AbortSignal.timeout(7000)})
        if(deleted.status!==404)throw Error('cleanup unverified')
        await deleted.body?.cancel()
      }catch{clean=false}
    }
    assert.ok(clean,'canary cleanup unverified')
  }
  return {objectPlaybackAcl:true,anonymousObjectReadsDenied:true,isolatedFixtureRemoved:true,listing:statuses}
}

export function cosClient(SDK,env) {
  settings(env)
  const clients={}
  for(const role of ['WEB','WORKER','CLEANUP']) {
    const prefix='GIF_CANARY_'+role+'_'
    clients[role]=new SDK({SecretId:env[prefix+'SECRET_ID'],SecretKey:env[prefix+'SECRET_KEY'],
      ...(env[prefix+'TOKEN']?{SecurityToken:env[prefix+'TOKEN']}:{}),Timeout:8000})
  }
  const paths=canaryKeys(need(env,'GIF_CANARY_RUN_ID'),need(env,'GIF_CANARY_LEASE_ID'))
  const params=Key=>{assert.ok(Key===paths.raw||Key===paths.ready);return {Bucket:bucket,Region:region,Key}}
  const call=(role,method,args)=>new Promise((yes,no)=>clients[role][method](args,(err,data)=>err?no(Error('COS operation failed')):yes(data)))
  return {
    async sign(role,key,seconds){assert.equal(role,key===paths.raw?'WORKER':'WEB');assert.equal(seconds,60);return (await call(role,'getObjectUrl',{...params(key),Method:'GET',Sign:true,Protocol:'https:',Expires:seconds})).Url},
    async put(role,key,body,nonce){
      assert.equal(role,key===paths.raw?'WEB':'WORKER');assert.equal(nonce,env.GIF_CANARY_RUN_ID);assert.deepEqual(body,bytes)
      const result=await call(role,'putObject',{...params(key),Body:body,ContentLength:body.length,ContentType:'image/gif',ACL:'private',
        CacheControl:'private, no-store, max-age=0',Headers:{'x-cos-meta-ecfc-gif-canary':nonce,'x-cos-forbid-overwrite':'true'}})
      assert.ok(!result?.headers?.['x-cos-version-id'])
    },
    async remove(role,key){assert.equal(role,'CLEANUP');await call(role,'deleteObject',params(key))}
  }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
   const mode=process.argv[2]
   if(mode==='--identity-only')console.log(JSON.stringify(await protectedIdentity(process.env)))
   else if(mode==='--authorized-synthetic'){
     await protectedIdentity(process.env)
     const {default:SDK}=await import('cos-nodejs-sdk-v5')
     console.log(JSON.stringify(await syntheticPass(process.env,cosClient(SDK,process.env))))
   }else throw Error('explicit mode required')
 }catch{console.error('GIF_CANARY_FAILED_CLOSED');process.exitCode=1}
}
