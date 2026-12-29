import assert from 'node:assert/strict'
import { randomBytes,randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'

test('real isolated HTTP middleware and MySQL: notification target resolves paginated and nested post replies without exposing deleted, private, banned or cross-post rows', {skip:process.env.NATIVE_NOTIFICATION_FOCUS_QA!=='1',timeout:180000},async t=>{
  assert.equal(process.env.NATIVE_NOTIFICATION_FOCUS_QA,'1')
  const url=new URL(process.env.DATABASE_URL||'')
  assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname,url.search],['mysql:','127.0.0.1','33441','/ecfc_notification_focus_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  const {prisma:db}=await import('@/lib/prisma')
  t.after(()=>db.$disconnect())
  assert.equal(await db.user.count(),0)
  const {createMobileAccessToken}=await import('@/lib/mobile-auth')
  const {setBetaAccessRequired}=await import('@/lib/mobile-beta')
  await setBetaAccessRequired(false)
  const {middleware}=await import('../middleware')
  const {NextRequest}=await import('next/server')
  const {GET}=await import('../app/api/posts/[postId]/replies/route')
  const seed=async(status:'ACTIVE'|'BANNED'='ACTIVE')=>{
    const name='qa-notice-'+randomUUID()
    const user=await db.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',status,role:'USER',Profile:{create:{displayName:name}}}})
    const session=await db.mobileAuthSession.create({data:{userId:user.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900000)}})
    return {...user,session,token:await createMobileAccessToken(user.id,session.id)}
  }
  const [a,b,blocked]=await Promise.all([seed(),seed(),seed('BANNED')])
  const board=await db.board.create({data:{slug:'qa-'+randomUUID(),name:'isolated board'}})
  const publishedAt=new Date('2026-10-10T00:00:00Z')
  const post=await db.post.create({data:{boardId:board.id,authorId:a.id,title:'synthetic post',content:'isolated',publishedAt}})
  const otherPost=await db.post.create({data:{boardId:board.id,authorId:b.id,title:'other post',content:'other',publishedAt}})
  const privatePost=await db.post.create({data:{boardId:board.id,authorId:a.id,title:'private post',content:'private',visibility:'PRIVATE',publishedAt}})
  const bannedPost=await db.post.create({data:{boardId:board.id,authorId:blocked.id,title:'banned post',content:'banned',publishedAt}})
  const prefix='qa'+randomUUID().replaceAll('-','')
  const ts=(n:number)=>new Date(publishedAt.getTime()+n*1000)
  const rootIds=Array.from({length:45},(_,n)=>prefix+'root'+n)
  await db.reply.createMany({data:rootIds.map((id,n)=>({id,authorId:a.id,postId:post.id,content:'root '+n,createdAt:ts(n),floorNumber:n+1,likeCount:n}))})
  const focusRoot=rootIds[40]
  const childIds=Array.from({length:70},(_,n)=>prefix+'child'+n)
  await db.reply.createMany({data:childIds.map((id,n)=>({id,authorId:b.id,postId:post.id,parentId:focusRoot,content:'bounded child '+n,createdAt:ts(100+n)}))})
  const nested=await db.reply.create({data:{id:prefix+'nested',authorId:b.id,postId:post.id,parentId:childIds[69],content:'precise focus nested',createdAt:ts(200)}})
  const pinned=await db.reply.create({data:{id:prefix+'pinned',authorId:a.id,postId:post.id,content:'pinned root',isPinned:true,createdAt:ts(300)}})
  const pinnedChild=await db.reply.create({data:{id:prefix+'pinnedChild',authorId:b.id,postId:post.id,parentId:pinned.id,content:'pinned child focus',createdAt:ts(301)}})
  const deleted=await db.reply.create({data:{id:prefix+'deleted',authorId:a.id,postId:post.id,content:'SECRET_DELETED',isDeleted:true,createdAt:ts(400)}})
  const orphan=await db.reply.create({data:{id:prefix+'orphan',authorId:b.id,postId:post.id,parentId:deleted.id,content:'SECRET_ORPHAN',createdAt:ts(401)}})
  const hidden=await db.reply.create({data:{id:prefix+'hidden',authorId:blocked.id,postId:post.id,content:'SECRET_BANNED',createdAt:ts(402)}})
  const cross=await db.reply.create({data:{id:prefix+'cross',authorId:b.id,postId:otherPost.id,content:'SECRET_CROSS_POST',createdAt:ts(403)}})
  const crossParent=await db.reply.create({data:{id:prefix+'crossParent',authorId:b.id,postId:post.id,parentId:cross.id,content:'SECRET_CROSS_PARENT',createdAt:ts(404)}})
  const privateReply=await db.reply.create({data:{id:prefix+'private',authorId:a.id,postId:privatePost.id,content:'SECRET_PRIVATE',createdAt:ts(405)}})
  const bannedReply=await db.reply.create({data:{id:prefix+'bannedPost',authorId:a.id,postId:bannedPost.id,content:'SECRET_BANNED_POST',createdAt:ts(406)}})
  await db.replyLike.create({data:{userId:b.id,replyId:nested.id}})
  let origin=''
  const server=createServer(async(req,res)=>{
    try{
      const headers=new Headers()
      for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
      const requestUrl=origin+req.url
      const match=/^\/api\/posts\/([^/]+)\/replies$/.exec(new URL(requestUrl).pathname)
      if(!match){res.writeHead(404);res.end();return}
      const send=async(response:Response)=>{res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))}
      const ingress=await middleware(new NextRequest(requestUrl,{method:'GET',headers}))
      if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
      await send(await GET(new Request(requestUrl,{headers}),{params:Promise.resolve({postId:match[1]})}))
    }catch(error){console.error('isolated focused reply HTTP failure',error);res.writeHead(500);res.end()}
  })
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address();assert.ok(address&&typeof address!=='string');origin='http://127.0.0.1:'+address.port
  const path=(postId:string,focus?:string,sort='floor',direction='asc')=>'/api/posts/'+encodeURIComponent(postId)+'/replies?sort='+sort+'&direction='+direction+'&pageSize=20'+(focus?'&focus='+encodeURIComponent(focus):'')
  const call=(postId:string,focus?:string,token?:string,sort='floor',direction='asc')=>fetch(origin+path(postId,focus,sort,direction),{headers:token?{Authorization:'Bearer '+token}:undefined})
  type Row={id:string;content:string;author:{id:string};liked:boolean;replies?:Row[]}
  type Body={page:number;hasMore:boolean;focus?:{status:string;id?:string;rootId?:string};replies:Row[];pinned:Row|null}
  const flatten=(rows:Row[]):Row[]=>rows.flatMap(row=>[row,...flatten(row.replies||[])])
  const success=async(response:Response)=>{assert.equal(response.status,200,await response.clone().text());assert.match(response.headers.get('cache-control')||'',/private.*no-store/);assert.match(response.headers.get('vary')||'',/Authorization/i);return response.json() as Promise<Body>}
  const ordinary=await success(await call(post.id,undefined,b.token))
  assert.equal(ordinary.page,1);assert.equal(ordinary.focus,undefined);assert.ok(!flatten(ordinary.replies).some(row=>row.id===nested.id))
  const result=await success(await call(post.id,nested.id,b.token))
  assert.deepEqual(result.focus,{status:'found',id:nested.id,rootId:focusRoot})
  assert.equal(result.page,3)
  const root=result.replies.find(row=>row.id===focusRoot);assert.ok(root)
  const direct=root.replies?.find(row=>row.id===childIds[69]);assert.ok(direct)
  assert.equal(direct.replies?.find(row=>row.id===nested.id)?.liked,true)
  const viewerA=await success(await call(post.id,nested.id,a.token));assert.equal(flatten(viewerA.replies).find(row=>row.id===nested.id)?.liked,false)
  const pinnedFocus=await success(await call(post.id,pinnedChild.id,b.token));assert.equal(pinnedFocus.page,1);assert.equal(pinnedFocus.pinned?.id,pinned.id);assert.equal(pinnedFocus.pinned?.replies?.find(row=>row.id===pinnedChild.id)?.id,pinnedChild.id)
  const latest=await success(await call(post.id,nested.id,b.token,'floor','desc'));assert.equal(latest.page,1);assert.equal(latest.focus?.rootId,focusRoot)
  const hot=await success(await call(post.id,nested.id,b.token,'hot'));assert.equal(hot.page,1);assert.equal(hot.focus?.rootId,focusRoot)
  for(const id of [deleted.id,orphan.id,hidden.id,cross.id,crossParent.id,privateReply.id,randomUUID()]){
    const row=await success(await call(post.id,id,b.token))
    assert.deepEqual(row.focus,{status:'unavailable'})
    assert.doesNotMatch(JSON.stringify(row),/SECRET_DELETED|SECRET_ORPHAN|SECRET_BANNED|SECRET_CROSS_POST|SECRET_CROSS_PARENT|SECRET_PRIVATE/)
  }
  for(const [id,focus] of [[privatePost.id,privateReply.id],[bannedPost.id,bannedReply.id]])assert.equal((await call(id,focus,b.token)).status,404)
  assert.equal((await call(post.id,nested.id)).status,401)
  assert.ok([401,403].includes((await call(post.id,nested.id,'bad-token')).status))
  assert.equal((await call(post.id,'../other',b.token)).status,400)
  await db.mobileAuthSession.update({where:{id:b.session.id},data:{revokedAt:new Date()}})
  assert.ok([401,403].includes((await call(post.id,nested.id,b.token)).status))
})
