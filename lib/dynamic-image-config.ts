import { DYNAMIC_IMAGE_MODULES, type DynamicImageModule, type DynamicImagePolicy, type DynamicImageGrant } from './dynamic-image-upload-policy'
export const ORDINARY_DYNAMIC_MODULES = ['avatar', 'profile-background', 'feedback', 'today-image'] as const
export const DYNAMIC_IMAGE_CONFIG_KEY = 'media.dynamicImagePolicyV2'
export const DYNAMIC_IMAGE_CONFIG_GROUP = 'dynamic-image-policy-v2'
export type DynamicImageLimits = Readonly<{
  maxBytes:number; maxWidth:number; maxHeight:number; maxFrames:number; maxDurationMs:number; maxFrameRate:number;
  dailyCount:number; maxPerRequest:number; dailyBytes:number; storageBytes:number; maxConcurrent:number; perMinute:number
}>
export type DynamicImageGroup = Readonly<{id:string; name:string; userIds:readonly string[]}>
export type DynamicImageConfig = Readonly<{
  policy:DynamicImagePolicy
  limits:Readonly<Record<DynamicImageModule,DynamicImageLimits>>
  groups:readonly DynamicImageGroup[]
}>
const MiB=1024*1024
function limits(bytes=5*MiB, pixels=1024, duration=10000):DynamicImageLimits {
  return {maxBytes:bytes,maxWidth:pixels,maxHeight:pixels,maxFrames:600,maxDurationMs:duration,maxFrameRate:60,
    dailyCount:10,maxPerRequest:1,dailyBytes:50*MiB,storageBytes:500*MiB,maxConcurrent:1,perMinute:3}
}
export function defaultDynamicImageConfig():DynamicImageConfig {
  const entries=DYNAMIC_IMAGE_MODULES.map(module=>[module,
    module==='avatar'?limits(5*MiB,512,10000):
    module==='profile-background'?limits(10*MiB,1920,15000):
    module==='post'?limits(15*MiB,1920,30000):
    module==='comment'?limits(5*MiB,1024,10000):limits()] as const)
  return {policy:{enabled:true,ordinaryUploadsEnabled:false,grants:[]},
    limits:Object.fromEntries(entries) as Record<DynamicImageModule,DynamicImageLimits>,groups:[]}
}
const obj=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v)
const int=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max
const ident=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v)
const uniqueStrings=(v:unknown,max:number):v is string[]=>Array.isArray(v)&&v.length<=max&&v.every(ident)&&new Set(v).size===v.length
export const LIMIT_FIELDS:ReadonlyArray<{key:keyof DynamicImageLimits;min:number;max:number;label:string}>=[
  {key:'maxBytes',min:1,max:100*MiB,label:'单文件字节'},
  {key:'maxWidth',min:1,max:8192,label:'最大宽度'},
  {key:'maxHeight',min:1,max:8192,label:'最大高度'},
  {key:'maxFrames',min:1,max:10000,label:'最大帧数'},
  {key:'maxDurationMs',min:1,max:600000,label:'最长动画（毫秒）'},
  {key:'maxFrameRate',min:1,max:240,label:'最大帧率'},
  {key:'dailyCount',min:1,max:1000,label:'每日次数'},
  {key:'maxPerRequest',min:1,max:20,label:'单次上传数量'},
  {key:'dailyBytes',min:1,max:1024*MiB,label:'每日累计字节'},
  {key:'storageBytes',min:1,max:10*1024*MiB,label:'存储预留额度（字节）'},
  {key:'maxConcurrent',min:1,max:20,label:'上传并发'},
  {key:'perMinute',min:1,max:60,label:'每分钟上传次数'},
]
export function parseDynamicImageConfig(value:unknown):DynamicImageConfig|null{
  if(!obj(value)||!obj(value.policy)||!obj(value.limits)||!Array.isArray(value.groups))return null
  const {policy}=value
  if(typeof policy.enabled!=='boolean'||typeof policy.ordinaryUploadsEnabled!=='boolean'||!Array.isArray(policy.grants)||policy.grants.length>100)return null
  if(value.groups.length>100||Object.keys(value.limits).length!==DYNAMIC_IMAGE_MODULES.length)return null
  const groups:DynamicImageGroup[]=[]
  for(const g of value.groups){
    if(!obj(g)||!ident(g.id)||typeof g.name!=='string'||!g.name.trim()||g.name.length>80||!uniqueStrings(g.userIds,200))return null
    if(groups.some(other=>other.id===g.id))return null
    groups.push({id:g.id,name:g.name.trim(),userIds:[...g.userIds]})
  }
  const grants:DynamicImageGrant[]=[]
  for(const g of policy.grants){
    if(!obj(g)||typeof g.module!=='string'||!DYNAMIC_IMAGE_MODULES.includes(g.module as DynamicImageModule))return null
    if(g.allUsers!==undefined&&typeof g.allUsers!=='boolean')return null
    for(const field of ['userIds','groupIds','roles'] as const)if(g[field]!==undefined&&!uniqueStrings(g[field],200))return null
    if(grants.some(existing=>existing.module===g.module)||(g.roles as string[]|undefined)?.some(role=>!['USER','MODERATOR','ADMIN','SUPER_ADMIN'].includes(role)))return null
    if((g.groupIds as string[]|undefined)?.some(id=>!groups.some(group=>group.id===id)))return null
    grants.push({module:g.module as DynamicImageModule,allUsers:g.allUsers===true,
      userIds:[...((g.userIds||[]) as string[])],groupIds:[...((g.groupIds||[]) as string[])],roles:[...((g.roles||[]) as string[])]})
  }
  const validated:Partial<Record<DynamicImageModule,DynamicImageLimits>>={}
  for(const moduleScope of DYNAMIC_IMAGE_MODULES){
    const l=value.limits[moduleScope]
    if(!obj(l)||Object.keys(l).length!==LIMIT_FIELDS.length||LIMIT_FIELDS.some(f=>!int(l[f.key],f.min,f.max)))return null
    const typed=l as unknown as DynamicImageLimits
    if(typed.maxBytes>typed.dailyBytes||typed.maxBytes>typed.storageBytes)return null
    validated[moduleScope]={...typed}
  }
  const config={policy:{enabled:policy.enabled,ordinaryUploadsEnabled:policy.ordinaryUploadsEnabled,grants},limits:validated as Record<DynamicImageModule,DynamicImageLimits>,groups}
  // SiteSetting.value is database TEXT. Bound actual encoded bytes, not character count.
  if(new TextEncoder().encode(JSON.stringify(config)).length>60000)return null
  return config
}
