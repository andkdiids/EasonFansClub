import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'

// Explicit opt-in only. This program never accepts a remote database or URL.
const configPath=process.env.ANYWHERE_DOOR_QA_SECRET_FILE
if(!configPath)throw Error('ANYWHERE_DOOR_QA_SECRET_FILE is required')
const config=JSON.parse(readFileSync(configPath,'utf8')) as {databaseUrl:string;baseUrl:string;jwtSecret:string;mobileSecret:string;password:string;email:string}
if(config.databaseUrl!=='mysql://root@127.0.0.1:33389/ecfc_anywhere_native_qa'||config.baseUrl!=='http://127.0.0.1:32189')throw Error('Dedicated local QA environment required')
process.env.DATABASE_URL=config.databaseUrl
process.env.JWT_SECRET=config.jwtSecret
process.env.MOBILE_ACCESS_TOKEN_SECRET=config.mobileSecret
process.env.ANYWHERE_DOOR_ENABLED='true'
const checks:string[]=[]
const pass=(message:string)=>{checks.push(message);console.log('CHECK_PASS '+message)}
async function main(){
  const {prisma}=await import('../lib/prisma')
  const {hashPassword}=await import('../lib/password')
  const {issueMobileSession,getMobileUserById}=await import('../lib/mobile-auth')
  const {createSessionToken,authCookieName}=await import('../lib/auth')
  const {setBetaAccessRequired}=await import('../lib/mobile-beta')
  const {getPublicSocialPostFeed}=await import('../lib/social-posts')
  try {
  // Only this program's fixtures, guarded by the exact dedicated local URL.
  await prisma.socialPostComment.deleteMany({where:{postId:{startsWith:'qa-door-'},parentId:{not:null}}})
  await prisma.socialPostComment.deleteMany({where:{postId:{startsWith:'qa-door-'}}})
  await prisma.socialPost.deleteMany({where:{id:{startsWith:'qa-door-'}}})
  await prisma.notification.deleteMany({where:{recipientId:{in:['qa-anywhere-a','qa-anywhere-b','qa-anywhere-admin']}}})
  await prisma.rateLimitLog.deleteMany()
  const passwordHash=await hashPassword(config.password)
  const ids=['qa-anywhere-a','qa-anywhere-b','qa-anywhere-admin']
  for(const [index,id]of ids.entries())await prisma.user.upsert({where:{id},update:{passwordHash,emailVerifiedAt:new Date()},create:{id,username:id,usernameNormalized:id,nickname:['随意门测试甲','随意门测试乙','随意门管理员'][index],email:index===0?config.email:`${id}@example.invalid`,passwordHash,emailVerifiedAt:new Date(),status:'ACTIVE',role:index===2?'SUPER_ADMIN':'USER'}})
  await setBetaAccessRequired(false)
  for (const id of ids) await prisma.profile.upsert({where:{userId:id},update:{},create:{userId:id,displayName:'随意门隔离测试资料'}})
  for(let i=0;i<25;i++)await prisma.socialPost.upsert({where:{id:'qa-door-'+i},update:{status:'READY'},create:{id:'qa-door-'+i,externalId:'native-qa-'+i,authorUsername:'随意门同步作者',caption:i===0?'随意门原生联调：多图与视频，点赞及评论与 Web 共用数据。':'分页动态 '+i,publishedAt:new Date(Date.now()-i*60000),mediaType:i===0?'CAROUSEL':'IMAGE',status:'READY',provider:'isolated-native-qa',media:{create:i===0?[{type:'IMAGE',storageUrl:'/uploads/anywhere-native-qa/image.png',width:800,height:600,sortOrder:0},{type:'IMAGE',storageUrl:'/uploads/anywhere-native-qa/image2.png',width:600,height:800,sortOrder:1},{type:'VIDEO',storageUrl:'/uploads/anywhere-native-qa/video.mp4',thumbnailUrl:'/uploads/anywhere-native-qa/image.png',width:640,height:480,sortOrder:2}]:[{type:'IMAGE',storageUrl:'/uploads/anywhere-native-qa/image.png',width:800,height:600,sortOrder:0}]}}})
  await prisma.socialPost.upsert({where:{id:'qa-door-hidden'},update:{status:'HIDDEN'},create:{id:'qa-door-hidden',externalId:'native-qa-hidden',authorUsername:'hidden',publishedAt:new Date(),mediaType:'TEXT',status:'HIDDEN',provider:'isolated-native-qa'}})
  for(let i=0;i<25;i++)await prisma.socialPostComment.upsert({where:{id:'qa-door-c-'+i},update:{},create:{id:'qa-door-c-'+i,postId:'qa-door-0',authorId:ids[1],content:'分页评论 '+i,createdAt:new Date(Date.now()-3600000+i*1000)}})
  await prisma.socialPostComment.upsert({where:{id:'qa-door-focus-reply'},update:{},create:{id:'qa-door-focus-reply',postId:'qa-door-0',parentId:'qa-door-c-24',authorId:ids[0],content:'通知定位到未在首屏的回复'}})
  const users=await Promise.all(ids.map(id=>getMobileUserById(id)))
  const sessions=await Promise.all(users.map(user=>{assert.ok(user);return issueMobileSession(user)}))
  const auth=(i:number)=>({Authorization:'Bearer '+sessions[i].accessToken})
  async function req(path:string,status:number,method='GET',body?:unknown,headers:Record<string,string>={}){
    const response=await fetch(config.baseUrl+path,{method,headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...headers},body:body===undefined?undefined:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(240000)})
    assert.equal(response.status,status,`${method} ${path}: expected ${status}, got ${response.status}`)
    const value=await response.json();return value
  }
    await req('/api/anywhere-door',401);pass('unauthenticated browsing follows Web login requirement')
    await req('/api/anywhere-door',401,'GET',undefined,{Authorization:'Bearer invalid'});pass('invalid Bearer denied')
    const principal=await prisma.user.findUniqueOrThrow({where:{id:ids[0]}})
    const cookie=await createSessionToken({id:principal.id,uid:principal.uid,username:principal.username,nickname:principal.nickname,role:principal.role})
    const web=await req('/api/anywhere-door',200,'GET',undefined,{Cookie:`${authCookieName}=${cookie}`})
    const mobile=await req('/api/anywhere-door',200,'GET',undefined,auth(0))
    assert.deepEqual(mobile,web);assert.deepEqual(mobile,await getPublicSocialPostFeed({viewerId:ids[0]}));pass('Cookie/Bearer/Web service feed parity')
    assert.equal(mobile.items.length,20);assert.equal(mobile.items[0].id,'qa-door-0');assert.ok(!mobile.items.some((p:{id:string})=>p.id==='qa-door-hidden'))
    assert.equal(typeof mobile.nextCursor,'string')
    const page=await req('/api/anywhere-door?cursor='+encodeURIComponent(mobile.nextCursor!),200,'GET',undefined,auth(0));assert.equal(page.items.length,5);pass('publication sort, ready filter and feed cursor')
    await req('/api/anywhere-door?cursor=invalid',400,'GET',undefined,auth(0));await req('/api/anywhere-door/qa-door-hidden',404,'GET',undefined,auth(0))
    const p=await req('/api/anywhere-door/qa-door-0',200,'GET',undefined,auth(0));assert.equal(p.post.media.length,3);assert.ok(p.post.media.every((m:{url:string})=>m.url.startsWith('/uploads/anywhere-native-qa/')));pass('localized image/video projection')
    const likes=await Promise.all(Array.from({length:8},()=>req('/api/anywhere-door/qa-door-0/like',200,'POST',{liked:true},auth(0))))
    assert.ok(likes.every(r=>r.liked===true&&r.likeCount===1));assert.equal(await prisma.socialPostLike.count({where:{postId:'qa-door-0',userId:ids[0]}}),1);pass('real MySQL concurrent desired likes exactly once')
    await req('/api/anywhere-door/qa-door-0/like',200,'POST',{liked:false},auth(0))
    const legacy=await req('/api/anywhere-door/qa-door-0/like',200,'POST',undefined,auth(0));assert.equal(legacy.liked,true)
    const legacyOff=await req('/api/anywhere-door/qa-door-0/like',200,'POST',undefined,auth(0));assert.equal(legacyOff.liked,false);pass('legacy toggle preserved and unlike works')
    const key=randomUUID(),body={content:'并发提交只生成一条评论'}
    const created=await Promise.all(Array.from({length:6},()=>req('/api/anywhere-door/qa-door-0/comments',201,'POST',body,{...auth(0),'Idempotency-Key':key})))
    assert.equal(new Set(created.map(r=>r.comment.id)).size,1);assert.equal(await prisma.socialPostComment.count({where:{postId:'qa-door-0',content:body.content}}),1);pass('real MySQL concurrent keyed comments exactly once')
    const replay=await req('/api/anywhere-door/qa-door-0/comments',201,'POST',body,{...auth(0),'Idempotency-Key':key});assert.equal(replay.comment.id,created[0].comment.id);pass('lost-response replay returns original comment')
    const lossKey=randomUUID(),lossBody={content:'实际断开响应后的安全重试'}
    const proxy=createServer(async(incoming,outgoing)=>{
      try {
        if(incoming.url!=='/api/anywhere-door/qa-door-0/comments'||incoming.method!=='POST'){outgoing.writeHead(404).end();return}
        const chunks:Buffer[]=[];for await(const chunk of incoming)chunks.push(Buffer.from(chunk))
        const upstream=await fetch(config.baseUrl+incoming.url,{method:'POST',headers:{...auth(0),'Content-Type':'application/json','Idempotency-Key':lossKey},body:Buffer.concat(chunks).toString('utf8')})
        await upstream.arrayBuffer();outgoing.destroy()
      }catch{outgoing.writeHead(502).end()}
    })
    await new Promise<void>(resolve=>proxy.listen(32190,'127.0.0.1',resolve))
    try{await assert.rejects(fetch('http://127.0.0.1:32190/api/anywhere-door/qa-door-0/comments',{method:'POST',body:JSON.stringify(lossBody)}))}finally{proxy.closeAllConnections();await new Promise<void>(resolve=>proxy.close(()=>resolve()))}
    const lossReplay=await req('/api/anywhere-door/qa-door-0/comments',201,'POST',lossBody,{...auth(0),'Idempotency-Key':lossKey})
    assert.ok(lossReplay.comment.id);assert.equal(await prisma.socialPostComment.count({where:{postId:'qa-door-0',content:lossBody.content}}),1);pass('actual transport response loss safely retries without duplicate')
    await req('/api/anywhere-door/qa-door-0/comments',409,'POST',{content:'different'},{...auth(0),'Idempotency-Key':key})
    await req('/api/anywhere-door/qa-door-0/comments',403,'POST',{content:'cross-origin'},{...auth(0),Origin:'https://evil.invalid','Sec-Fetch-Site':'cross-site'});pass('retry key conflict and cross-origin protection')
    const pageComments=await req('/api/anywhere-door/qa-door-0/comments?limit=20',200,'GET',undefined,auth(0));assert.equal(pageComments.comments.length,20);assert.ok(pageComments.nextCursor)
    const more=await req('/api/anywhere-door/qa-door-0/comments?limit=20&cursor='+encodeURIComponent(pageComments.nextCursor),200,'GET',undefined,auth(0));assert.ok(more.comments.length>0);pass('comment pagination')
    const focus=await req('/api/anywhere-door/qa-door-0?focus=qa-door-focus-reply',200,'GET',undefined,auth(0));assert.equal(focus.post.focusComment.id,'qa-door-c-24');assert.equal(focus.post.focusComment.replies[0].id,'qa-door-focus-reply');pass('off-page notification focus')
    const replyKey=randomUUID(),replyBody={content:'回复通知只生成一次',parentId:'qa-door-c-0'}
    const replies=await Promise.all(Array.from({length:3},()=>req('/api/anywhere-door/qa-door-0/comments',201,'POST',replyBody,{...auth(0),'Idempotency-Key':replyKey})))
    assert.equal(new Set(replies.map(r=>r.comment.id)).size,1)
    const notices=await prisma.notification.findMany({where:{recipientId:ids[1],key:'social-comment:'+replies[0].comment.id}});assert.equal(notices.length,1);assert.equal(notices[0].link,`/anywhere-door/qa-door-0#comment-${replies[0].comment.id}`);pass('reply notification deduplicated with existing anchor contract')
    await req('/api/anywhere-door/qa-door-0/comments',400,'POST',{content:'nested',parentId:replies[0].comment.id},auth(0))
    await req('/api/anywhere-door/qa-door-0/comments',400,'POST',{content:'字'.repeat(301)},auth(1));await req('/api/anywhere-door/qa-door-0/comments',201,'POST',{content:'字'.repeat(300)},auth(1));pass('one-level replies and 300/301 boundary')
    await req('/api/anywhere-door/comments/'+created[0].comment.id,403,'DELETE',undefined,auth(1))
    await req('/api/anywhere-door/comments/'+created[0].comment.id,200,'DELETE',undefined,auth(0))
    await req('/api/anywhere-door/comments/'+replies[0].comment.id,200,'DELETE',undefined,auth(2));pass('author/admin delete and other-user denial')
    const jwt=await import('jose');const invalidTime=await new jwt.SignJWT({userId:ids[0],sessionId:'missing',typ:'mobile_access'}).setProtectedHeader({alg:'HS256'}).setIssuer('ecfc').setAudience('ecfc-mobile').setExpirationTime(Math.floor(Date.now()/1000)-1).sign(new TextEncoder().encode(config.mobileSecret))
    await req('/api/anywhere-door',401,'GET',undefined,{Authorization:'Bearer '+invalidTime,Cookie:`${authCookieName}=${cookie}`});pass('expired Bearer never falls back to valid Cookie')
    const refreshed=await req('/api/mobile/auth/refresh',200,'POST',{refreshToken:sessions[0].refreshToken});assert.ok(refreshed.accessToken);await req('/api/anywhere-door',200,'GET',undefined,{Authorization:'Bearer '+refreshed.accessToken});pass('real refresh token exchange and Bearer reread')
    const uiRoot=await req('/api/anywhere-door/qa-door-0/comments',201,'POST',{content:'真机页面联调通知主评论'},auth(0))
    const uiReply=await req('/api/anywhere-door/qa-door-0/comments',201,'POST',{content:'通知打开原生详情并定位到此回复',parentId:uiRoot.comment.id},auth(1))
    writeFileSync(new URL('../uploads/anywhere-native-qa/ui-target.json','file:///'+process.cwd().replace(/\\/g,'/')+'/'),JSON.stringify({postId:'qa-door-0',commentId:uiReply.comment.id}))
    // Store no tokens. Credentials remain only in the protected local config.
    writeFileSync(new URL('../uploads/anywhere-native-qa/http-results.json', 'file:///'+process.cwd().replace(/\\/g,'/')+'/'),JSON.stringify({baseUrl:config.baseUrl,database:'ecfc_anywhere_native_qa',checks,passed:checks.length,productionTouched:false},null,2))
    console.log('ANYWHERE_REAL_MYSQL_HTTP_CHECKS_PASS='+checks.length)
  }finally{await prisma.$disconnect()}
}
main().catch(error=>{const name=error instanceof Error?error.name:'Unknown';const message=error instanceof Error?error.message:'';const missing=message.match(/Argument `([a-zA-Z0-9]+)` is missing/);console.error('ANYWHERE_QA_FAILED',name,missing?'missing-field:'+missing[1]:name==='AssertionError'?message:'details retained only in protected local diagnostics');process.exitCode=1})
