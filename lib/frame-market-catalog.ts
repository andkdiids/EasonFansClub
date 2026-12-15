import { normalizeAvatarFrameEffects } from '@/lib/avatar-frame-effects'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getStorePacks } from '@/lib/sticker-center'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { resolveUserAvatarFrameStatus } from '@/lib/avatar-frame'
import { publicImageUrl } from '@/lib/images'

const publicFrameSelect={
 id:true,projectId:true,listed:true,violationDisabled:true,saleCount:true,renewalCount:true,listedAt:true,avatarFrameId:true,
 AvatarFrame:{select:{id:true,name:true,description:true,imageUrl:true,status:true,avatarScale:true,avatarOffsetX:true,avatarOffsetY:true,frameScale:true,effects:true}},
 Creator:{select:{uid:true,nickname:true,username:true,status:true,isDeleted:true,usernameModerationStatus:true,nicknameModerationStatus:true,nicknameViolationDisplay:true,Profile:{select:{displayName:true,displayNameModerationStatus:true}}}},
 ActiveSubmission:{select:{status:true}},
} satisfies Prisma.FrameMarketProductSelect

export async function getPublicFrameProducts(ids:string[],viewerId:string,now=new Date()){
 if(!ids.length)return []
 const [products,owned,user,rule]=await Promise.all([
  prisma.frameMarketProduct.findMany({where:{id:{in:ids},ActiveSubmission:{status:'APPROVED'}},select:publicFrameSelect}),
  prisma.userAvatarFrame.findMany({where:{userId:viewerId,AvatarFrame:{MarketProduct:{id:{in:ids}}}},orderBy:{grantedAt:'desc'}}),
  prisma.user.findUnique({where:{id:viewerId},select:{equippedAvatarFrameId:true}}),
  prisma.frameMarketRule.findFirst({where:{effectiveAt:{lte:now}},orderBy:[{effectiveAt:'desc'},{version:'desc'}],select:{enabled:true,price30:true,price60:true,renewalHours:true,version:true}}),
 ])
 return products.map(p=>{
  const rows=owned.filter(r=>r.avatarFrameId===p.avatarFrameId)
  const active=rows.filter(r=>resolveUserAvatarFrameStatus(r,now)==='ACTIVE').sort((a,b)=>(b.expiresAt?.getTime()??Infinity)-(a.expiresAt?.getTime()??Infinity))
  const primary=active[0]||rows[0],permanent=Boolean(active.length&&active[0].expiresAt===null)
  const marketRevoked=rows.some(r=>r.sourceType==='MARKET'&&r.status==='REVOKED')
  const expiry=primary?.expiresAt?.getTime()??0,expiring=!permanent&&active.length>0&&expiry-now.getTime()<=(rule?.renewalHours??72)*3600000
  const available=Boolean(p.listed&&!p.violationDisabled&&p.AvatarFrame.status==='ACTIVE'&&rule?.enabled&&p.Creator.status==='ACTIVE'&&!p.Creator.isDeleted)
  const state=permanent?'PERMANENT':active.length?(expiring?'EXPIRING':'OWNED'):rows.length?'EXPIRED':'UNOWNED'
  return {kind:'AVATAR_FRAME' as const,id:p.id,name:p.AvatarFrame.name,description:p.AvatarFrame.description,frame:p.violationDisabled||p.AvatarFrame.status!=='ACTIVE'?null:{frameId:p.avatarFrameId,name:p.AvatarFrame.name,imageUrl:publicImageUrl(p.AvatarFrame.imageUrl)||p.AvatarFrame.imageUrl,avatarScale:p.AvatarFrame.avatarScale,avatarOffsetX:p.AvatarFrame.avatarOffsetX,avatarOffsetY:p.AvatarFrame.avatarOffsetY,frameScale:p.AvatarFrame.frameScale,effects:normalizeAvatarFrameEffects(p.AvatarFrame.effects)},creator:{uid:p.Creator.uid,nickname:getPublicUserDisplayName(p.Creator)},saleCount:p.saleCount,renewalCount:p.renewalCount,listedAt:p.listedAt.toISOString(),listed:p.listed,available,ruleVersion:rule?.version??0,prices:{30:rule?.price30??74,60:rule?.price60??127},ownership:{state,equipped:active.some(r=>r.id===user?.equippedAvatarFrameId),equippedRecordId:active.find(r=>r.id===user?.equippedAvatarFrameId)?.id??null,recordId:primary?.id??null,expiresAt:primary?.expiresAt?.toISOString()??null,canPurchase:available&&!permanent&&!marketRevoked&&(!active.length||expiring),renewal:active.length>0&&!permanent}}
 })
}
export type PublicFrameProduct=Awaited<ReturnType<typeof getPublicFrameProducts>>[number]

