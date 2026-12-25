import type { Prisma, PrismaClient } from '@prisma/client'
import { REJECTED_POST_MAX_EDIT_PROTECTION_MS } from '@/lib/rejected-post-retention'
import { rejectedRecoverySourceToken, validateRejectedRecoverySnapshot, type RejectedRecoverySource, type RejectedRecoveryMedia, type RejectedRecoverySnapshot } from '@/lib/rejected-post-recovery-snapshot'

type RecoveryDb = Pick<PrismaClient, '$transaction'>
type Reader = Pick<Prisma.TransactionClient, '$queryRaw'>
type RecoveryScope = {
  postId: string
  /** Must come from the authenticated owner, never the request body. */
  authorId: string
  expectedPostUpdatedAt: Date
  expectedRejectedAt: Date
  expectedNoticeCommittedAt: Date
}
type RecoveryEdit = RecoveryScope & { expectedVersion: number | null; snapshot: unknown }
type RecoveryDraft = {
  rejectedAt: Date
  noticeCommittedAt: Date
  postUpdatedAt: Date
  snapshot: RejectedRecoverySnapshot
  version: number
  savedAt: Date
}
type DraftRow = Omit<RecoveryDraft,'snapshot'> & { snapshot: unknown }
type SourceRow = Omit<RejectedRecoverySource,'media'|'topicNames'|'updatedAt'|'immutable'> & {
  updatedAt:Date
  reviewedAt:Date|null
  moderationStatus:string
  publicationStatus:string
  scheduledPublishAt:Date|null
  expiryType:string|null
  expiresAt:Date|null
  stickerId:string|null
  concertShowId:string|null
  contentType:string
  isDeleted:boolean|number|bigint
}
type Retention = {
  rejectedAt: Date
  recoverableUntil: Date
  nextEligibleAt: Date | null
  editLeaseUntil: Date | null
  noticeCommittedAt: Date | null
}
type RecoveryResult =
  | { status: 'saved'; draft: RecoveryDraft }
  | { status: 'disabled' | 'unavailable' | 'expired' | 'unchanged' | 'invalid' | 'conflict'; reason?: string }

const enabled=()=>process.env.POST_REJECTION_RETENTION_ENABLED==='true'
const sameDate=(a:Date|null|undefined,b:Date)=>a?.getTime()===b.getTime()
const validScope=(scope:RecoveryScope)=>Boolean(scope.postId&&scope.authorId)&&
  [scope.expectedPostUpdatedAt,scope.expectedRejectedAt,scope.expectedNoticeCommittedAt].every(value=>value instanceof Date&&Number.isFinite(value.getTime()))

async function readMediaAndSettings(db:Reader,post:SourceRow,locking:boolean):Promise<RejectedRecoverySource>{
  const media=locking ? await db.$queryRaw<RejectedRecoveryMedia[]>`
    SELECT id, type, url, livePhotoId FROM PostMedia WHERE postId=${post.postId} ORDER BY sortOrder,id FOR UPDATE
  ` : await db.$queryRaw<RejectedRecoveryMedia[]>`
    SELECT id, type, url, livePhotoId FROM PostMedia WHERE postId=${post.postId} ORDER BY sortOrder,id
  `
  const topics=await db.$queryRaw<Array<{name:string}>>`
    SELECT t.name FROM PostTopic pt JOIN Topic t ON t.id=pt.topicId WHERE pt.postId=${post.postId} ORDER BY pt.topicId
  `
  const [poll]=await db.$queryRaw<Array<{id:string}>>`SELECT id FROM Poll WHERE postId=${post.postId}`
  return {postId:post.postId,authorId:post.authorId,title:post.title,content:post.content,richContent:post.richContent,
    updatedAt:post.updatedAt.toISOString(),boardId:post.boardId,visibility:post.visibility,media,topicNames:topics.map(t=>t.name),
    immutable:{publicationStatus:post.publicationStatus,scheduledPublishAt:post.scheduledPublishAt?.toISOString()??null,
      expiryType:post.expiryType,expiresAt:post.expiresAt?.toISOString()??null,stickerId:post.stickerId,
      pollId:poll?.id??null,concertShowId:post.concertShowId,contentType:post.contentType}}
}

const activeRejection=(post:SourceRow|undefined,scope:RecoveryScope):post is SourceRow=>Boolean(post&&!post.isDeleted&&post.moderationStatus==='REJECTED'&&
  post.publicationStatus!=='CANCELLED'&&sameDate(post.reviewedAt,scope.expectedRejectedAt))
const exactNotice=(retention:Retention|undefined,scope:RecoveryScope):retention is Retention=>Boolean(retention&&sameDate(retention.rejectedAt,scope.expectedRejectedAt)&&
  sameDate(retention.noticeCommittedAt,scope.expectedNoticeCommittedAt))
