import { validateScopedDynamicReferences } from '@/lib/scoped-dynamic-content'
import { livePhotoIdFromMarker, toLivePhotoMarker } from '@/lib/live-photo-markers'
import { DRAFT_BATCH_MAX, DraftLifecycleConflict, draftLifecycleEnabled, draftLifecycleOwnerEnrolled, draftLifecycleId, type DraftIdentity } from '@/lib/post-draft-lifecycle-v2'
import { parseComposerMediaOrder } from '@/lib/composer-media-order'
import { composerDraftIdForPost, isComposerSubmissionRecorded, lockComposerOwner } from '@/lib/post-composer-lifecycle'
import { postIdForCreateRequest } from '@/lib/post-create-request'
import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { parseRequestedWebPostVideoIds } from '@/lib/web-post-video-references'
import { DraftVideoUnavailable, retainAddedDraftVideos } from '@/lib/web-post-video-draft'
import { getConfiguredForumBoardBySelectionId } from '@/lib/boards'
import type { SessionUser } from '@/lib/auth'
import { hasTooManyContentImages, MAX_CONTENT_IMAGES, parseContentImageUrls } from '@/lib/content-images'
import {
  normalizeServerPostDraft,
  postDraftPayloadKey,
  parsePostDraftPayload,
  parseDraftPublishSettings,
  type PostDraftPayload,
  type ServerPostDraft,
} from '@/lib/post-draft'
import { prisma } from '@/lib/prisma'
import { MAX_POST_PLAIN_TEXT_LENGTH, validateRichPostContent } from '@/lib/rich-text'
import { enforceApiRateLimit, requireRequestUser, sanitizeText } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'

export const dynamic = 'force-dynamic'

const MAX_DRAFT_REQUEST_BYTES = 512 * 1024
const noStoreHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Cookie, Authorization',
}

type DraftRow = {
  id: string
  userId: string
  boardId: string | null
  title: string
  content: string
  richContent: unknown
  imageUrls: unknown
  videoAssetIds: unknown
  mediaOrder: unknown
  pendingSticker: unknown
  topicNames: unknown
  expiryType: import('@prisma/client').PostExpiryType | null
  publishSettings: unknown
  version: number
  createdAt: Date
  updatedAt: Date
}

type DraftInputResult =
  | { ok: true; value: PostDraftPayload }
  | { ok: false; errors: Record<string, string>; message: string }

function json(data: Record<string, unknown>, status = 200) {
  return NextResponse.json(data, { status, headers: noStoreHeaders })
}

