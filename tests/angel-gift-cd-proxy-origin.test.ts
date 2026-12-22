import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveCdDeliveryOrigin } from '../lib/angel-gift-cd-origin'
import { createAngelGiftCdDelivery, type Grant } from '../lib/angel-gift-cd-delivery'
import { syntheticWave, endpoint, clip, selection, streamPath } from './fixtures/angel-gift-cd-loopback'

const production={production:true,port:'3000'}
const local='https://localhost:3000'
const proxyHeaders=(host='ecfc.fans')=>({host,'x-forwarded-host':host,'x-forwarded-proto':'https','sec-fetch-site':'same-origin'})
const request=(path:string,headers:Record<string,string>,method='GET',transport=local)=>new Request(transport+path,{method,headers,...(method==='POST'?{body:JSON.stringify(selection)}:{})})

test('production Next internal listener is distinct from the exact routed HTTPS public origin',()=>{
  for(const host of ['ecfc.fans','www.ecfc.fans']){
    const r=request(endpoint,proxyHeaders(host))
    assert.deepEqual(resolveCdDeliveryOrigin(r,production),{siteOrigin:'https://'+host,transportOrigin:local})
    assert.deepEqual(resolveCdDeliveryOrigin(request(endpoint,proxyHeaders(host),'GET','https://127.0.0.1:3000'),production),{siteOrigin:'https://'+host,transportOrigin:'https://127.0.0.1:3000'})
    assert.deepEqual(resolveCdDeliveryOrigin(request(endpoint,proxyHeaders(host),'GET','https://'+host),production),{siteOrigin:'https://'+host,transportOrigin:'https://'+host})
  }
  for(const headers of [
    proxyHeaders('other.example'), {...proxyHeaders(),'x-forwarded-host':'www.ecfc.fans'},
    {...proxyHeaders(),'x-forwarded-host':'ecfc.fans,evil.example'},
    {...proxyHeaders(),'x-forwarded-proto':'http'}, {...proxyHeaders(),host:'ecfc.fans:444'},
    {...proxyHeaders(),host:'ecfc.fans.evil.example'}, {origin:'https://ecfc.fans'}
  ])assert.equal(resolveCdDeliveryOrigin(request(endpoint,headers),production),null)
  for(const transport of ['https://other.example:3000','https://localhost:3001','http://localhost:3000','https://www.ecfc.fans'])
    assert.equal(resolveCdDeliveryOrigin(request(endpoint,proxyHeaders(),'GET',transport),production),null)
  assert.deepEqual(resolveCdDeliveryOrigin(request(endpoint,{},'GET','http://127.0.0.1:31876'),{production:false,port:'31876'}),{siteOrigin:'http://127.0.0.1:31876',transportOrigin:'http://127.0.0.1:31876'})
})

test('actual delivery preflight reproduces old production rejection and fixes authorized preflight + HEAD/Range without weakening origin or identity',async()=>{
  const audio=syntheticWave(1000)
  const asset={...clip,assetId:'private-fixture-only',assetVersion:'storage-version',size:audio.length,contentType:'audio/wav'}
  const grant:Grant={viewerId:'viewer-a',selection,asset,policy:{
    viewerAllowed:true,visibility:'BROWSABLE',
    binding:{...clip,enabled:true,startMs:0,requestedMs:1000},
    song:{id:clip.songId,published:true,title:'Synthetic song',artist:'Synthetic'},
    rights:{...clip,evidenceRef:'fixture-only',approved:true,revoked:false,scope:'ANGEL_GIFT_CD_PREVIEW',viewerInScope:true,startsAtMs:0,expiresAtMs:2000,excerptStartMs:0,excerptEndMs:1000},
    clip:{...clip,storage:'PRIVATE_PRECLIPPED',verified:true,sourceStartMs:0,playableDurationMs:1000}
  }}
  let reads=0
  const deps={
    enabled:()=>true,now:()=>1000,
    async currentViewer(r:Request){return r.headers.get('cookie')==='fixture=viewer-a'?{id:'viewer-a',sessionScope:'scope-a'}:null},
    async lookup(){return grant},
    async statPrivateClip(){reads++;return asset},
    async openPrivateClipSlice(_asset:unknown,slice:{start:number;end:number}){return new ReadableStream<Uint8Array>({start(c){c.enqueue(audio.subarray(slice.start,slice.end+1));c.close()}})}
  }
  const call=(host:string,origin:string,auth=true)=>request(endpoint,{...proxyHeaders(host),origin,'content-type':'application/json',...(auth?{cookie:'fixture=viewer-a'}:{})},'POST')
  const first=call('ecfc.fans','https://ecfc.fans')
  const old=createAngelGiftCdDelivery({siteOrigin:new URL(first.url).origin,...deps})
  assert.equal((await old.preflight(first)).status,404)
  assert.equal(reads,0)
  const fixed=(r:Request)=>{
    const resolved=resolveCdDeliveryOrigin(r,production)
    return createAngelGiftCdDelivery({...deps,siteOrigin:resolved?.siteOrigin??'',transportOrigin:resolved?.transportOrigin,enabled:()=>Boolean(resolved)})
  }
  for(const host of ['ecfc.fans','www.ecfc.fans']){
    const req=call(host,'https://'+host)
    const meta=await fixed(req).preflight(req)
    assert.equal(meta.status,200);assert.equal((await meta.json()).preview.durationMs,1000)
    const head=request(streamPath,{...proxyHeaders(host),cookie:'fixture=viewer-a'},'HEAD')
    assert.equal((await fixed(head).stream(head,clip.clipId)).status,200)
    const range=request(streamPath,{...proxyHeaders(host),cookie:'fixture=viewer-a',range:'bytes=0-43'})
    const r=await fixed(range).stream(range,clip.clipId)
    assert.equal(r.status,206);assert.deepEqual(Buffer.from(await r.arrayBuffer()),audio.subarray(0,44))
  }
  const count=reads
  for(const req of [call('ecfc.fans','https://www.ecfc.fans'),call('ecfc.fans','https://evil.example'),call('ecfc.fans','https://ecfc.fans',false),call('evil.example','https://evil.example'),request(endpoint,{...proxyHeaders(),origin:'https://ecfc.fans','sec-fetch-site':'cross-site','content-type':'application/json',cookie:'fixture=viewer-a'},'POST')])
    assert.equal((await fixed(req).preflight(req)).status,404)
  assert.equal(reads,count)
})
