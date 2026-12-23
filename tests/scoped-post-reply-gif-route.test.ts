import assert from 'node:assert/strict'
import Module from 'node:module'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { defaultDynamicImageConfig } from '../lib/dynamic-image-config'
import { PUBLIC_COS_HOST } from '../lib/media-url'
import { validateScopedDynamicReferences,readScopedDynamicContentUrl } from '../lib/scoped-dynamic-content'
const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
test('real post and forum reply GIF upload endpoints use separate grants, exact original bytes and per-module quota',async()=>{
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown},load=loader._load
  const actor={id:'fixture-user',role:'USER'}
  let config=defaultDynamicImageConfig(),postEnabled=true,activity=false,validOrigin=true
  const usage=new Map<string,{value:string;updatedAt:Date}>(),uploaded:{key:string;body:Buffer}[]=[]
  const settings={
    findUnique:async({where}:{where:{key:string}})=>where.key==='media.dynamicImagePolicyV2'?{value:JSON.stringify(config),updatedAt:new Date(1)}:usage.get(where.key)||null,
    create:async({data}:{data:{key:string;value:string}})=>{usage.set(data.key,{value:data.value,updatedAt:new Date()})},
    updateMany:async({where,data}:{where:{key:string;updatedAt:Date};data:{value:string;updatedAt:Date}})=>{const row=usage.get(where.key);if(!row||row.updatedAt.getTime()!==where.updatedAt.getTime())return {count:0};usage.set(where.key,{value:data.value,updatedAt:data.updatedAt});return {count:1}},
  }
  const db={siteSetting:settings,post:{findFirst:async({where}:{where:{id:string}})=>postEnabled?{id:where.id}:null},activity:{findFirst:async()=>activity?{id:'activity'}:null}}
  try{
    loader._load=function(req,parent,isMain){
      if(req==='@/lib/security')return {requireRequestUser:async()=>({user:actor,response:null}),resolveRequestAuth:async()=>({user:actor,response:null}),rejectInvalidRequestOrigin:()=>validOrigin?null:new Response(null,{status:403}),enforceApiRateLimit:async()=>null,isAdminRole:()=>false,sanitizeText:(x:unknown)=>typeof x==='string'?x:'',getClientIp:()=>null}
      if(req==='@/lib/prisma'||req==='./prisma')return {prisma:db}
      if(req==='@/lib/admin-permissions')return {hasAdminPermission:async()=>false}
      if(req==='@/lib/images'||req==='./images')return {publicImageUrl:(x:string)=>x,storedImageUrl:(x:string)=>x}
      if(req==='./site-media-storage')return {uploadSiteImage:async(p:{key:string;body:Buffer})=>{uploaded.push(p);return 'https://'+PUBLIC_COS_HOST+'/'+p.key}}
      return load.call(this,req,parent,isMain)
    }
    const post=await import('../app/api/uploads/post-gif/route')
    const replies=await import('../app/api/posts/[postId]/replies/route')
    async function upload(kind:'post'|'reply',target='post-A',extra=false){
      const form=new FormData();form.append('file',new File([new Uint8Array(gif)],'raw.gif',{type:'image/gif'}));if(extra)form.append('module','comment')
      const req=new Request('https://ecfc.invalid/'+(kind==='post'?'api/uploads/post-gif':'api/posts/'+target+'/replies'),{method:'POST',body:form})
      return kind==='post'?post.POST(req):replies.POST(req,{params:Promise.resolve({postId:target})})
    }
    assert.equal((await upload('post')).status,403)
    assert.equal((await upload('reply')).status,403)
    config={...config,policy:{enabled:true,ordinaryUploadsEnabled:true,grants:[{module:'post',allUsers:true}]},limits:{...config.limits,post:{...config.limits.post,dailyCount:1},comment:{...config.limits.comment,dailyCount:1}}}
    assert.equal((await upload('reply')).status,403)
    assert.equal((await upload('post','post-A',true)).status,400)
    const original=await upload('post');assert.equal(original.status,200,await original.clone().text())
    const postUrl=(await original.json()).url
    assert.equal((await upload('post')).status,429)
    config={...config,policy:{...config.policy,grants:[{module:'post',allUsers:true},{module:'comment',allUsers:true}]}}
    postEnabled=false;assert.equal((await upload('reply')).status,404);postEnabled=true
    activity=true;assert.equal((await upload('reply')).status,403);activity=false
    validOrigin=false;assert.equal((await upload('reply')).status,403);validOrigin=true
    const comment=await upload('reply');assert.equal(comment.status,200,await comment.clone().text())
    const replyUrl=(await comment.json()).url
    assert.equal((await upload('reply')).status,429)
    assert.equal(uploaded.length,2)
    for(const item of uploaded)assert.deepEqual(item.body,gif)
    assert.deepEqual(readScopedDynamicContentUrl(postUrl),{kind:'post',ownerId:actor.id})
    assert.deepEqual(readScopedDynamicContentUrl(replyUrl),{kind:'reply',ownerId:actor.id,postId:'post-A'})
    assert.ok(validateScopedDynamicReferences({imageUrls:[postUrl],richContent:{type:'image',attrs:{src:postUrl}}},{kind:'post',ownerId:actor.id}))
    assert.ok(!validateScopedDynamicReferences({imageUrls:[replyUrl]},{kind:'post',ownerId:actor.id}))
    const wrongPost=await replies.POST(new Request('https://ecfc.invalid/api/posts/post-B/replies',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({content:'test',imageUrls:[replyUrl]})}),{params:Promise.resolve({postId:'post-B'})})
    assert.equal(wrongPost.status,400);assert.equal((await wrongPost.json()).code,'DYNAMIC_MEDIA_SCOPE_INVALID')
    actor.id='other';assert.ok(!validateScopedDynamicReferences({imageUrls:[postUrl]},{kind:'post',ownerId:'other'}))
    assert.ok(validateScopedDynamicReferences({imageUrls:['https://'+PUBLIC_COS_HOST+'/content/other/'+randomUUID()+'/source.webp']},{kind:'post',ownerId:'other'}))
  }finally{loader._load=load}
})
