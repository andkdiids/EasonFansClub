import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { verifyAnnualMemoirSnapshotMigration } from './annual-memoir-snapshot.mysql.integration'
const config=JSON.parse(readFileSync(process.env.ANYWHERE_DOOR_QA_SECRET_FILE || '', 'utf8'))
if(config.databaseUrl!=='mysql://root@127.0.0.1:33389/ecfc_anywhere_native_qa'||config.baseUrl!=='http://127.0.0.1:32189')throw Error('ISOLATED_QA_ONLY')
process.env.DATABASE_URL=config.databaseUrl;process.env.JWT_SECRET=config.jwtSecret;process.env.MOBILE_ACCESS_TOKEN_SECRET=config.mobileSecret;process.env.ANYWHERE_DOOR_ENABLED='true'
async function main(){
 const {PrismaClient}=await import('@prisma/client'),{prisma}=await import('../lib/prisma')
 const {hashPassword}=await import('../lib/password')
 const {addFeedCommentPreviews}=await import('../lib/anywhere-door/feed-preview'),{getPublicSocialPostFeed}=await import('../lib/social-posts')
 const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth'),{createSessionToken,authCookieName}=await import('../lib/auth')
 const db=new PrismaClient(),checks:string[]=[]
 const prefix='qa-door-v4-'+randomUUID(),ids=[prefix+'-0',prefix+'-1',prefix+'-2'],userIds=[prefix+'-user-a',prefix+'-user-b']
 const pass=(s:string)=>{checks.push(s);console.log('CHECK_PASS '+s)}
 try{
  for(const [i,id] of userIds.entries())await prisma.user.create({data:{id,username:id,usernameNormalized:id,passwordHash:await hashPassword(randomUUID()),nickname:'隔离预览院友'+i,email:id+'@example.invalid',emailVerifiedAt:new Date(),status:'ACTIVE',Profile:{create:{displayName:'隔离预览院友'+i}}}})
  for(let i=0;i<ids.length;i++)await prisma.socialPost.create({data:{id:ids[i],externalId:ids[i],authorUsername:'隔离预览作者',publishedAt:new Date(Date.UTC(2026,11,4,0,0,i)),mediaType:'TEXT',status:'READY',provider:'isolated-v4'}})
  for(const [p,total] of [[1,2],[2,5]])for(let i=0;i<total;i++)await prisma.socialPostComment.create({data:{id:ids[p]+'-c'+i,postId:ids[p],authorId:userIds[0],content:'隔离原地评论'+i,createdAt:new Date(Date.UTC(2026,11,1,0,0,i))}})
  await prisma.socialPostComment.create({data:{id:ids[2]+'-deleted',postId:ids[2],authorId:userIds[0],content:'已删除不可见',deletedAt:new Date(),createdAt:new Date('2026-11-30T00:00:00Z')}})
  await prisma.socialPostComment.create({data:{id:ids[2]+'-reply',postId:ids[2],authorId:userIds[1],parentId:ids[2]+'-c0',content:'隔离一级回复'}})
  for(let i=1;i<5;i++)await prisma.socialPostComment.create({data:{id:ids[2]+'-reply-'+i,postId:ids[2],authorId:userIds[1],parentId:ids[2]+'-c0',content:'隔离回复分页'+i,createdAt:new Date(Date.UTC(2026,11,1,1,0,i))}})
  await prisma.socialPostComment.update({where:{id:ids[2]+'-reply'},data:{createdAt:new Date(Date.UTC(2026,11,1,1,0,0))}})
  const raw=(await getPublicSocialPostFeed({limit:50,viewerId:userIds[0]})).items.filter(p=>ids.includes(p.id))
  assert.equal(raw.length, ids.length)
  // Prisma skips comment-author/count lookups for an empty post. Compare a populated post
  // with the full batch regardless of the feed order or the order of the database rows.
  const populated=raw.find(post=>post.id===ids[2])
  assert.ok(populated, 'query-count comparison must use the populated fixture')
  // Prisma query events can arrive after the client promise resolves. Measure actual
  // server statements instead, on the one connection held by the interactive transaction.
  const {oneQueries,threeQueries,result}=await db.$transaction(async tx=>{
   const questions=async ()=>{
    const [row]=await tx.$queryRaw<Array<{Variable_name:string;Value:string}>>`SHOW SESSION STATUS LIKE 'Questions'`
    assert.equal(row?.Variable_name.toLowerCase(),'questions')
    const count=Number(row.Value)
    assert.ok(Number.isSafeInteger(count) && count>=0,'expected a valid MySQL session statement counter')
    return count
   }
   const calibration=await questions()
   await tx.$queryRaw`SELECT 1`
   const before=await questions()
   assert.equal(before-calibration,2,'counter must include our SELECT and the next snapshot')
   await addFeedCommentPreviews([populated],userIds[0],tx)
   const single=await questions()
   const result=await addFeedCommentPreviews(raw,userIds[0],tx)
   const batch=await questions()
   // Subtract exactly one SHOW (the ending snapshot) from each interval.
   return {oneQueries:single-before-1,threeQueries:batch-single-1,result}
  })
  assert.ok(oneQueries>0,'the populated single post must issue real queries')
  assert.equal(threeQueries,oneQueries,'query count must stay constant with populated roots');assert.ok(threeQueries<=5);pass('real MySQL query count stays constant for one versus three posts')
  const find=(id:string)=>result.find(p=>p.id===id)! as typeof result[number]&{commentsPreview:{id:string;canDelete:boolean;replyCount:number}[];commentsPreviewNextCursor:string|null}
  assert.equal(find(ids[0]).commentsPreview.length,0);assert.equal(find(ids[1]).commentsPreview.length,2);assert.equal(find(ids[2]).commentsPreview.length,3)
  assert.deepEqual(find(ids[2]).commentsPreview.map(c=>c.id),[0,1,2].map(i=>ids[2]+'-c'+i));assert.ok(find(ids[2]).commentsPreview.every(c=>c.canDelete));assert.equal(find(ids[2]).commentsPreview[0].replyCount,5);pass('zero/two/three roots, Web order, soft-delete exclusion and root reply counts')
  const user=(await getMobileUserById(userIds[0]))!,session=await issueMobileSession(user)
  const principal=await prisma.user.findUniqueOrThrow({where:{id:user.id}}),cookie=await createSessionToken({id:principal.id,uid:principal.uid,username:principal.username,nickname:principal.nickname,role:principal.role})
  async function get(path:string,headers:Record<string,string>,status=200){const r=await fetch(config.baseUrl+path,{headers,signal:AbortSignal.timeout(60000)});assert.equal(r.status,status,path);if(status===200){assert.match(r.headers.get('cache-control')||'',/no-store/);assert.match(r.headers.get('cache-control')||'',/max-age=0/);assert.doesNotMatch(r.headers.get('cache-control')||'',/public/);assert.match(r.headers.get('cdn-cache-control')||'',/no-store/);assert.match(r.headers.get('cloudflare-cdn-cache-control')||'',/no-store/);assert.match(r.headers.get('vary')||'',/Cookie/);assert.match(r.headers.get('vary')||'',/Authorization/)}return r.json()}
  const auth={Authorization:'Bearer '+session.accessToken}
  const legacy=await get('/api/anywhere-door?limit=50',{Cookie:authCookieName+'='+cookie});assert.ok(legacy.items.every((p:object)=>!Object.hasOwn(p,'commentsPreview')));pass('existing Cookie feed remains unchanged')
  const native=await get('/api/anywhere-door?limit=50&commentsPreview=1',auth);assert.equal(native.items.find((p:{id:string})=>p.id===ids[2]).commentsPreview.length,3);pass('real HTTP opt-in Bearer feed includes bounded previews')
  const more=await get('/api/anywhere-door/'+ids[2]+'/comments?limit=20&cursor='+encodeURIComponent(find(ids[2]).commentsPreviewNextCursor!),auth)
  assert.deepEqual(more.comments.map((c:{id:string})=>c.id),[3,4].map(i=>ids[2]+'-c'+i));pass('preview cursor continues existing HTTP comment pagination without duplicates')
  const cookiePreview=await get('/api/anywhere-door?limit=50&commentsPreview=1',{Cookie:authCookieName+'='+cookie});assert.deepEqual(cookiePreview,native);pass('Cookie and Bearer opt-in responses agree and remain uncacheable across browser and CDN')
  const replyFirst=await get('/api/anywhere-door/'+ids[2]+'/comments?limit=3&parentId='+ids[2]+'-c0',auth)
  assert.equal(replyFirst.comments.length,3);assert.equal(replyFirst.replyCount,5);assert.ok(replyFirst.nextCursor);assert.ok(replyFirst.comments.every((c:{canDelete:boolean})=>!c.canDelete))
  const replyMore=await get('/api/anywhere-door/'+ids[2]+'/comments?limit=3&parentId='+ids[2]+'-c0&cursor='+encodeURIComponent(replyFirst.nextCursor),auth)
  assert.equal(replyMore.comments.length,2);assert.equal(new Set([...replyFirst.comments,...replyMore.comments].map((c:{id:string})=>c.id)).size,5);pass('existing reply HTTP pages continue without duplicates or author permission leakage')
  await get('/api/anywhere-door?commentsPreview=1',{},401)
  await get('/api/anywhere-door?commentsPreview=1',{Authorization:'Bearer invalid'},401);pass('opt-in previews retain authentication')
  const other=await addFeedCommentPreviews(raw,userIds[1],db);assert.ok(other.every(p=>!('commentsPreview' in p)||p.commentsPreview.every(c=>!c.canDelete)));pass('preview delete permission follows the current viewer')
  const key=randomUUID(),text='隔离V4实际HTTP幂等评论'
  async function create(){const r=await fetch(config.baseUrl+'/api/anywhere-door/'+ids[2]+'/comments',{method:'POST',headers:{...auth,'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify({content:text}),signal:AbortSignal.timeout(60000)});assert.equal(r.status,201);return r.json()}
  const created=await Promise.all([create(),create(),create()]);const createdId=created[0].comment.id
  assert.equal(new Set(created.map(c=>c.comment.id)).size,1);assert.equal(await prisma.socialPostComment.count({where:{postId:ids[2],content:text}}),1);pass('real concurrent comment submissions preserve the existing idempotency contract')
  const otherUser=(await getMobileUserById(userIds[1]))!,otherSession=await issueMobileSession(otherUser)
  const denied=await fetch(config.baseUrl+'/api/anywhere-door/comments/'+createdId,{method:'DELETE',headers:{Authorization:'Bearer '+otherSession.accessToken},signal:AbortSignal.timeout(60000)});assert.equal(denied.status,403)
  const removed=await fetch(config.baseUrl+'/api/anywhere-door/comments/'+createdId,{method:'DELETE',headers:auth,signal:AbortSignal.timeout(60000)});assert.equal(removed.status,200)
  const record=await prisma.socialPostComment.findUniqueOrThrow({where:{id:createdId}});assert.ok(record.deletedAt);pass('actual HTTP deletion denies another viewer and soft-deletes the author own comment')
  const versions=await prisma.$queryRaw<{version:string}[]>`SELECT VERSION() AS version`
  writeFileSync(process.env.ANYWHERE_DOOR_QA_RESULT_FILE || join(tmpdir(),'anywhere-door-preview-qa-result.json'),JSON.stringify({productionTouched:false,database:'ecfc_anywhere_native_qa',mysqlVersion:versions[0].version,sourceHead:process.env.ANYWHERE_DOOR_QA_SOURCE_SHA || null,checks,oneQueries,threeQueries,passed:checks.length},null,2))
 }finally{
  await prisma.socialPostComment.deleteMany({where:{postId:{in:ids},parentId:{not:null}}});await prisma.socialPostComment.deleteMany({where:{postId:{in:ids}}});await prisma.socialPost.deleteMany({where:{id:{in:ids}}});await prisma.mobileAuthSession.deleteMany({where:{userId:{in:userIds}}});await prisma.rateLimitLog.deleteMany({where:{key:{in:userIds.map(id=>'user:'+id)}}});await prisma.profile.deleteMany({where:{userId:{in:userIds}}});await prisma.user.deleteMany({where:{id:{in:userIds}}});await db.$disconnect();await prisma.$disconnect()
 }
}
main().then(verifyAnnualMemoirSnapshotMigration).catch(e=>{console.error(e instanceof assert.AssertionError?e.message:e.name);process.exitCode=1})
