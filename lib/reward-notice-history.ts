import type { PrismaClient } from '@prisma/client'
import { historicalRewardKey, readRewardNoticeLink, rewardNoticeLink } from './reward-notice-link'

type Notice = {id:string;type:string;key:string|null;link:string|null;activityId?:string|null}

/** Migration-free read compatibility. At most two indexed batch reads per page;
 * new notices carrying their immutable ledger ID cost nothing here. */
export async function resolveLegacyRewardNoticeLinks(db:Pick<PrismaClient,'userReward'|'pointLog'>,owner:string,items:Notice[],onError:(e:unknown)=>void) {
  const candidates=items.flatMap(item=>{
    if (readRewardNoticeLink(item.link)?.recordId) return []
    const key=historicalRewardKey(item,owner)
    return key ? [{...key,id:item.id}] : []
  })
  const links=new Map<string,string>()
  if (!candidates.length) return links
  for (const c of candidates) if(c.alwaysFee) links.set(c.id,rewardNoticeLink())
  const grantIds=candidates.flatMap(c=>c.personalRewardId ? [c.personalRewardId]:[])
  const [logs,rewards]=await Promise.allSettled([
    db.pointLog.findMany({where:{userId:owner,points:{gt:0},businessKey:{in:candidates.map(c=>c.businessKey)}},select:{id:true,businessKey:true}}),
    grantIds.length ? db.userReward.findMany({where:{userId:owner,registrationFeeAmount:{gt:0},id:{in:grantIds}},select:{id:true}}) : Promise.resolve([]),
  ])
  if(logs.status==='rejected') onError(logs.reason)
  if(rewards.status==='rejected') onError(rewards.reason)
  const byKey=new Map((logs.status==='fulfilled'?logs.value:[]).map(row=>[row.businessKey,row.id]))
  const paid=new Set((rewards.status==='fulfilled'?rewards.value:[]).map(row=>row.id))
  for(const c of candidates){
    const id=byKey.get(c.businessKey)
    if(id || (c.personalRewardId && paid.has(c.personalRewardId))) links.set(c.id,rewardNoticeLink(id))
  }
  return links
}
