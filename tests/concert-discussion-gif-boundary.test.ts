import assert from 'node:assert/strict'
import Module from 'node:module'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { defaultDynamicImageConfig } from '../lib/dynamic-image-config'
import { PUBLIC_COS_HOST } from '../lib/media-url'
const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
test('real concert discussion route requires trusted scope, grant, owner and quota, preserves GIF bytes and writes only actual comment',async()=>{
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown},load=loader._load
  const actor={id:'fixture-user',role:'USER'}
  let config=defaultDynamicImageConfig()
  const usage=new Map<string,{value:string;updatedAt:Date}>()
  const uploaded:{key:string;body:Buffer}[]=[]
  let comments=0,allowed=true,validOrigin=true
  const settings={
    findUnique:async({where}:{where:{key:string}})=>where.key==='media.dynamicImagePolicyV2'?{value:JSON.stringify(config),updatedAt:new Date(1)}:usage.get(where.key)||null,
    create:async({data}:{data:{key:string;value:string}})=>{usage.set(data.key,{value:data.value,updatedAt:new Date()})},
    updateMany:async({where,data}:{where:{key:string;updatedAt:Date};data:{value:string;updatedAt:Date}})=>{const row=usage.get(where.key);if(!row||row.updatedAt.getTime()!==where.updatedAt.getTime())return {count:0};usage.set(where.key,{value:data.value,updatedAt:data.updatedAt});return {count:1}},
  }
  const prismaFixture={siteSetting:settings,
    concertEvent:{findFirst:async({where}:{where:{slug:string}})=>allowed?{id:where.slug==='a'?'eventA':'eventB'}:null},
    concertShow:{findFirst:async({where}:{where:{id:string}})=>({id:where.id})},
    $transaction:async(fn:(tx:unknown)=>unknown)=>fn({concertDiscussionComment:{create:async({data}:{data:{content:string;authorId:string;images:{create:{url:string;sortOrder:number}[]}}})=>{
      comments++;return {id:'comment-'+comments,content:data.content,createdAt:new Date(),authorId:data.authorId,parentCommentId:null,images:data.images.create.map(i=>({...i,id:'image'})),author:{id:data.authorId,nickname:'Fixture',Profile:null}}
    }}})
  }
  try{
    loader._load=function(req,parent,isMain){
      if(req==='@/lib/security')return {resolveRequestAuth:async()=>({user:actor,response:null}),rejectInvalidRequestOrigin:()=>validOrigin?null:new Response(null,{status:403}),enforceApiRateLimit:async()=>null}
      if(req==='@/lib/prisma')return {prisma:prismaFixture}
      if(req==='@/lib/content-moderation')return {checkBannedWords:async()=>({blocked:false})}
      if(req==='@/lib/friend-display')return {getPublicUserDisplayName:()=> 'Fixture'}
      if(req==='@/lib/images'||req==='./images')return {publicImageUrl:(x:string)=>x}
      if(req==='./site-media-storage')return {uploadSiteImage:async(p:{key:string;body:Buffer})=>{uploaded.push(p);return 'https://'+PUBLIC_COS_HOST+'/'+p.key}}
      return load.call(this,req,parent,isMain)
    }
    const route=await import('../app/api/concert-events/[slug]/discussion/route')
    async function upload(slug='a',showId='showA',bytes=gif,extra=false){
      const form=new FormData();form.append('file',new File([new Uint8Array(bytes)],'test.gif',{type:'image/gif'}))
      if(extra)form.append('module','post')
      return route.POST(new Request('https://ecfc.invalid/api/concert-events/'+slug+'/discussion?showId='+showId,{method:'POST',body:form}),{params:Promise.resolve({slug})})
    }
    async function submit(url:string,slug='a',showId='showA'){
      return route.POST(new Request('https://ecfc.invalid/api/concert-events/'+slug+'/discussion?showId='+showId,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:randomUUID(),content:'fixture',imageUrls:[url]})}),{params:Promise.resolve({slug})})
    }
    assert.equal((await upload()).status,403)
    config={...config,policy:{enabled:true,ordinaryUploadsEnabled:true,grants:[{module:'post',allUsers:true}]}}
    assert.equal((await upload()).status,403)
    config={...config,policy:{enabled:true,ordinaryUploadsEnabled:true,grants:[{module:'comment',userIds:[actor.id]}]},limits:{...config.limits,comment:{...config.limits.comment,dailyCount:1}}}
    allowed=false;assert.equal((await upload()).status,404);allowed=true
    validOrigin=false;assert.equal((await upload()).status,403);validOrigin=true
    assert.equal((await upload('a','showA',gif,true)).status,400)
    const success=await upload();assert.equal(success.status,200,await success.clone().text())
    const url=(await success.json()).url
    assert.equal(uploaded.length,1);assert.deepEqual(uploaded[0].body,gif)
    assert.match(uploaded[0].key,/^content\/fixture-user\/concert-discussion\/eventA\/show-showA\/.+\/motion-original.gif$/)
    assert.equal(comments,0)
    assert.equal((await upload()).status,429)
    assert.equal((await submit(url,'b')).status,400)
    assert.equal((await submit(url,'a','showB')).status,400)
    actor.id='other';assert.equal((await submit(url)).status,400);actor.id='fixture-user'
    assert.equal((await submit(url)).status,201)
    assert.equal(comments,1)
    assert.equal((await submit('https://'+PUBLIC_COS_HOST+'/content/fixture-user/'+randomUUID()+'/source.webp')).status,201)
  }finally{loader._load=load}
})
