import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { webAccountPolicy,webAccountRenewalPolicy } from './web-account-web-policy'

const key='security.webMultiAccountV1'
const day=86400
export type WebAccountAdminConfig=Readonly<{
  enabled:boolean;maxSlots:number;memberSeconds:number;adminSeconds:number;
  absoluteSeconds:number;renewEnabled:boolean;switchesPerMinute:number;
  revocation:'affected-account-only'
}>
export const defaultWebAccountAdminConfig=():WebAccountAdminConfig=>{
  const policy=webAccountPolicy(),renewal=webAccountRenewalPolicy()
  return {enabled:true,maxSlots:policy.maxSlots,memberSeconds:policy.memberSeconds,adminSeconds:policy.adminSeconds,
    absoluteSeconds:renewal.absoluteSeconds,renewEnabled:true,switchesPerMinute:12,revocation:'affected-account-only'}
}
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max
export function parseWebAccountAdminConfig(value:unknown):WebAccountAdminConfig|null{
  if(!value||typeof value!=='object'||Array.isArray(value))return null
  const v=value as Record<string,unknown>
  if(typeof v.enabled!=='boolean'||typeof v.renewEnabled!=='boolean'||!integer(v.maxSlots,1,20)||
    !integer(v.memberSeconds,60,90*day)||!integer(v.adminSeconds,60,Math.min(v.memberSeconds,30*day))||
    !integer(v.absoluteSeconds,v.memberSeconds,90*day)||!integer(v.switchesPerMinute,1,30)||v.revocation!=='affected-account-only')return null
  return {enabled:v.enabled,maxSlots:v.maxSlots,memberSeconds:v.memberSeconds,adminSeconds:v.adminSeconds,
    absoluteSeconds:v.absoluteSeconds,renewEnabled:v.renewEnabled,switchesPerMinute:v.switchesPerMinute,revocation:v.revocation}
}
type Db=Pick<Prisma.TransactionClient,'siteSetting'>
export async function getWebAccountAdminConfig(database:Db=prisma):Promise<{config:WebAccountAdminConfig;revision:string|null}>{
  const row=await database.siteSetting.findUnique({where:{key},select:{value:true,updatedAt:true}})
  if(!row)return {config:defaultWebAccountAdminConfig(),revision:null}
  const config=parseWebAccountAdminConfig(JSON.parse(row.value))
  if(!config)throw Error('Invalid persisted Web account configuration')
  return {config,revision:row.updatedAt.toISOString()}
}
export async function saveWebAccountAdminConfig(database:Db,config:WebAccountAdminConfig,revision:string|null){
  if(!parseWebAccountAdminConfig(config))throw Error('Invalid Web account config')
  const data={value:JSON.stringify(config),valueType:'JSON' as const,group:'security',label:'Web 多账号设置'}
  if(revision===null){await database.siteSetting.create({data:{key,...data}});return true}
  const timestamp=new Date(revision)
  if(!Number.isFinite(timestamp.getTime())||timestamp.toISOString()!==revision)return false
  const result=await database.siteSetting.updateMany({where:{key,updatedAt:timestamp},data:{...data,updatedAt:new Date(Math.max(Date.now(),timestamp.getTime()+1))}})
  return result.count===1
}
export function renewalFromAdminConfig(config:WebAccountAdminConfig){
  return {...webAccountRenewalPolicy(),memberSeconds:config.memberSeconds,absoluteSeconds:config.absoluteSeconds,renewWithinSeconds:Math.max(1,Math.floor(config.memberSeconds/2))}
}