const draftInput=(snapshot:RejectedRecoverySnapshot)=>({
  sourceToken:snapshot.sourceToken,title:snapshot.title,content:snapshot.content,richContent:snapshot.richContent,boardId:snapshot.boardId,
  visibility:snapshot.visibility,attachmentIds:snapshot.attachmentIds,removedAttachmentIds:snapshot.removedAttachmentIds,topicNames:snapshot.topicNames,
})
function sameJson(a:unknown,b:unknown):boolean {
  if(a===b)return true
  if(Array.isArray(a))return Array.isArray(b)&&a.length===b.length&&a.every((value,index)=>sameJson(value,b[index]))
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(b))return false
  const left=a as Record<string,unknown>,right=b as Record<string,unknown>
  return Object.keys(left).length===Object.keys(right).length&&Object.keys(left).every(key=>Object.hasOwn(right,key)&&sameJson(left[key],right[key]))
}
function decodeDraft(row:DraftRow|undefined,source:RejectedRecoverySource):RecoveryDraft|null{
  if(!row?.snapshot||typeof row.snapshot!=='object'||Array.isArray(row.snapshot))return null
  const saved=row.snapshot as RejectedRecoverySnapshot
  if(saved.schema!==1||!sameJson(source.immutable,saved.immutable))return null
  // The board was authorized when saving. A later deactivation shouldn't erase
  // a private draft; the ordinary publish/review path must validate again.
  const validated=validateRejectedRecoverySnapshot(draftInput(saved),source,new Set([saved.boardId]))
  // Version 1 must contain a real change; an explicit later revision may
  // intentionally restore the original content without losing draft protection.
  if(validated.status!=='valid'||(!validated.changed&&row.version<2))return null
  return {...row,snapshot:validated.snapshot}
}

/** Internal cold-open view. Keep the raw source on server; the editor adapter
 * must use the existing private media mappers rather than return this object. */
export async function loadRejectedPostRecovery(db:RecoveryDb,scope:RecoveryScope){
  if(!enabled()||!validScope(scope))return null
  return db.$transaction(async tx=>{
    const [post]=await tx.$queryRaw<SourceRow[]>`
      SELECT id AS postId, authorId, title, content, richContent, updatedAt, reviewedAt, moderationStatus, isDeleted, boardId, visibility,
        publicationStatus, scheduledPublishAt, expiryType, expiresAt, stickerId, concertShowId, contentType
      FROM \`Post\` WHERE id=${scope.postId} AND authorId=${scope.authorId}
    `
    if(!activeRejection(post,scope)||!sameDate(post.updatedAt,scope.expectedPostUpdatedAt))return null
    const [retention]=await tx.$queryRaw<Retention[]>`
      SELECT rejectedAt,recoverableUntil,nextEligibleAt,editLeaseUntil,noticeCommittedAt FROM PostRejectionRetention WHERE postId=${scope.postId}
    `
    if(!exactNotice(retention,scope))return null
    const source=await readMediaAndSettings(tx,post,false)
    const [stored]=await tx.$queryRaw<DraftRow[]>`
      SELECT rejectedAt,noticeCommittedAt,postUpdatedAt,snapshot,version,savedAt FROM PostRejectedRecoveryDraft
      WHERE postId=${scope.postId} AND rejectedAt=${scope.expectedRejectedAt} AND noticeCommittedAt=${scope.expectedNoticeCommittedAt}
        AND postUpdatedAt=${scope.expectedPostUpdatedAt}
    `
    const draft=retention.nextEligibleAt===null ? decodeDraft(stored,source) : null
    if(retention.nextEligibleAt===null&&!draft)return null
    return {source,sourceToken:rejectedRecoverySourceToken(source),draft}
  },{isolationLevel:'RepeatableRead'})
}
export async function getRejectedPostRecoveryDraft(db:RecoveryDb,scope:RecoveryScope):Promise<RecoveryDraft|null>{
  return (await loadRejectedPostRecovery(db,scope))?.draft??null
}

/** Full snapshot only. Never writes the original post, its media, review
 * status, normal composer draft, notification, or published counters. */