/** One indexed union determines global order before paging; details are fetched in batches. */
export async function getMarketCatalog(input:{userId:string;type?:string;search?:string;sort?:string;page?:number}){
 const type=['stickers','avatar-frames'].includes(input.type||'')?input.type:'all',page=Number.isFinite(input.page)?Math.min(100000,Math.max(1,Math.floor(input.page||1))):1,size=24
 const q=(input.search||'').trim().slice(0,100),like=`%${q}%`
 const frames=Prisma.sql`SELECT 'AVATAR_FRAME' kind,p.id,p.saleCount metric,p.listedAt publishedAt FROM FrameMarketProduct p JOIN AvatarFrame f ON f.id=p.avatarFrameId JOIN FrameSubmission s ON s.id=p.activeSubmissionId WHERE p.listed=1 AND p.violationDisabled=0 AND f.status='ACTIVE' AND s.status='APPROVED' AND (${q}='' OR f.name LIKE ${like} OR f.description LIKE ${like})`
 const stickers=Prisma.sql`SELECT 'STICKER' kind,p.id,(SELECT COUNT(*) FROM UserStickerPack u WHERE u.packId=p.id) metric,p.createdAt publishedAt FROM StickerPack p WHERE p.status='APPROVED' AND p.moderationStatus='NORMAL' AND p.lifecycle='LISTED' AND p.assetsDisabled=0 AND (${q}='' OR p.name LIKE ${like} OR p.description LIKE ${like})`
 const combined=type==='stickers'?stickers:type==='avatar-frames'?frames:Prisma.sql`${frames} UNION ALL ${stickers}`
 const order=input.sort==='hot'?Prisma.sql`metric DESC,publishedAt DESC,kind,id`:Prisma.sql`publishedAt DESC,kind,id`
 const [rows,total]=await Promise.all([
  prisma.$queryRaw<Array<{kind:'STICKER'|'AVATAR_FRAME';id:string}>>(Prisma.sql`SELECT kind,id FROM (${combined}) market ORDER BY ${order} LIMIT ${size} OFFSET ${(page-1)*size}`),
  prisma.$queryRaw<Array<{total:bigint}>>(Prisma.sql`SELECT COUNT(*) total FROM (${combined}) market`),
 ])
 const frameIds=rows.filter(r=>r.kind==='AVATAR_FRAME').map(r=>r.id),packIds=rows.filter(r=>r.kind==='STICKER').map(r=>r.id)
 const [frameRows,packRows]=await Promise.all([getPublicFrameProducts(frameIds,input.userId),packIds.length?getStorePacks({userId:input.userId,ids:packIds,pageSize:24,page:1,sort:'new'}):Promise.resolve({packs:[]})])
 const items=rows.map(r=>{if(r.kind==='AVATAR_FRAME')return frameRows.find(p=>p.id===r.id);const p=packRows.packs.find(p=>p.id===r.id);return p?{kind:'STICKER' as const,...p}:undefined}).filter((item):item is NonNullable<typeof item>=>item!==undefined)
 return {items,total:Number(total[0]?.total??0),page,pageSize:size,search:q,sort:input.sort==='hot'?'hot':'new',type}
}
