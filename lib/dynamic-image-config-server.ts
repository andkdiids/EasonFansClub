import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { defaultDynamicImageConfig, DYNAMIC_IMAGE_CONFIG_KEY, DYNAMIC_IMAGE_CONFIG_GROUP, parseDynamicImageConfig, type DynamicImageConfig } from './dynamic-image-config'
type Db=Pick<Prisma.TransactionClient,'siteSetting'>
export async function getDynamicImageConfig(database:Db=prisma){
  const row=await database.siteSetting.findUnique({where:{key:DYNAMIC_IMAGE_CONFIG_KEY},select:{value:true,updatedAt:true}})
  if(!row)return {config:defaultDynamicImageConfig(),revision:null}
  const config=parseDynamicImageConfig(JSON.parse(row.value))
  if(!config)throw Error('Invalid persisted dynamic image configuration')
  return {config,revision:row.updatedAt.toISOString()}
}
export async function saveDynamicImageConfig(database:Db,config:DynamicImageConfig,revision:string|null){
  const validated=parseDynamicImageConfig(config)
  if(!validated)throw Error('Invalid dynamic image configuration')
  const data={value:JSON.stringify(validated),valueType:'JSON' as const,group:DYNAMIC_IMAGE_CONFIG_GROUP,label:'动态图片管理'}
  if(revision===null){await database.siteSetting.create({data:{key:DYNAMIC_IMAGE_CONFIG_KEY,...data}});return true}
  const before=new Date(revision)
  if(!Number.isFinite(before.getTime())||before.toISOString()!==revision)return false
  const result=await database.siteSetting.updateMany({where:{key:DYNAMIC_IMAGE_CONFIG_KEY,updatedAt:before},
    data:{...data,updatedAt:new Date(Math.max(Date.now(),before.getTime()+1))}})
  return result.count===1
}