export async function saveRejectedPostRecoveryDraft(db:RecoveryDb,edit:RecoveryEdit):Promise<RecoveryResult>{
  if(!enabled())return {status:'disabled'}
  if(!validScope(edit)||edit.snapshot===null||typeof edit.snapshot!=='object'||
    (edit.expectedVersion!==null&&(!Number.isSafeInteger(edit.expectedVersion)||edit.expectedVersion<1)))return {status:'invalid'}
  return db.$transaction(async tx=>{
    const [post]=await tx.$queryRaw<SourceRow[]>`
      SELECT id AS postId, authorId, title, content, richContent, updatedAt, reviewedAt, moderationStatus, isDeleted, boardId, visibility,
        publicationStatus, scheduledPublishAt, expiryType, expiresAt, stickerId, concertShowId, contentType
      FROM \`Post\` WHERE id=${edit.postId} AND authorId=${edit.authorId} FOR UPDATE
    `
    if(!activeRejection(post,edit))return {status:'unavailable'}
    if(!sameDate(post.updatedAt,edit.expectedPostUpdatedAt))return {status:'conflict'}
    const [retention]=await tx.$queryRaw<Retention[]>`
      SELECT rejectedAt,recoverableUntil,nextEligibleAt,editLeaseUntil,noticeCommittedAt FROM PostRejectionRetention WHERE postId=${edit.postId} FOR UPDATE
    `
    if(!exactNotice(retention,edit))return {status:'unavailable'}
    const [stored]=await tx.$queryRaw<DraftRow[]>`
      SELECT rejectedAt,noticeCommittedAt,postUpdatedAt,snapshot,version,savedAt FROM PostRejectedRecoveryDraft
      WHERE postId=${edit.postId} FOR UPDATE
    `
    const sameCycle=stored&&sameDate(stored.rejectedAt,edit.expectedRejectedAt)&&sameDate(stored.noticeCommittedAt,edit.expectedNoticeCommittedAt)
    if(sameCycle&&!sameDate(stored.postUpdatedAt,post.updatedAt))return {status:'conflict'}
    if((retention.nextEligibleAt===null)!==Boolean(sameCycle))return {status:'unavailable'}

    const now=new Date()
    const deadline=retention.recoverableUntil.getTime(),noticed=edit.expectedNoticeCommittedAt.getTime(),lease=retention.editLeaseUntil?.getTime()
    if(noticed<retention.rejectedAt.getTime()||noticed>=deadline||now.getTime()<noticed)return {status:'unavailable'}
    const validLease=lease!==undefined&&lease>deadline&&lease<=deadline+REJECTED_POST_MAX_EDIT_PROTECTION_MS
    if(!sameCycle&&now.getTime()>=(validLease?lease:deadline))return {status:'expired'}
    const source=await readMediaAndSettings(tx,post,true)
    const current=sameCycle?decodeDraft(stored,source):null
    if(sameCycle&&!current)return {status:'conflict',reason:'STALE_OR_INCOMPLETE_SAVED_SNAPSHOT'}
    const candidate=(edit.snapshot as {boardId?:unknown}).boardId
    const allowed=new Set<string>()
    if(typeof candidate==='string'&&candidate!==post.boardId&&/^[A-Za-z0-9_-]{1,191}$/.test(candidate)){
      const [board]=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM Board WHERE id=${candidate} AND isActive=1 AND slug <> 'announcements'`
      if(board)allowed.add(board.id)
    }
    const result=validateRejectedRecoverySnapshot(edit.snapshot,source,allowed)
    if(result.status!=='valid')return result
    if(!result.changed&&!current)return edit.expectedVersion===null?{status:'unchanged'}:{status:'conflict'}
    if(current&&sameJson(current.snapshot,result.snapshot))return {status:'saved',draft:current}
    if(edit.expectedVersion!==(current?.version??null))return {status:'conflict'}
    const draft:RecoveryDraft={rejectedAt:retention.rejectedAt,noticeCommittedAt:edit.expectedNoticeCommittedAt,
      postUpdatedAt:post.updatedAt,snapshot:result.snapshot,version:(current?.version??0)+1,savedAt:now}
    const json=JSON.stringify(draft.snapshot)
    if(stored){
      await tx.$executeRaw`
        UPDATE PostRejectedRecoveryDraft SET rejectedAt=${draft.rejectedAt}, noticeCommittedAt=${draft.noticeCommittedAt}, postUpdatedAt=${draft.postUpdatedAt},
          titleOverride=NULL,contentOverride=NULL,snapshot=${json},version=${draft.version},savedAt=${now} WHERE postId=${edit.postId}
      `
    }else{
      await tx.$executeRaw`
        INSERT INTO PostRejectedRecoveryDraft (postId,rejectedAt,noticeCommittedAt,postUpdatedAt,snapshot,version,savedAt)
        VALUES (${edit.postId},${draft.rejectedAt},${draft.noticeCommittedAt},${draft.postUpdatedAt},${json},${draft.version},${now})
      `
    }
    if(!current){
      const cancelled=await tx.$executeRaw`
        UPDATE PostRejectionRetention SET nextEligibleAt=NULL WHERE postId=${edit.postId}
          AND rejectedAt=${draft.rejectedAt} AND noticeCommittedAt=${draft.noticeCommittedAt} AND nextEligibleAt IS NOT NULL
      `
      if(cancelled!==1)throw new Error('POST_REJECTION_RECOVERY_CANCEL_FAILED')
    }
    return {status:'saved',draft}
  })
}
