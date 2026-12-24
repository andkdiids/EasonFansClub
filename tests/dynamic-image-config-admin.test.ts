import assert from 'node:assert/strict'
import Module from 'node:module'
import { before, after, test } from 'node:test'
import { defaultDynamicImageConfig, parseDynamicImageConfig, type DynamicImageConfig } from '../lib/dynamic-image-config'
type Loader={_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
const loader=Module as unknown as Loader,realLoad=loader._load
let row:{value:string;updatedAt:Date}|null=null
let role='USER',rejectOrigin=false
const audit:unknown[]=[]
let api:typeof import('../app/api/admin/dynamic-image-settings/route')
const setting={
  findUnique:async()=>row,
  create:async({data}:{data:{value:string}})=>{if(row)throw Object.assign(Error('duplicate'),{code:'P2002'});row={value:data.value,updatedAt:new Date(Date.now())};return row},
  updateMany:async({where,data}:{where:{updatedAt:Date};data:{value:string;updatedAt:Date}})=>{if(!row||row.updatedAt.getTime()!==where.updatedAt.getTime())return {count:0};row={value:data.value,updatedAt:data.updatedAt};return {count:1}},
}
const tx={siteSetting:setting,adminAction:{create:async(p:unknown)=>{audit.push(p)}}}
before(async()=>{
  loader._load=function(req,parent,isMain){
    if(req==='@/lib/security')return {requireAdmin:async()=>role==='ADMIN'?{user:{id:'fixture-admin'}}:{user:null,response:new Response(null,{status:403})},rejectInvalidRequestOrigin:()=>rejectOrigin?new Response(null,{status:403}):null,enforceApiRateLimit:async()=>null}
    if(req==='@/lib/prisma')return {prisma:{...tx,$transaction:async(fn:(tx:unknown)=>Promise<unknown>)=>fn(tx)}}
    return realLoad.call(this,req,parent,isMain)
  }
  api=await import('../app/api/admin/dynamic-image-settings/route')
})
after(()=>{loader._load=realLoad})
const put=(config:unknown,revision:string|null)=>api.PUT(new Request('https://fixture.test/api/admin/dynamic-image-settings',{method:'PUT',headers:{'content-type':'application/json'},body:JSON.stringify({config,revision})}))
test('strict admin-config validator rejects unknown roles, duplicate grants, malformed group and invalid limits',()=>{
  const d=defaultDynamicImageConfig();assert.ok(parseDynamicImageConfig(d))
  assert.equal(d.policy.ordinaryUploadsEnabled,false)
  assert.equal(parseDynamicImageConfig({...d,policy:{...d.policy,grants:[{module:'avatar',roles:['INVENTED']}]}}),null)
  assert.equal(parseDynamicImageConfig({...d,policy:{...d.policy,grants:[{module:'avatar'},{module:'avatar'}]}}),null)
  assert.equal(parseDynamicImageConfig({...d,policy:{...d.policy,grants:[{module:'avatar',groupIds:['missing']}]}}),null)
  assert.equal(parseDynamicImageConfig({...d,limits:{...d.limits,avatar:{...d.limits.avatar,maxBytes:99_999_999,dailyBytes:1}}}),null)
})
test('admin settings API default deny and revision guard, ordinary/cross-origin denied, persisted config and audit',async()=>{
  assert.equal((await api.GET()).status,403)
  assert.equal((await put(defaultDynamicImageConfig(),null)).status,403)
  assert.equal(row,null)
  role='ADMIN';rejectOrigin=true
  assert.equal((await put(defaultDynamicImageConfig(),null)).status,403)
  rejectOrigin=false
  const initial=await api.GET()
  assert.equal(initial.status,200);assert.match(initial.headers.get('cache-control')||'',/no-store/)
  const body=await initial.json();assert.equal(body.revision,null);assert.equal(body.config.policy.ordinaryUploadsEnabled,false)
  const config:DynamicImageConfig={...body.config,policy:{enabled:true,ordinaryUploadsEnabled:true,grants:[{module:'avatar',userIds:['fixture-user']}]}}
  const saved=await put(config,null);assert.equal(saved.status,200)
  const updated=await saved.json();assert.ok(updated.revision);assert.deepEqual(updated.config.policy.grants[0].userIds,['fixture-user'])
  assert.equal(audit.length,1)
  assert.equal((await put(config,null)).status,409)
  assert.equal((await put({...config,groups:[{id:'g',name:'',userIds:[]}]},updated.revision)).status,400)
  const disabled={...updated.config,policy:{...updated.config.policy,ordinaryUploadsEnabled:false}}
  const savedAgain=await put(disabled,updated.revision);assert.equal(savedAgain.status,200)
  assert.equal((await (await api.GET()).json()).config.policy.ordinaryUploadsEnabled,false)
  assert.equal(audit.length,2)
})
