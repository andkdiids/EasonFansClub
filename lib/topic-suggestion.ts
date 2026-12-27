import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { currentUserBadgeWhere } from '@/lib/badge-validity'
import { grantBadgeWithTransaction } from '@/lib/badge-service'
import { processBadgeGrantEffects } from '@/lib/badge-phase3'
import { grantTopicActivityPointsInTransaction } from '@/lib/topic-activity-points'
import { USER_REWARD_MAX_AMOUNT } from '@/lib/user-reward-constants'

import { SUGGESTION_MAX_IMAGES } from '@/lib/topic-suggestion-view'
export { SUGGESTION_CONFIRMATION, SUGGESTION_MAX_IMAGES } from '@/lib/topic-suggestion-view'
export const suggestionIdPattern = /^[A-Za-z0-9_-]{1,191}$/
const requestKeyPattern = /^[A-Za-z0-9_-]{16,64}$/
export { topicSuggestionEnabled } from '@/lib/topic-suggestion-visibility'
import { topicSuggestionEnabled } from '@/lib/topic-suggestion-visibility'
export class TopicSuggestionError extends Error {
  constructor(readonly code:string, message:string, readonly status=409){super(message)}
}
function fail(code:string,message:string,status=409):never{throw new TopicSuggestionError(code,message,status)}
type Tx=Prisma.TransactionClient
function requireEnabled(){if(!topicSuggestionEnabled())fail('SUGGESTIONS_DISABLED','建议征集尚未开放',404)}
async function transaction<T>(db:PrismaClient,work:(tx:Tx)=>Promise<T>){
  for(let attempt=0;;attempt++){
    try{return await db.$transaction(work,{isolationLevel:'ReadCommitted',timeout:20000,maxWait:10000})}
    catch(error){
      const e=error as {code?:string;meta?:{code?:unknown}}
      if(attempt>=2||!(e.code==='P2034'||e.code==='P2002'||(e.code==='P2010'&&['1213','1205'].includes(String(e.meta?.code)))))throw error
      await new Promise(resolve=>setTimeout(resolve,20*(attempt+1)))
    }
  }
}
async function lockUser(tx:Tx,userId:string){
  await tx.$queryRaw`SELECT id FROM User WHERE id=${userId} FOR UPDATE`
  const user=await tx.user.findUnique({where:{id:userId},select:{role:true,status:true,isDeleted:true,Profile:{select:{id:true}}}})
  if(!user||user.status!=='ACTIVE'||user.isDeleted)fail('ACCOUNT_UNAVAILABLE','账号不可用',403)
  return user
}
async function assertManager(tx:Tx,actorId:string,rewards=true){
  const user=await lockUser(tx,actorId)
  if(user.role==='SUPER_ADMIN')return
  if(user.role!=='ADMIN')fail('FORBIDDEN','无权管理建议征集',403)
  const needed=rewards?['activity_manage','user_reward_manage']:['activity_manage']
  const count=await tx.adminPermission.count({where:{userId:actorId,permissionKey:{in:needed},enabled:true}})
  if(count!==needed.length)fail('FORBIDDEN','需要活动管理及用户奖励权限',403)
}
async function lockProgram(tx:Tx,activityId:string,requireOpen:boolean){
  await tx.$queryRaw`SELECT activityId FROM TopicSuggestionProgram WHERE activityId=${activityId} FOR UPDATE`
  const program=await tx.topicSuggestionProgram.findUnique({where:{activityId},include:{Activity:{select:{id:true,title:true,type:true,status:true,activityPostId:true}}}})
  if(!program||program.Activity.type!=='TOPIC_ACTIVITY'||program.Activity.activityPostId)fail('NOT_FOUND','建议征集不存在',404)
  if(requireOpen&&(!program.enabled||program.Activity.status!=='PUBLISHED'))fail('SUGGESTIONS_CLOSED','当前暂停投稿')
  return program
}
const clean=(value:unknown,max:number)=>typeof value==='string'?value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'').trim().slice(0,max):''
export async function createSuggestionProgram(actorId:string,input:{title:string;description:string},db:PrismaClient=prisma){
  requireEnabled()
  const title=clean(input.title,100),description=clean(input.description,8000)
  if(!title||!description)fail('INVALID_PROGRAM','请填写活动标题及说明',400)
  return transaction(db,async tx=>{
    await assertManager(tx,actorId)
    const activity=await tx.activity.create({data:{title,description,type:'TOPIC_ACTIVITY',status:'PUBLISHED',participationMode:'FORM',
      allowImageAttachments:false,pinToPlaza:false,publishedAt:new Date(),createdById:actorId,updatedById:actorId},select:{id:true,title:true}})
    await tx.topicSuggestionProgram.create({data:{activityId:activity.id}})
    return activity
  })
}
export async function setSuggestionProgramEnabled(actorId:string,activityId:string,enabled:boolean,db:PrismaClient=prisma){
  requireEnabled()
  return transaction(db,async tx=>{
    await assertManager(tx,actorId)
    await lockProgram(tx,activityId,false)
    return tx.topicSuggestionProgram.update({where:{activityId},data:{enabled},select:{activityId:true,enabled:true}})
  })
}
export type SuggestionSectionInput={sectionId?:string;version?:number;name:string;description:string;enabled:boolean;rewardPoints:number;badgeId:string|null;sortOrder:number}
export async function saveSuggestionSection(actorId:string,activityId:string,input:SuggestionSectionInput,db:PrismaClient=prisma){
  requireEnabled()
  const name=clean(input.name,100),description=clean(input.description,500)
  if(!name||!Number.isSafeInteger(input.rewardPoints)||input.rewardPoints<1||input.rewardPoints>USER_REWARD_MAX_AMOUNT||
    !Number.isSafeInteger(input.sortOrder)||input.sortOrder<0||input.sortOrder>100000||
    typeof input.enabled!=='boolean'||(input.badgeId!==null&&!suggestionIdPattern.test(input.badgeId)))fail('INVALID_SECTION','分区奖励或名称无效',400)
  return transaction(db,async tx=>{
    await assertManager(tx,actorId)
    await lockProgram(tx,activityId,false)
    if(input.badgeId&&!await tx.badge.findFirst({where:{id:input.badgeId,isActive:true,isEnabled:true},select:{id:true}}))fail('INVALID_BADGE','该勋章不可配置',400)
    const data={name,description,enabled:input.enabled,rewardPoints:input.rewardPoints,badgeId:input.badgeId,sortOrder:input.sortOrder}
    if(!input.sectionId)return tx.topicSuggestionSection.create({data:{activityId,...data}})
    const changed=await tx.topicSuggestionSection.updateMany({where:{id:input.sectionId,activityId,version:input.version??0},data:{...data,version:{increment:1}}})
    if(changed.count!==1)fail('SECTION_CHANGED','分区配置已更新，请刷新')
    return tx.topicSuggestionSection.findUniqueOrThrow({where:{id:input.sectionId}})
  })
}
const publicSection={id:true,name:true,description:true,enabled:true,rewardPoints:true,badgeId:true,version:true,sortOrder:true} as const
const submissionFields={id:true,sectionId:true,sectionName:true,ruleVersion:true,body:true,rewardPoints:true,badgeId:true,status:true,submittedAt:true,reviewedAt:true,rejectReason:true,rewardedAt:true,badgeRecordId:true,
  Images:{select:{id:true,mimeType:true,size:true}}} as const
