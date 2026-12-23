import test from 'node:test'
import assert from 'node:assert/strict'
import Module from 'node:module'
import { randomUUID,createHash } from 'node:crypto'
import { mkdtemp,realpath,rm,readFile,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BADGE_GIF_PART_BYTES,createBadgeGifPartStore } from '../lib/badge-gif-parts'
type Row={id:string;uploaderId:string;targetBadgeId:string;sourceBytes:number;sourceKey:string;state:string;sourceSha256:string|null;createdAt:Date;leaseToken:string|null;leaseUntil:Date|null}
test('real resumable route verifies administrator, ownership, partition and exactly one original job',async()=>{
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
  const originalLoad=loader._load
  const root=await realpath(await mkdtemp(join(tmpdir(),'ecfc-part-route-')))
  const actor={id:'fixtureA',role:'ADMIN'};let invalidOrigin=false
  const rows:Row[]=[]
  let queueCount=0
  const match=(row:Row,where:Record<string,unknown>):boolean=>Object.entries(where).every(([k,v])=>k==='OR'?(v as Record<string,unknown>[]).some(item=>match(row,item)):k==='createdAt'?row.createdAt<(v as {lt:Date}).lt:k==='leaseUntil'&&v&&typeof v==='object'?Boolean(row.leaseUntil&&row.leaseUntil<=(v as {lte:Date}).lte):row[k as keyof Row]===v)
  const table={
    findFirst:async({where}:{where:Record<string,unknown>})=>rows.find(row=>match(row,where))??null,
    findMany:async({where}:{where:Record<string,unknown>})=>rows.filter(row=>match(row,where)),
    aggregate:async({where}:{where:Record<string,unknown>})=>({_sum:{sourceBytes:rows.filter(row=>match(row,where)).reduce((sum,row)=>sum+row.sourceBytes,0)}}),
    count:async({where}:{where:Record<string,unknown>})=>rows.filter(row=>match(row,where)).length,
    create:async({data}:{data:Row})=>{if(rows.some(r=>r.id===data.id))throw new Error('duplicate');const row={...data,state:'UPLOADING',sourceSha256:null,createdAt:new Date(),leaseToken:null,leaseUntil:null};rows.push(row);return row},
    updateMany:async({where,data}:{where:Record<string,unknown>;data:Partial<Row>})=>{const matching=rows.filter(row=>match(row,where));for(const row of matching)Object.assign(row,data);if(data.state==='QUEUED')queueCount+=matching.length;return {count:matching.length}},
  }
  const db={badgeGifAsset:table,badge:{findUnique:async()=>({id:'badge1'})},siteSetting:{findUnique:async()=>null},$transaction:async(fn:(tx:{badgeGifAsset:typeof table})=>unknown)=>fn({badgeGifAsset:table})}
  try{
    process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED='1';process.env.BADGE_GIF_SOURCE_DIR=root
    loader._load=function(req,parent,isMain){
      if(req==='@/lib/security')return {rejectInvalidRequestOrigin:()=>invalidOrigin?new Response(null,{status:403}):null,requireAdmin:async()=>actor.role==='ADMIN'?{user:actor}:{response:new Response(null,{status:403})}}
      if(req==='@/lib/prisma'||req==='./prisma')return {prisma:db}
      return originalLoad.call(this,req,parent,isMain)
    }
    const route=await import('../app/api/admin/badges/motion/chunks/route')
    const id=randomUUID()
    const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
    const comments=Buffer.concat([Buffer.from([0x21,0xfe]),...Array.from({length:17000},()=>Buffer.concat([Buffer.from([255]),Buffer.alloc(255,32)])),Buffer.from([0])])
    const raw=Buffer.concat([gif.subarray(0,-1),comments,Buffer.from([0x3b])])
    const digest=(buf:Buffer)=>createHash('sha256').update(buf).digest('hex')
    async function send(action:string,method:'POST'|'PUT'|'GET'='POST',other:Record<string,string>={},part?:Buffer,badgeId='badge1'){
      return route[method](new Request('https://ecfc.invalid/api/admin/badges/motion/chunks?'+new URLSearchParams({action,id,badgeId,...other}),{method,body:part?new Uint8Array(part):undefined,headers:part?{'Content-Type':'application/octet-stream'}:undefined}))
    }
    actor.role='USER';assert.equal((await send('init','POST',{bytes:String(raw.length)})).status,403)
    actor.role='ADMIN';invalidOrigin=true;assert.equal((await send('init','POST',{bytes:String(raw.length)})).status,403);invalidOrigin=false
    assert.equal((await send('init','POST',{bytes:String(raw.length)})).status,201)
    assert.equal((await send('init','POST',{bytes:String(raw.length)})).status,200)
    const busyRow=rows.find(r=>r.id===id)!
    busyRow.leaseToken='other-upload';busyRow.leaseUntil=new Date(Date.now()+60000)
    assert.equal((await send('part','PUT',{index:'0',sha256:digest(raw.subarray(0,BADGE_GIF_PART_BYTES))},raw.subarray(0,BADGE_GIF_PART_BYTES))).status,409)
    busyRow.leaseToken=null;busyRow.leaseUntil=null
    const capacityIds=Array.from({length:4},()=>randomUUID())
    for(const capacityId of capacityIds)rows.push({id:capacityId,uploaderId:'other',targetBadgeId:'badge1',sourceKey:'badge-gif/raw/'+capacityId+'/original.gif',sourceBytes:128*1024*1024,state:'UPLOADING',sourceSha256:null,createdAt:new Date(),leaseToken:null,leaseUntil:null})
    const overflow=await route.POST(new Request('https://ecfc.invalid/api/admin/badges/motion/chunks?'+new URLSearchParams({action:'init',id:randomUUID(),badgeId:'badge1',bytes:String(raw.length)}),{method:'POST'}))
    assert.equal(overflow.status,503);assert.equal((await overflow.json()).code,'BADGE_GIF_STORAGE_BUDGET')
    for(const capacityId of capacityIds)rows.splice(rows.findIndex(r=>r.id===capacityId),1)

    actor.id='fixtureB';assert.equal((await send('status','GET')).status,404)
    actor.id='fixtureA';assert.equal((await send('status','GET',{},undefined,'badge2')).status,404)
    const first=raw.subarray(0,BADGE_GIF_PART_BYTES),second=raw.subarray(BADGE_GIF_PART_BYTES)
    assert.equal((await send('part','PUT',{index:'0',sha256:digest(first)},first)).status,200)
    assert.equal((await send('complete')).status,409)
    assert.deepEqual((await (await send('status','GET')).json()).parts,[{index:0,sha256:digest(first)}])
    assert.equal((await send('part','PUT',{index:'1',sha256:digest(second)},second)).status,200)
    assert.equal((await send('complete')).status,202)
    assert.equal((await send('complete')).status,202)
    assert.equal(queueCount,1)
    assert.equal(rows.length,1)
    assert.deepEqual(await readFile(join(root,id+'.gif')),raw)
    const store=createBadgeGifPartStore(root)!
    const expired=randomUUID(),active=randomUUID(),unknown=randomUUID()
    const old=new Date(Date.now()-26*60*60*1000)
    for(const rowId of [expired,active]){
      const row:Row={id:rowId,uploaderId:'fixtureA',targetBadgeId:'badge1',state:'UPLOADING',sourceBytes:gif.length,sourceKey:'badge-gif/raw/'+rowId+'/original.gif',sourceSha256:null,createdAt:old,leaseToken:rowId===active?'active':null,leaseUntil:rowId===active?new Date(Date.now()+60000):null}
      rows.push(row);await store.ensure(rowId)
      await store.put(rowId,gif.length,0,digest(gif),new Request('http://localhost',{method:'PUT',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array(gif)}))
      await writeFile(join(root,rowId+'.gif'),gif)
    }
    await store.ensure(unknown)
    const maintenance=await import('../app/api/internal/daily-jobs/badge-gif-upload-maintenance/route')
    process.env.DAILY_JOB_SECRET='fixture-secret'
    assert.equal((await maintenance.POST(new Request('http://localhost',{method:'POST',headers:{'x-daily-job-secret':'wrong'}}))).status,403)
    const result=await maintenance.POST(new Request('http://localhost',{method:'POST',headers:{'x-daily-job-secret':'fixture-secret'}}))
    assert.equal(result.status,200);assert.deepEqual(await result.json(),{cleaned:1,activityCleaned:0})
    assert.equal(rows.find(r=>r.id===expired)?.state,'FAILED')
    assert.equal(rows.find(r=>r.id===active)?.state,'UPLOADING')
    assert.equal(await store.contains(expired),false);assert.equal(await store.contains(active),true);assert.equal(await store.contains(unknown),true)
    assert.deepEqual(await readFile(join(root,expired+'.gif')),gif)
    assert.deepEqual(await readFile(join(root,id+'.gif')),raw)
    delete process.env.DAILY_JOB_SECRET
  }finally{
    loader._load=originalLoad
    delete process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED;delete process.env.BADGE_GIF_SOURCE_DIR
    await rm(root,{recursive:true,force:true})
  }
})
