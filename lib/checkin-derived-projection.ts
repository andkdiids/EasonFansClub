import {createHash} from 'node:crypto'
import {Prisma,type PrismaClient} from '@prisma/client'
import {prisma} from '@/lib/prisma'
import {syncUserAchievements} from '@/lib/achievements'
import {parseBeijingDate} from '@/lib/checkin'

type Source={sourceId:string;userId:string;dateKey:string}

/** Re-read live content under locks before creating a delayed friend projection.
 * Existing message edit/delete locks message -> check-in. If there was no
 * message, lock the check-in (supplement's first write) and retry if a message
 * appeared during acquisition. READ COMMITTED avoids a gap-lock on no row.
 */
export async function syncCheckInFriendProjection(input:Source,db:PrismaClient=prisma){
  return db.$transaction(async tx=>{
    const lockedMessages=await tx.$queryRaw<Array<{id:string}>>`
      SELECT id FROM DailyMessage WHERE checkInId=${input.sourceId} FOR UPDATE
    `
    const lockedSource=await tx.$queryRaw<Array<{id:string}>>`
      SELECT id FROM CheckIn WHERE id=${input.sourceId} AND userId=${input.userId} FOR UPDATE
    `
    if(!lockedSource.length)return false
    const source=await tx.checkIn.findFirst({where:{
      id:input.sourceId,userId:input.userId,checkinDateKey:input.dateKey,type:'NORMAL',isMakeUp:false,
    },select:{id:true,mood:true,moodType:true,moodEmoji:true,moodText:true,createdAt:true,DailyMessage:{
      select:{id:true,userId:true,content:true,isDeleted:true,moderationStatus:true,moderationReason:true,matchedBannedWords:true},
    }}})
    if(!source)return false
    const message=source.DailyMessage
    if(message&&message.id!==lockedMessages[0]?.id)throw Error('CHECKIN_PROJECTION_SOURCE_CHANGED')
    if(message&&message.userId!==input.userId)return false
    const existing=await tx.friendActivity.findFirst({where:{checkInId:source.id,actorId:input.userId,type:'CHECKIN'},select:{id:true}})
    // Never overwrite content already updated by edit/delete/moderation.
    if(existing)return true
    const visible=Boolean(message&&!message.isDeleted&&(message.moderationStatus==='APPROVED'||message.moderationStatus==='VIOLATION'))
    const flagged=visible&&message?.moderationStatus==='VIOLATION'
    const id=createHash('sha256').update('daily-checkin-friend:'+source.id).digest('hex')
    await tx.friendActivity.create({data:{
      id,actorId:input.userId,type:'CHECKIN',checkInId:source.id,dailyMessageId:message?.id??null,
      mood:source.mood,moodType:source.moodType,moodEmoji:source.moodEmoji,moodText:source.moodText,
      content:visible&&message?message.content:null,
      moderationStatus:flagged?'VIOLATION':'NORMAL',
      moderationReason:flagged?(message?.moderationReason??null):null,
      matchedBannedWords:flagged?(message?.matchedBannedWords??null):null,
      targetUrl:'/checkin?date='+input.dateKey+(message?'&message='+message.id:''),
      createdAt:source.createdAt,
    }})
    return true
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted})
}

export async function syncCheckInDerivedProjection(input:Source,db:PrismaClient=prisma,sync=syncUserAchievements){
  if(!await syncCheckInFriendProjection(input,db))return false
  // Both the achievement unlock and its existing one-time reward use the
  // original idempotency key. Retrying the event never credits it twice.
  await sync(input.userId,['CHECKIN_STREAK','CHECKIN_TOTAL'])
  const date=parseBeijingDate(input.dateKey)
  if(!date)throw Error('CHECKIN_PROJECTION_INVALID_DATE')
  const task=await db.dailyTaskTemplate.findUnique({where:{key:'daily-checkin'},select:{id:true}})
  if(task){
    const key={userId:input.userId,templateId:task.id,taskDate:date}
    const source=await db.checkIn.findUniqueOrThrow({where:{id:input.sourceId},select:{createdAt:true}})
    await db.dailyTaskProgress.updateMany({where:{...key,OR:[{isCompleted:false},{completedAt:null}]},data:{
      progress:1,isCompleted:true,completedAt:source.createdAt,
    }})
    await db.dailyTaskProgress.upsert({where:{userId_templateId_taskDate:key},update:{},create:{
      ...key,progress:1,isCompleted:true,completedAt:source.createdAt,
    }})
  }
  return true
}
