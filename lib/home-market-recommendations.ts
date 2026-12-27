import { randomInt } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { normalizeAvatarFrameEffects } from '@/lib/avatar-frame-effects'
import { publicImageUrl } from '@/lib/images'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import type { AvatarFramePublicInfo } from '@/lib/avatar-frame'

export type HomeMarketRecommendation = Readonly<{
  id: string
  name: string
  creatorName: string
  frame: AvatarFramePublicInfo
}>

// Publication is the APPROVED active market submission, not visibility of the
// underlying creator's studio draft. Never return project/source asset fields.
const eligible = {
  listed: true, violationDisabled: false,
  AvatarFrame: { status: 'ACTIVE' },
  Creator: { status: 'ACTIVE', isDeleted: false },
  ActiveSubmission: { status: 'APPROVED' },
  Project: { toolSlug: 'avatar-frame' },
} satisfies Prisma.FrameMarketProductWhereInput
const POOL_SIZE = 64
const TTL_MS = 60_000
type Candidate = { id: string; listedAt: Date }
let pool: Candidate[] = []
let expiresAt = 0
let cursor: Candidate | undefined
let pending: Promise<Candidate[]> | undefined

// Keyset rotation across the existing listed/violationDisabled/listedAt
// index, with a bounded ID-only cache and one in-flight refresh per process.
async function candidates(now: number) {
  if (now < expiresAt) return pool
  if (pending) return pending
  pending = (async () => {
    const query = (after?: Candidate) => prisma.frameMarketProduct.findMany({
      where: { ...eligible, ...(after ? { OR: [
        { listedAt: { lt: after.listedAt } },
        { listedAt: after.listedAt, id: { lt: after.id } },
      ] } : {}) },
      orderBy: [{ listedAt:'desc' }, { id:'desc' }],
      select:{id:true,listedAt:true}, take:POOL_SIZE,
    })
    const rows = await query(cursor)
    const last = rows[rows.length-1]
    if (rows.length < POOL_SIZE && cursor) {
      const head = await query()
      pool = [...rows, ...head.filter(row=>!rows.some(item=>item.id===row.id))].slice(0,POOL_SIZE)
      cursor = pool[pool.length-1]
      if (head.length < POOL_SIZE) cursor = undefined
    } else {
      pool = rows
      cursor = rows.length===POOL_SIZE ? last : undefined
    }
    expiresAt = now + TTL_MS
    return pool
  })().finally(()=>{pending=undefined})
  return pending
}
function shuffled<T>(rows: readonly T[]) {
  const result=[...rows]
  for(let i=result.length-1;i>0;i--){const j=randomInt(i+1);[result[i],result[j]]=[result[j],result[i]]}
  return result
}

export async function getHomeMarketRecommendations(now=new Date()):Promise<HomeMarketRecommendation[]> {
  const rule=await prisma.frameMarketRule.findFirst({
    where:{effectiveAt:{lte:now}},orderBy:[{effectiveAt:'desc'},{version:'desc'}],select:{enabled:true},
  })
  if(!rule?.enabled)return []
  const ids=shuffled(await candidates(now.getTime())).map(row=>row.id)
  if(!ids.length)return []
  // Revalidate every candidate from the database, even on a warm cache. Only
  // IDs are cached; delisting/violation/account closure cannot reuse old media.
  const load=(selected:string[])=>prisma.frameMarketProduct.findMany({where:{...eligible,id:{in:selected}},select:{
    id:true,avatarFrameId:true,projectId:true,creatorId:true,
    Project:{select:{userId:true}},ActiveSubmission:{select:{projectId:true,creatorId:true}},
    AvatarFrame:{select:{name:true,imageUrl:true,avatarScale:true,avatarOffsetX:true,avatarOffsetY:true,frameScale:true,effects:true}},
    Creator:{select:{uid:true,nickname:true,username:true,usernameModerationStatus:true,nicknameModerationStatus:true,nicknameViolationDisplay:true,Profile:{select:{displayName:true,displayNameModerationStatus:true}}}},
  }})
  const result:HomeMarketRecommendation[]=[]
  async function append(selected:string[]){
  const byId=new Map((await load(selected)).map(row=>[row.id,row]))
  for(const id of selected){
    const row=byId.get(id)
    if(!row||row.Project.userId!==row.creatorId||row.ActiveSubmission.projectId!==row.projectId||row.ActiveSubmission.creatorId!==row.creatorId)continue
    const imageUrl=publicImageUrl(row.AvatarFrame.imageUrl)
    if(!imageUrl)continue
    const {name,avatarScale,avatarOffsetX,avatarOffsetY,frameScale,effects}=row.AvatarFrame
    result.push({id,name,creatorName:getPublicUserDisplayName(row.Creator),frame:{frameId:row.avatarFrameId,name,imageUrl,avatarScale,avatarOffsetX,avatarOffsetY,frameScale,effects:normalizeAvatarFrameEffects(effects)}})
    if(result.length===4)break
  }
  }
  await append(ids.slice(0,12))
  if(result.length<4&&ids.length>12)await append(ids.slice(12))
  return result
}
