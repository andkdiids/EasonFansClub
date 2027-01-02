import './fixtures/next-request-test-bootstrap'
import assert from 'node:assert/strict'
import { randomBytes,randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'

test('native queue authenticates once, scoped stream checks current rights on every real HTTP request', {timeout:180_000}, async t=>{
 assert.equal(process.env.EASMUSIC_NATIVE_QUEUE_HTTP_QA,'1')
 const dbUrl=new URL(process.env.DATABASE_URL||'');assert.deepEqual([dbUrl.protocol,dbUrl.hostname,dbUrl.port,dbUrl.pathname,dbUrl.search],['mysql:','127.0.0.1','33457','/ecfc_native_music_queue_qa',''])
 assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
 process.env.JWT_SECRET=randomBytes(48).toString('hex');process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
 const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect());assert.equal(await db.user.count(),0);assert.equal(await db.musicSong.count(),0)
 const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
 const {createMobileAccessToken}=await import('@/lib/mobile-auth');const {middleware}=await import('../middleware');const {NextRequest}=await import('next/server')
 const queue=await import('../app/api/music/native-queue/route');const audio=await import('../app/api/music/songs/[songId]/playback/audio/route');const {resolveNativeMusicLeaseAudio}=await import('../lib/music-native-lease-route')
 const seed=async(full:boolean)=>{const id='qa-'+randomUUID();const user=await db.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'synthetic-not-real',status:'ACTIVE',role:'USER',canPlayFullMusic:full,Profile:{create:{displayName:id}}}});const session=await db.mobileAuthSession.create({data:{userId:id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+9*3600000)}});return {user,session,token:await createMobileAccessToken(id,session.id),installation:randomUUID()}}
 const [a,b]=await Promise.all([seed(true),seed(false)])
 const published=await db.musicAlbum.create({data:{name:'Synthetic QA album',artist:'QA',releaseYear:2027,status:'PUBLISHED'}})
 const draft=await db.musicAlbum.create({data:{name:'Synthetic QA draft',artist:'QA',releaseYear:2027,status:'DRAFT'}})
 const song=await db.musicSong.create({data:{albumId:published.id,title:'Synthetic version',artist:'QA',releaseYear:2027,trackNumber:1,sourceAudioPath:'synthetic-fixture-private-not-real/object',sourceAudioRevision:'r1',previewDuration:7}})
 await db.musicSong.update({where:{id:song.id},data:{previewUrl:`https://media.ecfc.fans/media/music-preview/${published.id}/${song.id}/r1.mp3`}})
 const hidden=await db.musicSong.create({data:{albumId:draft.id,title:'Unpublished fixture',artist:'QA',releaseYear:2027,trackNumber:1,sourceAudioPath:'synthetic-private-hidden',sourceAudioRevision:'r1'}})
 let local='',streamCalls=0
 const server=createServer(async(req,res)=>{try{
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
  const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk));const body=Buffer.concat(chunks);const method=req.method||'GET',path=new URL(local+req.url).pathname
  const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
  const init={method,headers,...(method==='POST'?{body}: {})};const ingress=await middleware(new NextRequest(local+req.url,init));if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
  const request=new NextRequest(local+req.url,init)
  if(path==='/api/music/native-queue'&&method==='POST')await send(await queue.POST(request))
  else if(/^\/api\/music\/songs\/[^/]+\/playback\/audio$/.test(path)&&['GET','HEAD'].includes(method)){
   const songId=path.split('/')[4]
   // Positive cases use only a tiny synthetic byte stream, never reach COS or any external audio host.
   if(headers.get('x-qa-inject-synthetic')==='yes')await send(await resolveNativeMusicLeaseAudio(request,songId,async(r,key)=>{streamCalls++;assert.equal(key,'synthetic-fixture-private-not-real/object');assert.equal(r.headers.get('range'),'bytes=0-3');return new Response(r.method==='HEAD'?null:new Uint8Array([1,2,3,4]),{status:206,headers:{'Cache-Control':'private, no-store','Content-Range':'bytes 0-3/4','Content-Length':'4'}})}))
   else await send(await (method==='HEAD'?audio.HEAD:audio.GET)(request,{params:Promise.resolve({songId})}))
  }else await send(new Response(null,{status:404}))
 }catch(e){console.error('isolated music queue HTTP failure',e instanceof Error?e.name:'unknown');res.destroy()}})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()});const address=server.address();assert.ok(address&&typeof address==='object');local='http://127.0.0.1:'+address.port
 const common=(token:string,installation:string)=>({authorization:'Bearer '+token,'x-ecfc-client':'android','x-ecfc-beta-installation-id':installation,origin:local})
 const issue=(token:string,installation:string,requiresFull:boolean)=>fetch(local+'/api/music/native-queue',{method:'POST',headers:{...common(token,installation),'content-type':'application/json'},body:JSON.stringify({items:[{id:song.id,requiresFull},{id:hidden.id,requiresFull:false}]})})
 const read=(token:string,installation:string,id=song.id,inject=false,method='GET')=>fetch(local+`/api/music/songs/${id}/playback/audio`,{method,headers:{...common(token,installation),'x-ecfc-music-lease':'1',range:'bytes=0-3',...(inject?{'x-qa-inject-synthetic':'yes'}:{})}})
 let r=await issue(a.token,a.installation,true);assert.equal(r.status,200,await r.clone().text());assert.match(r.headers.get('cache-control')||'',/private.*no-store/);const full=(await r.json()).items;assert.equal(full[0].mode,'FULL');assert.equal(full[1].mode,'UNAVAILABLE');assert.ok(!JSON.stringify(full).includes('synthetic-fixture-private'));const lease=full[0].lease;assert.equal(typeof lease,'string')
 assert.equal((await issue(lease,a.installation,true)).status,401)
 r=await issue(b.token,b.installation,false);assert.equal(r.status,200);const normal=(await r.json()).items;assert.equal(normal[0].mode,'PREVIEW');assert.ok(!JSON.stringify(normal).includes('lease'))
 r=await issue(b.token,b.installation,true);assert.equal((await r.json()).items[0].mode,'UNAVAILABLE')
 assert.equal((await read(lease,b.installation)).status,401);assert.equal((await read(lease,a.installation,hidden.id)).status,401);assert.equal((await read(a.token,a.installation)).status,401)
 const expired=await createMobileAccessToken(a.user.id,a.session.id,new Date(Date.now()-16*60000));assert.equal((await issue(expired,a.installation,true)).status,401)
 r=await read(lease,a.installation,song.id,true);assert.equal(r.status,206);assert.deepEqual(Array.from(new Uint8Array(await r.arrayBuffer())),[1,2,3,4]);r=await read(lease,a.installation,song.id,true,'HEAD');assert.equal(r.status,206);assert.equal(streamCalls,2)
 await db.user.update({where:{id:a.user.id},data:{canPlayFullMusic:false}});assert.equal((await read(lease,a.installation)).status,403);await db.user.update({where:{id:a.user.id},data:{canPlayFullMusic:true}})
 await db.musicSong.update({where:{id:song.id},data:{sourceAudioRevision:'r2'}});assert.equal((await read(lease,a.installation)).status,404);await db.musicSong.update({where:{id:song.id},data:{sourceAudioRevision:'r1'}})
 await db.musicAlbum.update({where:{id:published.id},data:{status:'DRAFT'}});assert.equal((await read(lease,a.installation)).status,404);await db.musicAlbum.update({where:{id:published.id},data:{status:'PUBLISHED'}})
 await setBetaAccessRequired(true);assert.equal((await read(lease,a.installation)).status,403);await setBetaAccessRequired(false)
 await db.mobileAuthSession.update({where:{id:a.session.id},data:{revokedAt:new Date()}});assert.equal((await read(lease,a.installation)).status,403);assert.equal(streamCalls,2)
})