type CountGroup={sectionId:string;status:string;_count:{_all:number}}
function countSuggestions(groups:CountGroup[]){
  let total=0,approved=0
  const sections:Record<string,{total:number;approved:number}>={}
  for(const group of groups){
    total+=group._count._all
    const entry=sections[group.sectionId]??={total:0,approved:0}
    entry.total+=group._count._all
    if(group.status==='APPROVED'){approved+=group._count._all;entry.approved+=group._count._all}
  }
  return {total,approved,sections}
}
async function readSuggestionBadges(db:Pick<PrismaClient,'badge'>,rows:{badgeId:string|null}[]){
  const ids=[...new Set(rows.flatMap(row=>row.badgeId?[row.badgeId]:[]))]
  return ids.length?db.badge.findMany({where:{id:{in:ids}},select:{id:true,name:true}}):[]
}
export async function readSuggestionProgram(activityId:string,userId:string,db:PrismaClient=prisma,page=1){
  requireEnabled()
  const program=await db.topicSuggestionProgram.findUnique({where:{activityId},select:{enabled:true,Activity:{select:{title:true,description:true,status:true,activityPostId:true}},
    Sections:{where:{enabled:true},orderBy:[{sortOrder:'asc'},{id:'asc'}],select:publicSection}}})
  if(!program||program.Activity.activityPostId||program.Activity.status!=='PUBLISHED')fail('NOT_FOUND','建议征集不存在',404)
  const p=Math.min(10000,Math.max(1,Number.isSafeInteger(page)?page:1)),size=30
  const where={activityId,userId}
  const [submissions,groups]=await Promise.all([db.topicSuggestionSubmission.findMany({where,orderBy:[{submittedAt:'desc'},{id:'desc'}],skip:(p-1)*size,take:size,select:submissionFields}),db.topicSuggestionSubmission.groupBy({by:['sectionId','status'],where,_count:{_all:true}})])
  const counts=countSuggestions(groups)
  const badges=await readSuggestionBadges(db,[...program.Sections,...submissions])
  return {enabled:program.enabled,title:program.Activity.title,description:program.Activity.description,sections:program.Sections,badges,counts,
    submissions:submissions.map(({badgeRecordId,...row})=>({...row,badgeRewardFulfilled:Boolean(badgeRecordId)})),pagination:{page:p,pageSize:size,total:counts.total,totalPages:Math.max(1,Math.ceil(counts.total/size))}}
}
export async function readSuggestionAdmin(activityId:string,actorId:string,db:PrismaClient=prisma,page=1){
  requireEnabled()
  return transaction(db,async tx=>{
    await assertManager(tx,actorId,false)
    const program=await lockProgram(tx,activityId,false)
    const p=Math.min(10000,Math.max(1,Number.isSafeInteger(page)?page:1)),size=30
    const [sections,submissions,total]=await Promise.all([
      tx.topicSuggestionSection.findMany({where:{activityId},orderBy:[{sortOrder:'asc'},{id:'asc'}],select:publicSection}),
      tx.topicSuggestionSubmission.findMany({where:{activityId},orderBy:[{status:'asc'},{submittedAt:'desc'},{id:'desc'}],skip:(p-1)*size,take:size,select:{...submissionFields,userId:true,reviewedById:true,User:{select:{uid:true,nickname:true}}}}),tx.topicSuggestionSubmission.count({where:{activityId}})])
    const owners=[...new Set(submissions.map(row=>row.userId))]
    const reviewers=[...new Set(submissions.flatMap(row=>row.reviewedById?[row.reviewedById]:[]))]
    const [groups,badges,reviewerRows]=await Promise.all([
      owners.length?tx.topicSuggestionSubmission.groupBy({by:['userId','sectionId','status'],where:{activityId,userId:{in:owners}},_count:{_all:true}}):[],
      readSuggestionBadges(tx,[...sections,...submissions]),reviewers.length?tx.user.findMany({where:{id:{in:reviewers}},select:{id:true,uid:true}}):[],
    ])
    const countsByUser=new Map(owners.map(id=>[id,countSuggestions(groups.filter(group=>group.userId===id))]))
    const reviewedByUid=new Map(reviewerRows.map(row=>[row.id,row.uid]))
    return {enabled:program.enabled,title:program.Activity.title,sections,badges,submissions:submissions.map(({badgeRecordId,userId,reviewedById,...row})=>({...row,badgeRewardFulfilled:Boolean(badgeRecordId),selfOwned:userId===actorId,userCounts:countsByUser.get(userId),reviewedByUid:reviewedById?reviewedByUid.get(reviewedById)??null:null})),pagination:{page:p,pageSize:size,total,totalPages:Math.max(1,Math.ceil(total/size))}}
  })
}
export type SuggestionSubmit={activityId:string;userId:string;sectionId:string;version:number;requestKey:string;body:string;assetIds:string[];confirmed:boolean}
export async function submitSuggestion(input:SuggestionSubmit,db:PrismaClient=prisma){
  requireEnabled()
  const body=clean(input.body,20000)
  if(!body||input.body.length>20000||!input.confirmed||!requestKeyPattern.test(input.requestKey)||!suggestionIdPattern.test(input.sectionId)||
    !Number.isSafeInteger(input.version)||input.version<1||input.assetIds.length>SUGGESTION_MAX_IMAGES||new Set(input.assetIds).size!==input.assetIds.length||input.assetIds.some(id=>!suggestionIdPattern.test(id)))
    fail('INVALID_SUBMISSION','请填写正文并确认投稿',400)
  const payloadHash=createHash('sha256').update(JSON.stringify([input.sectionId,input.version,body,input.assetIds])).digest('hex')
  return transaction(db,async tx=>{
    const user=await lockUser(tx,input.userId)
    if(!user.Profile)fail('ACCOUNT_UNAVAILABLE','账号不可参与活动',403)
    // Replay before checking active/program/version: a lost response is always recoverable without a new award.
    const prior=await tx.topicSuggestionSubmission.findUnique({where:{userId_activityId_requestKey:{userId:input.userId,activityId:input.activityId,requestKey:input.requestKey}}})
    if(prior){
      if(prior.payloadHash!==payloadHash)fail('RETRY_CONFLICT','该投稿请求已使用，请重新创建投稿')
      return {id:prior.id,status:prior.status,duplicate:true}
    }
    await lockProgram(tx,input.activityId,true)
    const section=await tx.topicSuggestionSection.findFirst({where:{id:input.sectionId,activityId:input.activityId,enabled:true}})
    if(!section||section.version!==input.version)fail('SECTION_CHANGED','分区配置已更新，请刷新后确认')
    const assets=input.assetIds.length?await tx.topicSuggestionImage.findMany({where:{id:{in:input.assetIds},activityId:input.activityId,uploadedByUserId:input.userId,submissionId:null},select:{id:true}}):[]
    if(assets.length!==input.assetIds.length)fail('INVALID_ASSET','图片不存在或不能使用',400)
    const row=await tx.topicSuggestionSubmission.create({data:{activityId:input.activityId,sectionId:section.id,userId:input.userId,requestKey:input.requestKey,payloadHash,body,
      sectionName:section.name,ruleVersion:section.version,rewardPoints:section.rewardPoints,badgeId:section.badgeId},select:{id:true,status:true}})
    if(assets.length!==0){
      const attached=await tx.topicSuggestionImage.updateMany({where:{id:{in:input.assetIds},activityId:input.activityId,uploadedByUserId:input.userId,submissionId:null},data:{submissionId:row.id}})
      if(attached.count!==assets.length)fail('INVALID_ASSET','图片已使用',409)
    }
    return {...row,duplicate:false}
  })
}
export async function reviewSuggestion(actorId:string,activityId:string,submissionId:string,decision:'APPROVE'|'REJECT',reason:string,db:PrismaClient=prisma){
  requireEnabled()
  if(decision!=='APPROVE'&&decision!=='REJECT')fail('INVALID_DECISION','审核决定无效',400)
  const rejection=clean(reason,500)
  if(decision==='REJECT'&&!rejection)fail('REASON_REQUIRED','请输入拒绝原因',400)
  const result=await transaction(db,async tx=>{
    await assertManager(tx,actorId)
    await lockProgram(tx,activityId,false)
    await tx.$queryRaw`SELECT id FROM TopicSuggestionSubmission WHERE id=${submissionId} AND activityId=${activityId} FOR UPDATE`
    const row=await tx.topicSuggestionSubmission.findFirst({where:{id:submissionId,activityId}})
    if(!row)fail('NOT_FOUND','投稿不存在',404)
    const status=decision==='APPROVE'?'APPROVED':'REJECTED'
    if(row.userId===actorId)fail('SELF_REVIEW_FORBIDDEN','不能审核自己的投稿',403)
    if(row.status===status)return {id:row.id,status:row.status,duplicate:true,userId:row.userId,effects:[] as Array<{badgeId:string;recordId:string}>}
    if(row.status!=='PENDING')fail('ALREADY_REVIEWED','此稿已审核')
    const now=new Date(),effects:Array<{badgeId:string;recordId:string}>=[]
    let badgeRecordId:string|null=null
    if(decision==='APPROVE'){
      await lockUser(tx,row.userId)
      if(!Number.isSafeInteger(row.rewardPoints)||row.rewardPoints<1||row.rewardPoints>USER_REWARD_MAX_AMOUNT)fail('INVALID_SNAPSHOT','奖励快照异常')
      if(row.badgeId){
        const owned=await tx.userBadge.findFirst({where:{userId:row.userId,badgeId:row.badgeId,...currentUserBadgeWhere(now)},select:{id:true}})
        if(owned)badgeRecordId=owned.id
        else {
          const badge=await grantBadgeWithTransaction(tx,{userId:row.userId,badgeId:row.badgeId,sourceType:'TOPIC_ACTIVITY_REWARD',sourceId:row.id,
            grantKey:'suggestion:'+row.id+':badge',obtainedAt:now,availabilityMode:'CURRENT',grantReason:'建议征集奖励',deferPhase3Effects:true})
          if(badge.skipped||!badge.recordId)fail('BADGE_UNAVAILABLE','勋章不可发放，未发放任何奖励')
          badgeRecordId=badge.recordId
          effects.push(...(badge.created?[{badgeId:badge.badgeId,recordId:badge.recordId}]:[]),...(badge.derivedGrants||[]))
        }
      }
      const granted=await grantTopicActivityPointsInTransaction(tx,{userId:row.userId,activityId,points:row.rewardPoints,businessKey:'suggestion:'+row.id+':points',reason:'建议征集 · '+row.sectionName,sourceEventId:row.id,now})
      if(!granted.granted)fail('LEDGER_CONFLICT','奖励流水异常，未提交审核',503)
    }
    await tx.topicSuggestionSubmission.update({where:{id:row.id},data:{status,reviewedAt:now,reviewedById:actorId,
      rejectReason:decision==='REJECT'?rejection:null,rewardedAt:decision==='APPROVE'?now:null,badgeRecordId}})
    return {id:row.id,status,duplicate:false,userId:row.userId,effects}
  })
  if(result.effects.length)try{await processBadgeGrantEffects({userId:result.userId,grants:result.effects})}catch{console.error('[topic-suggestion.badge-effects.failed]')}
  return {id:result.id,status:result.status,duplicate:result.duplicate}
}
export async function registerSuggestionImage(input:{activityId:string;userId:string;storageKey:string;mimeType:string;size:number},db:PrismaClient=prisma){
  requireEnabled()
  if(!/^topic-suggestions\/[a-zA-Z0-9_-]+\/[a-f0-9-]{36}\.(?:jpeg|png|webp|gif|heic|heif)$/.test(input.storageKey)||!input.storageKey.startsWith('topic-suggestions/'+input.activityId+'/')||!['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif'].includes(input.mimeType)||!Number.isSafeInteger(input.size)||input.size<1||input.size>10*1024*1024)fail('INVALID_ASSET','图片无效',400)
  return transaction(db,async tx=>{
    await lockUser(tx,input.userId);await lockProgram(tx,input.activityId,true)
    return tx.topicSuggestionImage.create({data:{activityId:input.activityId,uploadedByUserId:input.userId,storageKey:input.storageKey,mimeType:input.mimeType,size:input.size},select:{id:true,size:true,mimeType:true}})
  })
}
export async function readSuggestionImage(activityId:string,assetId:string,userId:string,admin:boolean,db:PrismaClient=prisma){
  requireEnabled()
  return transaction(db,async tx=>{
    await lockUser(tx,userId)
    if(admin)await assertManager(tx,userId,false)
    const asset=await tx.topicSuggestionImage.findFirst({where:{id:assetId,activityId,...(admin?{submissionId:{not:null}}:{uploadedByUserId:userId})},select:{storageKey:true,mimeType:true,size:true}})
    if(!asset||!asset.storageKey.startsWith('topic-suggestions/'+activityId+'/'))fail('NOT_FOUND','图片不存在',404)
    return asset
  })
}
