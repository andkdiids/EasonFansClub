import assert from 'node:assert/strict'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import Module from 'node:module'
import test from 'node:test'

test('native studio real isolated HTTP preserves project and thumbnail ownership', { timeout: 180_000 }, async t => {
  assert.equal(process.env.NATIVE_STUDIO_HTTP_QA, '1')
  const url = new URL(process.env.DATABASE_URL || '')
  assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname,url.search], ['mysql:','127.0.0.1','33437','/ecfc_native_studio_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  process.env.STUDIO_PRIVATE_THUMBNAIL_WRITES='false'
  const stored=new Map<string,Buffer>()
  let publicUploads=0,privateReads=0
  const publicStored=new Map<string,Buffer>()
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
  const original=loader._load
  // Only the storage boundary is simulated. No cloud credentials or buckets.
  loader._load=function(request,parent,isMain){
    if(request==='@/lib/site-media-storage')return {
      uploadSiteImage:async({key,body}:{key:string;body:Buffer})=>{assert.match(key,/^(?:studio\/physical-covers|stickers|sticker-packs)\//);assert.ok(Buffer.isBuffer(body)&&body.length>0);publicUploads++;publicStored.set(key,Buffer.from(body));return 'https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com/'+key},
      SiteMediaStorageError:class extends Error {},
      uploadPrivateSiteImage:async({key,body}:{key:string;body:Buffer})=>{assert.ok(Buffer.isBuffer(body)&&body.length>0);stored.set(key,Buffer.from(body))},
    }
    if(request==='next/cache')return {...(original.call(this,request,parent,isMain) as Record<string,unknown>),revalidatePath:()=>undefined}
    if(request==='@/lib/tencent-cos'||request==='./tencent-cos')return {
      getCosObject:async(key:string)=>{privateReads++;const bytes=stored.get(key);assert.ok(bytes);return Buffer.from(bytes)},
      headCosObject:async(key:string)=>stored.has(key)||publicStored.has(key),
      getCosUrl:(key:string)=>'https://fixture.invalid/'+key,missingCosConfig:()=>[],describeCosError:()=> 'fixture',
    }
    return original.call(this,request,parent,isMain)
  }
  t.after(()=>{loader._load=original})
  const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect())
  assert.equal(await db.user.count(),0);assert.equal(await db.studioProject.count(),0)
  const {createMobileAccessToken}=await import('@/lib/mobile-auth')
  const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
  const {middleware}=await import('../middleware');const {NextRequest}=await import('next/server')
  const projects=await import('../app/api/studio/projects/route')
  const detail=await import('../app/api/studio/projects/[projectId]/route')
  const thumbnail=await import('../app/api/studio/projects/[projectId]/thumbnail/route')
  const revenue=await import('../app/api/studio/frame-revenue/route')
  const gallery=await import('../app/api/studio/gallery/route')
  const publicDetail=await import('../app/api/studio/projects/[projectId]/public/route')
  const interactions=await import('../app/api/studio/projects/[projectId]/interactions/route')
  const like=await import('../app/api/studio/projects/[projectId]/like/route')
  const favorite=await import('../app/api/studio/projects/[projectId]/favorite/route')
  const publish=await import('../app/api/studio/projects/[projectId]/publish/route')
  const download=await import('../app/api/studio/projects/[projectId]/download/route')
  const share=await import('../app/api/studio/projects/[projectId]/share-card/route')
  const physical=await import('../app/api/uploads/studio-physical-cover/route')
  const works=await import('../app/api/users/[userId]/studio-works/route')
  const stickersMy=await import('../app/api/stickers/my/route')
  const stickerPack=await import('../app/api/stickers/my/[packId]/route')
  const stickerAdd=await import('../app/api/stickers/my/[packId]/stickers/route')
  const stickerSubmit=await import('../app/api/stickers/my/[packId]/submit/route')
  const stickerDelete=await import('../app/api/stickers/[id]/route')
  const stickerUploadPack=await import('../app/api/stickers/upload-pack/route')
  await db.artist.create({data:{id:'beethoven',slug:'beethoven',name:'fixture'}})
  const seed=async()=>{const n='native-studio-'+randomUUID();const u=await db.user.create({data:{username:n,usernameNormalized:n,nickname:n,passwordHash:'fixture-only',status:'ACTIVE',role:'USER',points:1000,Profile:{create:{displayName:n}}}});const s=await db.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {...u,sessionId:s.id,token:await createMobileAccessToken(u.id,s.id)}}
  const [a,b]=await Promise.all([seed(),seed()])
  let local=''
  const server=createServer(async(req,res)=>{try{
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
    const path=new URL(local+req.url).pathname,method=req.method||'GET'
    const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
    const ingress=await middleware(new NextRequest(local+req.url,{method,headers}))
    if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    const request=new Request(local+req.url,{method,headers,...(['POST','PATCH'].includes(method)?{body:Readable.toWeb(req) as ReadableStream,duplex:'half'}:{})} as RequestInit)
    const context={params:Promise.resolve({projectId:path.split('/')[4]})}
    if(path==='/api/studio/projects'&&method==='GET')await send(await projects.GET(request))
    else if(path==='/api/studio/projects'&&method==='POST')await send(await projects.POST(request))
    else if(path==='/api/studio/frame-revenue'&&method==='GET')await send(await revenue.GET(request))
    else if(/^\/api\/studio\/projects\/[^/]+\/thumbnail$/.test(path)&&method==='GET')await send(await thumbnail.GET(request,context))
    else if(/^\/api\/studio\/projects\/[^/]+$/.test(path)&&method==='GET')await send(await detail.GET(request,context))
    else if(path==='/api/studio/gallery'&&method==='GET')await send(await gallery.GET(request))
    else if(/^\/api\/studio\/projects\/[^/]+\/public$/.test(path)&&method==='GET')await send(await publicDetail.GET(request,context))
    else if(/^\/api\/studio\/projects\/[^/]+\/interactions$/.test(path)&&method==='GET')await send(await interactions.GET(request,context))
    else if(/^\/api\/studio\/projects\/[^/]+\/(?:like|favorite)$/.test(path)&&['POST','DELETE'].includes(method)){
      const handler=path.endsWith('/like')?like:favorite
      await send(method==='POST'?await handler.POST(request,context):await handler.DELETE(request,context))
    }
    else if(/^\/api\/studio\/projects\/[^/]+\/publish$/.test(path)&&method==='POST')await send(await publish.POST(request,context))
    else if(/^\/api\/studio\/projects\/[^/]+\/download$/.test(path)&&method==='POST')await send(await download.POST(request,context))
    else if(/^\/api\/studio\/projects\/[^/]+\/share-card$/.test(path)&&method==='GET')await send(await share.GET(request,context))
    else if(/^\/api\/studio\/projects\/[^/]+$/.test(path)&&method==='DELETE')await send(await detail.DELETE(request,context))
    else if(path==='/api/uploads/studio-physical-cover'&&method==='POST')await send(await physical.POST(request))
    else if(/^\/api\/users\/[^/]+\/studio-works$/.test(path)&&method==='GET')await send(await works.GET(request,{params:Promise.resolve({userId:path.split('/')[3]})}))
    else if(path==='/api/stickers/my'&&method==='GET')await send(await stickersMy.GET(request))
    else if(/^\/api\/stickers\/my\/[^/]+$/.test(path)&&['GET','PATCH'].includes(method)){
      const c={params:Promise.resolve({packId:path.split('/')[4]})}
      await send(method==='GET'?await stickerPack.GET(request,c):await stickerPack.PATCH(request,c))
    }
    else if(/^\/api\/stickers\/my\/[^/]+\/stickers$/.test(path)&&method==='POST')await send(await stickerAdd.POST(request,{params:Promise.resolve({packId:path.split('/')[4]})}))
    else if(/^\/api\/stickers\/my\/[^/]+\/submit$/.test(path)&&method==='POST')await send(await stickerSubmit.POST(request,{params:Promise.resolve({packId:path.split('/')[4]})}))
    else if(/^\/api\/stickers\/[^/]+$/.test(path)&&method==='DELETE')await send(await stickerDelete.DELETE(request,{params:Promise.resolve({id:path.split('/')[3]})}))
    else if(path==='/api/stickers/upload-pack'&&method==='POST')await send(await stickerUploadPack.POST(request))
    else await send(new Response(null,{status:404}))
  }catch(e){console.error('isolated native studio HTTP fixture failed',e);res.destroy()}})
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address();assert.ok(address&&typeof address==='object');local='http://127.0.0.1:'+address.port
  const call=(path:string,token?:string,method='GET',body?:unknown,extra:Record<string,string>={})=>fetch(local+path,{method,headers:{'X-ECFC-Client':'android',...(token?{authorization:'Bearer '+token}:{}),...(method==='POST'?{'Content-Type':'application/json'}:{}),...extra},...(method==='POST'?{body:JSON.stringify(body??{})}:{}),signal:AbortSignal.timeout(30_000)})
  const checkPrivate=(r:Response)=>{assert.match(r.headers.get('cache-control')||'',/private.*no-store/);assert.match(r.headers.get('vary')||'',/Authorization/i)}
  const id='native-beethoven-'+randomUUID(),root='/api/studio/projects',path=root+'/'+id
  const body={projectId:id,toolSlug:'beads',title:'fixture A',data:{version:1,tool:'beads',pattern:{width:2,height:2,palette:[{code:'A1',hex:'#ff0000'}],cells:[0,-1,0,0]},completed:[]},thumbnailUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQYlWPYV2HzHx9mGBkKAIXYnEGt5X8bAAAAAElFTkSuQmCC'}
  assert.equal((await call(root)).status,401)
  assert.equal((await call(root,'bad')).status,401)
  assert.equal((await call(root,a.token,'POST',body,{origin:'https://foreign.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await call(root,a.token,'POST',{...body,toolSlug:'avatar-frame'})).status,409)
  assert.equal((await call(root,a.token,'POST',{...body,toolSlug:'stickers'})).status,400)
  let r=await call(root,a.token,'POST',body);assert.equal(r.status,200,await r.clone().text());checkPrivate(r)
  let result=await r.json();assert.equal(result.project.id,id);assert.equal(result.project.thumbnailUrl,null);assert.equal(result.previewSaved,false);assert.equal(publicUploads,0)
  assert.equal((await call(root,a.token,'POST',body)).status,200)
  assert.equal(await db.studioProject.count({where:{userId:a.id}}),1)
  assert.equal(await db.growthTaskCompletion.count({where:{userId:a.id,taskCode:'FIRST_BEAD_PROJECT'}}),1)
  r=await call(root,a.token);checkPrivate(r);assert.deepEqual((await r.json()).projects.map((x:{id:string})=>x.id),[id])
  r=await call(root,b.token);checkPrivate(r);assert.equal((await r.json()).projects.length,0)
  r=await call(path,a.token);assert.equal(r.status,200);checkPrivate(r);assert.equal((await r.json()).project.title,'fixture A')
  assert.equal((await call(path,b.token)).status,404)
  assert.notEqual((await call(root,b.token,'POST',{...body,title:'wrong owner'})).status,200)
  assert.equal((await db.studioProject.findUniqueOrThrow({where:{id}})).title,'fixture A')
  assert.equal(await db.studioProject.count({where:{userId:b.id}}),0)
  process.env.STUDIO_PRIVATE_THUMBNAIL_WRITES='true'
  r=await call(root,a.token,'POST',body);assert.equal(r.status,200,await r.clone().text());result=await r.json()
  assert.equal(result.previewSaved,true);const thumb=result.project.thumbnailUrl as string
  assert.match(thumb,new RegExp('^'+path+'/thumbnail\\?v=[a-f0-9]{64}$'))
  assert.equal(stored.size,1);assert.equal(publicUploads,0)
  assert.equal((await call(thumb,b.token)).status,404);assert.equal(privateReads,0)
  assert.equal((await call(thumb,a.token,'GET',undefined)).status,200)
  r=await call(thumb,a.token);checkPrivate(r);assert.equal(r.headers.get('content-type'),'image/webp')
  const bytes=Buffer.from(await r.arrayBuffer());assert.deepEqual(bytes,[...stored.values()][0])
  assert.equal(createHash('sha256').update(bytes).digest('hex'),new URL(local+thumb).searchParams.get('v'))
  assert.equal((await call(path+'/thumbnail?v='+'0'.repeat(64),a.token)).status,404)
  assert.equal((await call(thumb,'bad')).status,401)
  assert.equal((await call(path,b.token,'DELETE')).status,404)
  // Real existing creator read service, distinct owner and other user. No sale or ledger writes.
  const creatorWork=await db.studioProject.create({data:{userId:a.id,toolSlug:'avatar-frame',title:'owner-only frame',data:{tool:'avatar-frame',version:1},visibility:'PRIVATE'}})
  const frameAsset=await db.frameMarketAsset.create({data:{ownerId:a.id,storageKey:'isolated/'+randomUUID()+'.png',sha256:'0'.repeat(64),purpose:'FINAL',width:1024,height:1024,bytes:1024}})
  const submission=await db.frameSubmission.create({data:{projectId:creatorWork.id,creatorId:a.id,version:1,finalAssetId:frameAsset.id,name:'owner-only frame',description:'fixture',copyrightDeclaration:'fixture',document:{tool:'avatar-frame',version:1},sourceAssetIds:[],status:'APPROVED'}})
  const frame=await db.avatarFrame.create({data:{name:'owner-only frame',imageUrl:'https://fixture.invalid/frame.png',avatarScale:.8}})
  const product=await db.frameMarketProduct.create({data:{projectId:creatorWork.id,avatarFrameId:frame.id,creatorId:a.id,activeSubmissionId:submission.id}})
  r=await call('/api/studio/frame-revenue',a.token);assert.equal(r.status,200,await r.clone().text());checkPrivate(r);const ownRevenue=await r.json();assert.equal(ownRevenue.productCount,1);assert.deepEqual(ownRevenue.products.map((v:{id:string})=>v.id),[product.id]);assert.equal(ownRevenue.actual.monthPaid,'0')
  r=await call('/api/studio/frame-revenue',b.token);assert.equal(r.status,200);checkPrivate(r);const foreignRevenue=await r.json();assert.equal(foreignRevenue.productCount,0);assert.equal(foreignRevenue.products.length,0)
  assert.equal((await call('/api/studio/frame-revenue?creatorId='+a.id,b.token)).status,403)
  // New public community routes retain the original owner's private draft,
  // and reuse the exact public projection / interaction transaction.
  const privateMarker='SECRET-REFERENCE-ONLY'
  const publicData={...body.data, settings:{brightness:3,privateUrl:privateMarker}, completed:[0], referenceImage:{url:'https://fixture.invalid/'+privateMarker}}
  const beforeCommunityPoints=(await db.user.findUniqueOrThrow({where:{id:a.id}})).points
  const approved=await db.studioProject.create({data:{userId:a.id,toolSlug:'beads',title:'public approved',data:publicData,visibility:'PUBLIC',reviewStatus:'APPROVED'}})
  const unlisted=await db.studioProject.create({data:{userId:a.id,toolSlug:'beads',title:'unlisted fixture',data:publicData,visibility:'UNLISTED',reviewStatus:'APPROVED'}})
  const pendingWork=await db.studioProject.create({data:{userId:a.id,toolSlug:'beads',title:'pending fixture',data:publicData,visibility:'PUBLIC',reviewStatus:'PENDING'}})
  const gone=await seed()
  await db.user.update({where:{id:gone.id},data:{isDeleted:true}})
  const removedWork=await db.studioProject.create({data:{userId:gone.id,toolSlug:'beads',title:'deleted author',data:publicData,visibility:'PUBLIC',reviewStatus:'APPROVED'}})
  const pub=root+'/'+approved.id
  r=await call(root+'/'+approved.id,a.token);assert.equal(r.status,200);assert.match(await r.text(),new RegExp(privateMarker))
  assert.equal((await call(pub,b.token)).status,404)
  for(const work of [id,unlisted.id,pendingWork.id,removedWork.id]){
    assert.equal((await call(root+'/'+work+'/public',b.token)).status,404)
    assert.equal((await call(root+'/'+work+'/share-card',b.token)).status,404)
    assert.equal((await call(root+'/'+work+'/download',b.token,'POST')).status,404)
  }
  r=await call(pub+'/public',b.token);assert.equal(r.status,200,await r.clone().text());checkPrivate(r)
  const text=await r.text();assert.doesNotMatch(text,new RegExp(privateMarker));const safe=JSON.parse(text).project
  assert.equal(safe.id,approved.id);assert.equal(safe.visibility,'PUBLIC');assert.equal(safe.reviewStatus,'APPROVED')
  assert.deepEqual(safe.data.pattern.cells,body.data.pattern.cells);assert.deepEqual(safe.data.completed,[])
  assert.equal(safe.data.layers.layers.find((x:{kind:string})=>x.kind==='reference-image').imageUrl,null)
  assert.equal((await call(pub+'/public','bad')).status,401)
  assert.equal((await call(pub+'/like',b.token,'POST',{}, {origin:'https://foreign.invalid','sec-fetch-site':'cross-site'})).status,403)
  // Replaying identical mutations cannot add a second association or reward.
  for(const kind of ['like','favorite']){
    for(let i=0;i<2;i++)assert.equal((await call(pub+'/'+kind,b.token,'POST')).status,200)
  }
  assert.equal(await db.studioProjectLike.count({where:{projectId:approved.id,userId:b.id}}),1)
  assert.equal(await db.studioProjectFavorite.count({where:{projectId:approved.id,userId:b.id}}),1)
  assert.equal((await db.studioProject.findUniqueOrThrow({where:{id:approved.id}})).likeCount,1)
  const afterCommunityPoints=(await db.user.findUniqueOrThrow({where:{id:a.id}})).points
  assert.ok(afterCommunityPoints>=beforeCommunityPoints)
  const rewardLedger=await db.pointLog.findMany({where:{userId:a.id,growthTaskCode:'BEAD_LIKED'},select:{points:true,businessKey:true}})
  assert.ok(rewardLedger.length<=2)
  assert.equal(afterCommunityPoints-beforeCommunityPoints,rewardLedger.reduce((sum,item)=>sum+item.points,0))
  assert.equal(new Set(rewardLedger.map(item=>item.businessKey)).size,rewardLedger.length)
  r=await call(pub+'/interactions',b.token);checkPrivate(r);assert.equal((await r.json()).isLiked,true)
  r=await call(pub+'/interactions',a.token);checkPrivate(r);assert.equal((await r.json()).isLiked,false)
  r=await call('/api/studio/gallery?tool=beads&page=1&pageSize=16',b.token);assert.equal(r.status,200);checkPrivate(r)
  const publicGallery=await r.json();assert.equal(publicGallery.total,1);assert.deepEqual(publicGallery.projects.map((x:{id:string})=>x.id),[approved.id]);assert.equal(publicGallery.projects[0].isFavorited,true)
  r=await call('/api/studio/gallery?tool=beads',a.token);assert.equal((await r.json()).projects[0].isFavorited,false)
  r=await call('/api/users/'+String(a.uid).padStart(5,'0')+'/studio-works?page=1',b.token);assert.equal(r.status,200);checkPrivate(r);assert.deepEqual((await r.json()).items.map((x:{id:string})=>x.id),[approved.id])
  assert.equal((await call(pub+'/favorite',b.token,'DELETE')).status,200)
  assert.equal((await call(pub+'/favorite',b.token,'DELETE')).status,200)
  assert.equal(await db.studioProjectFavorite.count({where:{projectId:approved.id,userId:b.id}}),0)
  assert.equal((await call(pub+'/download','bad','POST')).status,401)
  assert.equal((await call(pub+'/download',b.token,'POST')).status,200)
  assert.equal((await db.studioProject.findUniqueOrThrow({where:{id:approved.id}})).downloadCount,1)
  assert.equal((await call(path+'/publish',b.token,'POST')).status,404)
  const toDelete=await db.studioProject.create({data:{userId:a.id,toolSlug:'beads',title:'delete only this fixture',data:body.data}})
  assert.equal((await call(root+'/'+toDelete.id,b.token,'DELETE')).status,404)
  assert.equal((await call(root+'/'+toDelete.id,a.token,'DELETE')).status,200)
  assert.equal(await db.studioProject.count({where:{id:toDelete.id}}),0)
  // The real multipart physical-cover route writes to a synthetic object map.
  const makePng=async()=>new Uint8Array(await (await import('sharp')).default({create:{width:8,height:8,channels:4,background:'#00ff00'}}).png().toBuffer())
  const form=new FormData();form.append('file',new Blob([await makePng()],{type:'image/png'}),'fixture.png')
  const multipart=(path:string,token:string,method:string,body:FormData)=>fetch(local+path,{method,headers:{'X-ECFC-Client':'android',authorization:'Bearer '+token},body,signal:AbortSignal.timeout(30_000)})
  r=await multipart('/api/uploads/studio-physical-cover',a.token,'POST',form);assert.equal(r.status,200,await r.clone().text())
  const cover=(await r.json()).url as string
  const beforeForeign=await db.studioProject.count({where:{userId:b.id}})
  assert.equal((await call(root,b.token,'POST',{...body,projectId:'foreign-cover-'+randomUUID(),physicalCoverImage:cover})).status,400)
  assert.equal(await db.studioProject.count({where:{userId:b.id}}),beforeForeign)
  assert.equal((await call(root,a.token,'POST',{...body,description:'saved fixture description',physicalCoverImage:cover})).status,200)
  assert.equal((await call(root,a.token,'POST',{...body,physicalCoverImage:cover})).status,200)
  assert.equal((await db.studioProject.findUniqueOrThrow({where:{id}})).description,'saved fixture description')
  assert.equal((await call(root,a.token,'POST',{...body,description:null,physicalCoverImage:cover})).status,200)
  assert.equal((await db.studioProject.findUniqueOrThrow({where:{id}})).description,null)
  assert.ok((await db.studioProject.findUniqueOrThrow({where:{id}})).physicalCoverImage)
  assert.equal((await call(path+'/publish',a.token,'POST')).status,200)
  assert.equal((await call(path+'/publish',a.token,'POST')).status,200)
  assert.equal((await db.studioProject.findUniqueOrThrow({where:{id}})).reviewStatus,'PENDING')
  assert.equal((await call(path+'/public',b.token)).status,404)

  // Creator stickers use the real owner/status handlers, not a public store read.
  const seededPack=await db.stickerPack.create({data:{creatorId:a.id,name:'fixture rejected',coverUrl:cover,status:'REJECTED'}})
  const bPack=await db.stickerPack.create({data:{creatorId:b.id,name:'fixture B only',status:'REJECTED'}})
  const seedSticker=async(i:number)=>db.sticker.create({data:{packId:seededPack.id,name:'贴'+i,url:cover,sort:i}})
  await Promise.all(Array.from({length:6},(_,i)=>seedSticker(i)))
  const packPath='/api/stickers/my/'+seededPack.id
  r=await call('/api/stickers/my?page=1',a.token);checkPrivate(r);assert.deepEqual((await r.json()).uploads.map((x:{id:string})=>x.id),[seededPack.id])
  r=await call('/api/stickers/my?page=1',b.token);checkPrivate(r);assert.deepEqual((await r.json()).uploads.map((x:{id:string})=>x.id),[bPack.id])
  assert.equal((await call(packPath,b.token)).status,403)
  assert.equal((await call(packPath+'/submit',b.token,'POST')).status,403)
  r=await call(packPath,a.token);checkPrivate(r);assert.equal((await r.json()).pack.stickers.length,6)
  const edit=new FormData();edit.append('name','fixture corrected');edit.append('description','fixture edited')
  assert.equal((await multipart(packPath,b.token,'PATCH',edit)).status,403)
  r=await multipart(packPath,a.token,'PATCH',edit);assert.equal(r.status,200,await r.clone().text())
  assert.equal((await db.stickerPack.findUniqueOrThrow({where:{id:seededPack.id}})).name,'fixture corrected')
  const target=await db.sticker.findFirstOrThrow({where:{packId:seededPack.id}})
  assert.equal((await call('/api/stickers/'+target.id,b.token,'DELETE')).status,404)
  assert.equal((await call('/api/stickers/'+target.id,a.token,'DELETE')).status,200)
  assert.equal((await call(packPath+'/submit',a.token,'POST')).status,400) // now five
  const stickerForm=new FormData();stickerForm.append('file',new Blob([await makePng()],{type:'image/png'}),'new-sticker.png');stickerForm.append('type','STATIC');stickerForm.append('name','新图')
  assert.equal((await multipart(packPath+'/stickers',b.token,'POST',stickerForm)).status,403)
  r=await multipart(packPath+'/stickers',a.token,'POST',stickerForm);assert.equal(r.status,201,await r.clone().text())
  assert.equal(await db.sticker.count({where:{packId:seededPack.id}}),6)
  assert.equal((await call(packPath+'/submit',a.token,'POST')).status,200)
  assert.equal((await call(packPath+'/submit',a.token,'POST')).status,409)
  assert.equal((await db.stickerPack.findUniqueOrThrow({where:{id:seededPack.id}})).status,'PENDING')
  assert.equal((await multipart(packPath,a.token,'PATCH',edit)).status,409)
  const packForm=new FormData();packForm.append('name','native fixture package');packForm.append('type','STATIC');packForm.append('cover',new Blob([await makePng()],{type:'image/png'}),'cover.png')
  for(let i=0;i<6;i++){packForm.append('stickerFiles',new Blob([await makePng()],{type:'image/png'}),'sticker-'+i+'.png');packForm.append('stickerNames','图'+i)}
  r=await multipart('/api/stickers/upload-pack',b.token,'POST',packForm);assert.equal(r.status,200,await r.clone().text())
  const submitted=(await r.json()).packId as string
  assert.equal((await db.stickerPack.findUniqueOrThrow({where:{id:submitted}})).creatorId,b.id)
  assert.equal(await db.sticker.count({where:{packId:submitted}}),6)
  assert.equal((await call('/api/stickers/my/'+submitted,a.token)).status,403)
  assert.equal((await call('/api/stickers/my','bad')).status,401)
  await db.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}})
  assert.equal((await call('/api/stickers/my',a.token)).status,401)
  assert.equal((await call(pub+'/public',a.token)).status,401)
  assert.equal((await call(pub+'/download',a.token,'POST')).status,401)
  assert.equal((await call(path,a.token)).status,401);assert.equal((await call(thumb,a.token)).status,401)
  assert.equal(await db.studioProject.count({where:{toolSlug:'beads'}}),5);assert.equal(await db.growthTaskCompletion.count({where:{taskCode:'FIRST_BEAD_PROJECT'}}),1)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:a.id}})).points,afterCommunityPoints);assert.equal((await db.user.findUniqueOrThrow({where:{id:b.id}})).points,1000)
  console.info(JSON.stringify({realHttp:true,realMiddleware:true,realMySQL:true,syntheticStorage:true,accounts:2,stableProjectId:true,ownership:true,thumbnailDigest:true,privateThumbnail:true,revenueOwnerIsolation:true,publicUploads,rewardLedgerConsistent:true,publicDetailSafe:true,creatorStickerOwnerIsolation:true,physicalCoverOwnerBound:true}))
})