import assert from 'node:assert/strict'
import Module from 'node:module'
import { createHash } from 'node:crypto'
import { after, before, test } from 'node:test'
import sharp from 'sharp'
import type { MediaUploadObservation } from '../lib/media-object-inventory'

type InventoryRow=ReturnType<typeof import('../lib/media-object-inventory').buildContentImageInventoryRows>[number]
const originalLoad=(Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown})._load
const priorFlag=process.env.MEDIA_OBJECT_INVENTORY_V1
const priorDatabase=process.env.DATABASE_URL
let route:typeof import('../app/api/uploads/content-image/route')
let writes:InventoryRow[]=[]
let uploads:Array<{key:string;sha256:string;bytes:number}>=[]
let failStorage=false,failInventory=false
const fixtureDb={
  siteSetting:{findUnique:async()=>null},
  $transaction:async (op:(tx:unknown)=>Promise<unknown>)=>{
    if(failInventory)throw Error('synthetic inventory failure')
    return op({$queryRaw:async (_query:TemplateStringsArray,familyId:string)=>writes.filter(row=>row.familyId===familyId),mediaObjectInventory:{
      createMany:async ({data}:{data:InventoryRow[]})=>{writes.push(...data);return {count:data.length}},

    }})
  },
}
before(async()=>{
  // Never permit a missed module stub to reach a configured real database.
  process.env.DATABASE_URL='mysql://fixture:fixture@127.0.0.1:1/isolated_unreachable'
  ;(Module as unknown as {_load:typeof originalLoad})._load=function(request,parent,isMain){
    if(request==='@/lib/security')return {requireRequestUser:async()=>({user:{id:'fixture-owner',role:'USER'}}),enforceApiRateLimit:async()=>null}
    if(request==='@/lib/prisma')return {prisma:fixtureDb}
    if(request==='@/lib/tencent-cos')return {deleteFromCos:async()=>undefined}
    if(request==='@/lib/site-media-storage')return {
      uploadSiteImage:async (input:{key:string;body:Buffer;contentType:string;observe?:(receipt:MediaUploadObservation)=>void})=>{
        if(failStorage&&input.key.endsWith('/card.webp'))throw Error('synthetic storage failure')
        const sha256=createHash('sha256').update(input.body).digest('hex')
        uploads.push({key:input.key,sha256,bytes:input.body.length})
        input.observe?.({backend:'COS',bucket:'synthetic-1234567890',region:'ap-guangzhou',objectKey:input.key,
          sha256,bytes:input.body.length,contentType:input.contentType})
        return 'https://media.fixture.invalid/'+input.key
      },
    }
    return originalLoad.call(this,request,parent,isMain)
  }
  route=await import('../app/api/uploads/content-image/route')
})
after(()=>{
  ;(Module as unknown as {_load:typeof originalLoad})._load=originalLoad
  if(priorFlag===undefined)delete process.env.MEDIA_OBJECT_INVENTORY_V1
  else process.env.MEDIA_OBJECT_INVENTORY_V1=priorFlag
  if(priorDatabase===undefined)delete process.env.DATABASE_URL
  else process.env.DATABASE_URL=priorDatabase
})
async function upload(){
  const png=await sharp({create:{width:64,height:48,channels:3,background:'#b0a7d2'}}).png().toBuffer()
  const form=new FormData();form.append('file',new File([png],'test.png',{type:'image/png'}))
  return route.POST(new Request('https://fixture.invalid/api/uploads/content-image',{method:'POST',body:form}))
}
test('actual normalized upload route observes exact 4 successfully written roles only when enabled',async()=>{
  delete process.env.MEDIA_OBJECT_INVENTORY_V1
  assert.equal((await upload()).status,200)
  assert.equal(writes.length,0);assert.equal(uploads.length,4)
  uploads=[];writes=[]
  process.env.MEDIA_OBJECT_INVENTORY_V1='1'
  const response=await upload()
  assert.equal(response.status,200)
  assert.equal((await response.json()).mimeType,'image/webp')
  assert.equal(writes.length,4);assert.equal(uploads.length,4)
  for(const row of writes){
    const observed=uploads.find(u=>u.key===row.objectKey)
    assert.ok(observed);assert.equal(row.sha256,observed.sha256);assert.equal(row.bytes,observed.bytes)
  }
  assert.equal(new Set(writes.map(w=>w.familyId)).size,1)
  uploads=[];writes=[];failStorage=true
  assert.equal((await upload()).status,502);assert.equal(writes.length,0)
  failStorage=false;failInventory=true;uploads=[]
  assert.equal((await upload()).status,200);assert.equal(writes.length,0);assert.equal(uploads.length,4)
})