function serializeDraft(row: DraftRow): ServerPostDraft {
  const draft = normalizeServerPostDraft({
    id: row.id,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    boardId: row.boardId,
    title: row.title,
    content: row.content,
    richContent: row.richContent,
    imageUrls: row.imageUrls,
    videoAssetIds: row.videoAssetIds,
    mediaOrder: row.mediaOrder,
    pendingSticker: row.pendingSticker,
    topicNames: row.topicNames,
    expiryType: row.expiryType,
    publishSettings: row.publishSettings,
  })
  if (!draft) throw new Error('Stored post draft is invalid')
  return draft
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseExpectedVersion(body: Record<string, unknown>) {
  if (body.expectedVersion === undefined || body.expectedVersion === null) return null
  if (!Number.isInteger(body.expectedVersion) || Number(body.expectedVersion) < 1) return undefined
  return Number(body.expectedVersion)
}

function parseDraftInput(body: Record<string, unknown>): DraftInputResult {
  if (body.publishSettings !== undefined && !parseDraftPublishSettings(body.publishSettings)) {
    return { ok: false, message: '草稿发布设置无效', errors: { publishSettings: '请检查可见范围和发布时间' } }
  }
  let videoAssetIds: string[] | undefined
  if (body.videoAssetIds !== undefined) {
    try { videoAssetIds = parseRequestedWebPostVideoIds(body.videoAssetIds) } catch {
      return { ok: false, message: '视频附件格式无效', errors: { videoAssetIds: '请重新选择视频' } }
    }
  }
  const richCandidate = body.richContent
  let richContent: PostDraftPayload['richContent'] = null
  let richPlainText = ''
  if (richCandidate !== undefined && richCandidate !== null) {
    const richResult = validateRichPostContent(richCandidate)
    if (!richResult.valid) {
      return { ok: false, message: '富文本草稿格式无效', errors: { richContent: richResult.errors[0] || '富文本格式无效' } }
    }
    richContent = richResult.value
    richPlainText = richResult.plainText
  }

  if (body.imageUrls !== undefined && !Array.isArray(body.imageUrls)) {
    return { ok: false, message: '图片草稿格式无效', errors: { imageUrls: '图片列表格式无效' } }
  }
  if (hasTooManyContentImages(body.imageUrls)) {
    return {
      ok: false,
      message: `图片数量不能超过 ${MAX_CONTENT_IMAGES} 张图片`,
      errors: { imageUrls: `最多保存 ${MAX_CONTENT_IMAGES} 张图片` },
    }
  }

  let mediaOrder: ReturnType<typeof parseComposerMediaOrder>
  if (body.mediaOrder !== undefined) {
    if (process.env.POST_COMPOSER_MEDIA_ORDER !== '1' || !Array.isArray(body.imageUrls) || !videoAssetIds) {
      return {ok: false, message: 'INVALID_MEDIA_ORDER', errors: {form: 'INVALID_MEDIA_ORDER'}}
    }
    try { mediaOrder = parseComposerMediaOrder(body.mediaOrder, parseContentImageUrls(body.imageUrls).length, videoAssetIds.length) }
    catch { return {ok: false, message: 'INVALID_MEDIA_ORDER', errors: {form: 'INVALID_MEDIA_ORDER'}} }
  }
  const parsed = parsePostDraftPayload({
    boardId: typeof body.boardId === 'string' ? body.boardId : '',
    title: body.title,
    content: body.content,
    richContent,
    imageUrls: body.imageUrls,
    videoAssetIds,
    mediaOrder,
    pendingSticker: body.pendingSticker,
    topicNames: body.topicNames,
    expiryType: body.expiryType,
    publishSettings: body.publishSettings,
  })
  if (!parsed) return { ok: false, message: '草稿格式无效', errors: { form: '草稿格式无效' } }

  if (body.pendingSticker !== undefined && body.pendingSticker !== null && !parsed.pendingSticker) {
    return { ok: false, message: '表情草稿格式无效', errors: { pendingSticker: '表情引用格式无效' } }
  }

  const content = richContent ? richPlainText : sanitizeText(body.content, MAX_POST_PLAIN_TEXT_LENGTH)

  return {
    ok: true,
    value: {
      ...parsed,
      title: sanitizeText(body.title, 120),
      content,
      richContent,
    imageUrls: parseContentImageUrls(body.imageUrls),
    },
  }
}

async function validateBoardSelection(boardId: string, user: SessionUser) {
  if (!boardId) return null
  const configuredBoard = getConfiguredForumBoardBySelectionId(boardId)
  if (configuredBoard) {
    if (configuredBoard.slug === 'announcements' && !await hasAdminPermission(user, 'post_manage')) return 'FORBIDDEN'
    return boardId
  }

  const board = await prisma.board.findFirst({
    where: {
      id: boardId,
      isActive: true,
      ...(await hasAdminPermission(user, 'post_manage') ? {} : { slug: { not: 'announcements' } }),
    },
    select: { id: true },
  })
  return board?.id || null
}

function draftWriteData(value: PostDraftPayload) {
  return {
    boardId: value.boardId || null,
    title: value.title,
    content: value.content,
    richContent: value.richContent ? value.richContent as Prisma.InputJsonValue : Prisma.DbNull,
    imageUrls: value.imageUrls as Prisma.InputJsonValue,
    mediaOrder: value.mediaOrder ?? Prisma.DbNull,
    ...(value.videoAssetIds ? { videoAssetIds: value.videoAssetIds as Prisma.InputJsonValue } : {}),
    pendingSticker: value.pendingSticker ? value.pendingSticker as Prisma.InputJsonValue : Prisma.DbNull,
    topicNames: value.topicNames as Prisma.InputJsonValue,
    expiryType: value.expiryType,
    ...(value.publishSettings ? { publishSettings: value.publishSettings as Prisma.InputJsonValue } : {}),
  }
}

async function currentUserOr401(request: Request) {
  // requireRequestUser preserves the existing getCurrentUser Cookie path when
  // no Authorization header is present, while allowing the native Bearer path.
  const guard = await requireRequestUser(request)
  return guard.user ? { user: guard.user } : { response: guard.response }
}

function parseLifecycleSelection(value: unknown): DraftIdentity[] | null {
  if (!Array.isArray(value) || !value.length || value.length > DRAFT_BATCH_MAX) return null
  const seen = new Set<string>()
  const result: DraftIdentity[] = []
  for (const entry of value) {
    if (!isJsonObject(entry) || typeof entry.id !== 'string' || !draftLifecycleId.test(entry.id)
      || seen.has(entry.id) || typeof entry.version !== 'number' || !Number.isSafeInteger(entry.version) || entry.version < 1) return null
    seen.add(entry.id)
    result.push({ id: entry.id, version: entry.version })
  }
  return result
}

function serializeLifecycleDraft(row: {id:string; version:number; state:string; payload:string; updatedAt:Date}) {
  const summary = { id: row.id, version: row.version, state: row.state, updatedAt: row.updatedAt.toISOString() }
  return row.state === 'ACTIVE' || row.state === 'SUBMITTING'
    ? {...summary, draft: normalizeServerPostDraft({...JSON.parse(row.payload), ...summary})}
    : summary
}

function requestedLifecycle(request: Request) {
  return request.headers.get('X-Post-Draft-Lifecycle') === '2'
}

function lifecycleOff() { return json({ok:false, code:'DRAFT_LIFECYCLE_DISABLED'}, 404) }

async function readLifecycleDrafts(request: Request, userId: string) {
  const params = new URL(request.url).searchParams
  const ids = params.getAll('id')
  if (ids.length) {
    if (ids.length > DRAFT_BATCH_MAX || ids.some(id => !draftLifecycleId.test(id))) return json({ok:false}, 400)
    const [rows, legacy] = await Promise.all([
      prisma.postDraftLifecycle.findMany({where:{userId,id:{in:ids}}}),
      prisma.postDraft.findFirst({where:{userId,id:{in:ids}}}),
    ])
    return json({ok:true, writesEnabled:draftLifecycleEnabled(), drafts:rows.map(serializeLifecycleDraft), legacyDraft:legacy ? serializeDraft(legacy) : null})
  }
  const after = params.get('after')
  if (after && !draftLifecycleId.test(after)) return json({ok:false}, 400)
  const rows = await prisma.postDraftLifecycle.findMany({where:{userId,state:{in:['ACTIVE','SUBMITTING']},
    ...(after ? {id:{gt:after}} : {})},orderBy:{id:'asc'},take:101})
  const legacy = after ? null : await prisma.postDraft.findUnique({where:{userId}})
  return json({ok:true,writesEnabled:draftLifecycleEnabled(),drafts:rows.slice(0,100).map(serializeLifecycleDraft),legacyDraft:legacy ? serializeDraft(legacy) : null,
    nextCursor:rows.length > 100 ? rows[99].id : null})
}

async function canonicalLifecycleImages(tx: Prisma.TransactionClient, userId: string, payload: PostDraftPayload, importingLegacy = false) {
  const ids = [...new Set(payload.imageUrls.map(livePhotoIdFromMarker).filter((id): id is string => id !== null))]
  if (ids.length && !importingLegacy) {
    const count = await tx.livePhotoAsset.count({where:{id:{in:ids},ownerId:userId,status:'READY'}})
    if (count !== ids.length) throw new DraftLifecycleConflict('DRAFT_MEDIA_UNAVAILABLE')
  }
  return {...payload,imageUrls:payload.imageUrls.map(url=>{
    const id=livePhotoIdFromMarker(url)
    return id ? toLivePhotoMarker(id) : url
  })}
}
async function writeLifecycleDraft(userId: string, body: Record<string,unknown>, payload: PostDraftPayload, expectedVersion: number | null) {
  const id = body.draftId
  if (typeof id !== 'string' || !draftLifecycleId.test(id)) return json({ok:false,code:'INVALID_DRAFT_ID'},400)
  const result = await prisma.$transaction(async tx => {
    await lockComposerOwner(tx,userId)
    if (!draftLifecycleEnabled() || !await draftLifecycleOwnerEnrolled(tx,userId)) throw new DraftLifecycleConflict('DRAFT_LIFECYCLE_DISABLED')
    const current = await tx.postDraftLifecycle.findFirst({where:{id,userId}})
    if (current && current.state !== 'ACTIVE') return { row:current, error: current.state === 'SUBMITTING' ? 'DRAFT_PROCESSING' : 'DRAFT_GONE' }
    if (current && postDraftPayloadKey(JSON.parse(current.payload)) === postDraftPayloadKey(payload)) return {row:current}
    if (!current && body.adoptLegacy === true) {
      const legacy = await tx.postDraft.findFirst({where:{userId,id}})
      if (!legacy || legacy.version !== expectedVersion) return {row:null,error:'DRAFT_CONFLICT'}
      const existing = serializeDraft(legacy)
      // Copy the exact current snapshot, never replace it with the caller's payload.
      const row = await tx.postDraftLifecycle.create({data:{id,userId,version:legacy.version,payload:JSON.stringify(await canonicalLifecycleImages(tx,userId,existing,true))}})
      const removed = await tx.postDraft.deleteMany({where:{userId,id,version:legacy.version}})
      if (removed.count !== 1) throw new DraftLifecycleConflict()
      return {row}
    }
    if (body.adoptLegacy === true && current) return {row:current}
    if ((current?.version ?? null) !== expectedVersion) return { row:current, error:'DRAFT_CONFLICT' }
    await retainAddedDraftVideos(tx,userId,payload.videoAssetIds,current ? JSON.parse(current.payload).videoAssetIds : undefined)
    const data = {payload:JSON.stringify(await canonicalLifecycleImages(tx,userId,payload))}
    const row = current
      ? await tx.postDraftLifecycle.update({where:{id},data:{...data,version:{increment:1}}})
      : await tx.postDraftLifecycle.create({data:{id,userId,...data}})
    return {row}
  })
  if (result.error) return json({ok:false,code:result.error,draft:result.row ? serializeLifecycleDraft(result.row) : null},409)
  return json({ok:true,draft:result.row ? serializeLifecycleDraft(result.row) : null})
}

async function deleteLifecycleDrafts(request: Request,userId:string) {
  let selection: DraftIdentity[] | null
  try { selection = parseLifecycleSelection((await request.json())?.drafts) }
  catch { selection = null }
  if (!selection) return json({ok:false,code:'INVALID_DRAFT_SELECTION'},400)
  const result = await prisma.$transaction(async tx => {
    await lockComposerOwner(tx,userId)
    if (!draftLifecycleEnabled() || !await draftLifecycleOwnerEnrolled(tx,userId)) return 'DRAFT_LIFECYCLE_DISABLED'
    const rows = await tx.postDraftLifecycle.findMany({where:{userId,id:{in:selection.map(x=>x.id)}}})
    if (rows.length !== selection.length) return 'DRAFT_GONE'
    for (const item of selection) {
      const row = rows.find(x=>x.id===item.id)!
      if (row.state === 'DELETED') continue
      if (row.state === 'SUBMITTING') return 'DRAFT_PROCESSING'
      if (row.state !== 'ACTIVE' || row.version !== item.version) return 'DRAFT_CONFLICT'
    }
    await tx.postDraftLifecycle.updateMany({where:{userId,id:{in:selection.map(x=>x.id)},state:'ACTIVE'},
      data:{state:'DELETED',payload:'{}',version:{increment:1}}})
    return null
  })
  return result ? json({ok:false,code:result},409) : json({ok:true,deleted:selection.map(item=>item.id)})
}

export async function GET(request: Request) {
  const auth = await currentUserOr401(request)
  if ('response' in auth) return auth.response
  const limited = await enforceApiRateLimit(request, auth.user.id, {
    endpoint: '/api/posts/draft:read',
    ip: { limit: 120, windowSeconds: 60 },
    user: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited

  if (requestedLifecycle(request)) {
    if (!await draftLifecycleOwnerEnrolled(prisma,auth.user.id)) return lifecycleOff()
    return readLifecycleDrafts(request, auth.user.id)
  }

  const summaryOnly = new URL(request.url).searchParams.get('summary') === '1'
  if (!summaryOnly && await draftLifecycleOwnerEnrolled(prisma,auth.user.id)) return json({ok:false,code:'DRAFT_LIFECYCLE_UPGRADE_REQUIRED',message:'此帳號已啟用新版草稿箱，請更新 App 後繼續使用。'},409)
  const row = await prisma.postDraft.findUnique({ where: { userId: auth.user.id } })
  const activeCount = summaryOnly ? await prisma.postDraftLifecycle.count({where:{userId:auth.user.id,state:{in:['ACTIVE','SUBMITTING']}}}) : 0
  return json({ ok: true, draftCount: activeCount + (row ? 1 : 0), ...(summaryOnly ? {} : { draft: row ? serializeDraft(row) : null }) })
}

export async function PUT(request: Request) {
  const auth = await currentUserOr401(request)
  if ('response' in auth) return auth.response
  const limited = await enforceApiRateLimit(request, auth.user.id, {
    endpoint: '/api/posts/draft:write',
    ip: { limit: 180, windowSeconds: 60 },
    user: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited

  if (requestedLifecycle(request) && (!draftLifecycleEnabled() || !await draftLifecycleOwnerEnrolled(prisma,auth.user.id))) return lifecycleOff()

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, message: '请求格式无效' }, 400)
  }
  if (!isJsonObject(body)) return json({ ok: false, message: '请求格式无效' }, 400)
  try {
    if (JSON.stringify(body).length > MAX_DRAFT_REQUEST_BYTES) return json({ ok: false, message: '草稿内容过大' }, 413)
  } catch {
    return json({ ok: false, message: '草稿格式无效' }, 400)
  }

  const expectedVersion = parseExpectedVersion(body)
  if (expectedVersion === undefined) return json({ ok: false, message: '草稿版本无效', errors: { expectedVersion: '版本号无效' } }, 400)
  const expectedDraftId = body.expectedDraftId
  if (expectedDraftId !== undefined && (typeof expectedDraftId !== 'string' || !expectedDraftId || expectedDraftId.length > 128 || expectedVersion === null)) {
    return json({ ok: false, message: '草稿标识无效' }, 400)
  }
  const composerPostId = typeof body.composerKey === 'string' ? postIdForCreateRequest(auth.user.id, body.composerKey) : null
  if (body.composerKey !== undefined && !composerPostId) return json({ ok: false, message: '编辑会话无效' }, 400)
  const composerDraftId = composerPostId ? composerDraftIdForPost(composerPostId) : undefined
  if(!validateScopedDynamicReferences(body,{kind:'post',ownerId:auth.user.id}))return json({ok:false,code:'DYNAMIC_MEDIA_SCOPE_INVALID',message:'动态图片用途或账号不匹配，请重新上传'},400)
  const input = parseDraftInput(body)
  if (!input.ok) return json({ ok: false, message: input.message, errors: input.errors }, 400)

  const boardSelection = await validateBoardSelection(input.value.boardId, auth.user)
  if (boardSelection === 'FORBIDDEN') return json({ ok: false, message: '当前账号不能保存公告区草稿', errors: { boardId: '无权选择公告区' } }, 403)
  if (input.value.boardId && !boardSelection) return json({ ok: false, message: '板块不存在或已下架', errors: { boardId: '请选择有效板块' } }, 400)

  try {
    if (requestedLifecycle(request)) return await writeLifecycleDraft(auth.user.id, body, input.value, expectedVersion)
    const result = await prisma.$transaction(async (tx) => {
      await lockComposerOwner(tx, auth.user.id)
      if (await draftLifecycleOwnerEnrolled(tx,auth.user.id)) return {kind:'upgrade' as const}
      if (composerPostId) {
        if (await isComposerSubmissionRecorded(tx, auth.user.id, composerPostId)) return { kind: 'finalized' as const }
      }
      const current = await tx.postDraft.findUnique({ where: { userId: auth.user.id } })
      if (current) {
        if (composerDraftId && composerDraftId !== current.id) return { kind: 'conflict' as const, draft: current }
        if (expectedDraftId && expectedDraftId !== current.id) return { kind: 'conflict' as const, draft: current }
        // Retry after a lost acknowledgement: identical content is not another edit.
        const currentDraft = serializeDraft(current)
        // Old Web/App versions omit publish settings, so keep the persisted privacy and schedule.
        const nextVideos = input.value.videoAssetIds ?? currentDraft.videoAssetIds
        const sameMedia = JSON.stringify([input.value.imageUrls, nextVideos ?? []]) ===
          JSON.stringify([currentDraft.imageUrls, currentDraft.videoAssetIds ?? []])
        const proposed = {
          ...input.value,
          publishSettings: input.value.publishSettings ?? currentDraft.publishSettings,
          videoAssetIds: nextVideos,
          mediaOrder: input.value.mediaOrder ?? (sameMedia ? currentDraft.mediaOrder : undefined),
        }
        if (postDraftPayloadKey(currentDraft) === postDraftPayloadKey(proposed)) {
          return { kind: 'saved' as const, draft: current }
        }
        if (expectedVersion === null || expectedVersion !== current.version) {
          return { kind: 'conflict' as const, draft: current }
        }
        const updated = await tx.postDraft.updateMany({
          where: { id: current.id, userId: auth.user.id, version: expectedVersion },
          data: { ...draftWriteData(proposed), version: { increment: 1 } },
        })
        if (updated.count !== 1) {
          return {
            kind: 'conflict' as const,
            draft: await tx.postDraft.findUnique({ where: { userId: auth.user.id } }),
          }
        }
        await retainAddedDraftVideos(tx, auth.user.id, input.value.videoAssetIds, currentDraft.videoAssetIds)
        return {
          kind: 'saved' as const,
          draft: await tx.postDraft.findUnique({ where: { userId: auth.user.id } }),
        }
      }

      if (expectedVersion !== null && expectedVersion !== 0) return { kind: 'conflict' as const, draft: null }
      if (await tx.postDraftLifecycle.findFirst({where:{userId:auth.user.id},select:{id:true}})) return {kind:'upgrade' as const}
      await retainAddedDraftVideos(tx, auth.user.id, input.value.videoAssetIds)
      return {
        kind: 'saved' as const,
        draft: await tx.postDraft.create({
          data: {
            userId: auth.user.id,
            ...(composerDraftId ? { id: composerDraftId } : {}),
            ...draftWriteData(input.value),
          },
        }),
      }
    })

    if (result.kind === 'upgrade') return json({ok:false,code:'DRAFT_LIFECYCLE_UPGRADE_REQUIRED'},409)
    if (result.kind === 'finalized') return json({ ok: false, code: 'DRAFT_FINALIZED', message: '这次编辑已发布。' }, 409)
    if (result.kind === 'conflict') {
      return json({
        ok: false,
        code: 'DRAFT_CONFLICT',
        message: '这份草稿已在另一台设备更新。',
        draft: result.draft ? serializeDraft(result.draft) : null,
      }, 409)
    }
    if (!result.draft) return json({ ok: false, message: '草稿保存失败，请稍后重试' }, 500)
    return json({ ok: true, draft: serializeDraft(result.draft) })
  } catch (error) {
    if (error instanceof DraftLifecycleConflict) return json({ok:false,code:error.code},409)
    if (error instanceof DraftVideoUnavailable) {
      return json({ ok: false, code: 'DRAFT_VIDEO_UNAVAILABLE', message: '草稿中有视频已失效，请移除后重试' }, 409)
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const latest = await prisma.postDraft.findUnique({ where: { userId: auth.user.id } })
      return json({
        ok: false,
        code: 'DRAFT_CONFLICT',
        message: '这份草稿已在另一台设备更新。',
        draft: latest ? serializeDraft(latest) : null,
      }, 409)
    }
    console.error('[posts.draft.save]', { name: error instanceof Error ? error.name : 'unknown' })
    return json({ ok: false, message: '草稿暂时无法同步，请稍后重试' }, 500)
  }
}

export const PATCH = PUT

export async function DELETE(request: Request) {
  const auth = await currentUserOr401(request)
  if ('response' in auth) return auth.response
  const limited = await enforceApiRateLimit(request, auth.user.id, {
    endpoint: '/api/posts/draft:delete',
    ip: { limit: 60, windowSeconds: 60 },
    user: { limit: 60, windowSeconds: 60 },
  })
  if (limited) return limited
  if (requestedLifecycle(request)) return draftLifecycleEnabled() && await draftLifecycleOwnerEnrolled(prisma,auth.user.id) ? deleteLifecycleDrafts(request, auth.user.id) : lifecycleOff()
  const publishedVersion = request.headers.get('X-Post-Draft-Version')
  const publishedUpdatedAt = request.headers.get('X-Post-Draft-Updated-At')
  const publishedId = request.headers.get('X-Post-Draft-Id')
  if (publishedVersion !== null || publishedUpdatedAt !== null || publishedId !== null) {
    const version = Number(publishedVersion)
    const updated = new Date(publishedUpdatedAt || '')
    if ((publishedId !== null && (!publishedId || publishedId.length > 128)) || !publishedVersion || !Number.isSafeInteger(version) || version < 1 || !Number.isFinite(updated.getTime())
      || updated.toISOString() !== publishedUpdatedAt) return json({ ok: false }, 400)
    const result = await prisma.$transaction(async tx => {
      await lockComposerOwner(tx, auth.user.id)
      if (await draftLifecycleOwnerEnrolled(tx,auth.user.id)) return null
      return tx.postDraft.deleteMany({ where: { userId: auth.user.id, version, updatedAt: updated, ...(publishedId ? { id: publishedId } : {}) } })
    })
    if (!result) return json({ok:false,code:'DRAFT_LIFECYCLE_UPGRADE_REQUIRED'},409)
    if (!result.count) {
      const newer = await prisma.postDraft.findUnique({ where: { userId: auth.user.id }, select: { id: true } })
      if (newer) return json({ ok: false, code: 'DRAFT_CONFLICT', message: '草稿已在其他页面更新，请刷新草稿箱后再操作。' }, 409)
    }
    return json({ ok: true })
  }
  const blocked = await prisma.$transaction(async tx => {
    await lockComposerOwner(tx, auth.user.id)
    if (await draftLifecycleOwnerEnrolled(tx,auth.user.id)) return true
    await tx.postDraft.deleteMany({ where: { userId: auth.user.id } })
    return false
  })
  if (blocked) return json({ok:false,code:'DRAFT_LIFECYCLE_UPGRADE_REQUIRED'},409)
  return json({ ok: true })
}

// Existing cookie/native authentication and browser identity fence apply here.
// Neither GET nor a capability header is permission to enroll an account.
export async function POST(request:Request) {
  const auth = await currentUserOr401(request)
  if ('response' in auth) return auth.response
  if (!draftLifecycleEnabled() || !requestedLifecycle(request)) return lifecycleOff()
  const limited = await enforceApiRateLimit(request, auth.user.id, {endpoint:'/api/posts/draft:enroll',ip:{limit:30,windowSeconds:60},user:{limit:10,windowSeconds:60}})
  if (limited) return limited
  let body:unknown
  try { body = await request.json() } catch { return json({ok:false},400) }
  if (!isJsonObject(body) || Object.keys(body).length !== 1 || body.confirm !== 'ENABLE_V2') return json({ok:false},400)
  await prisma.$transaction(async tx=>{
    await lockComposerOwner(tx,auth.user.id)
    await tx.postDraftLifecycleEnrollment.upsert({where:{userId:auth.user.id},create:{userId:auth.user.id},update:{}})
  })
  return json({ok:true,enrolled:true})
}
