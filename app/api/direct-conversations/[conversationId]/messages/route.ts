import { historicalStickerSelect, historicalStickerUrl } from '@/lib/sticker-pack-history'
import { sameDirectMessageAttempt, type DirectMessageIdentity } from '@/lib/direct-message-idempotency'
import { Prisma } from '@prisma/client'
import { NextResponse } from 'next/server'
import { toPublicMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'
import { advanceDirectSenderRead, allocateDirectMessageSequence, directPositionReadAt, directReceiptSelect, directVisibleAfterClear } from '@/lib/direct-conversation-read'
import { emitRealtimeMany } from '@/lib/realtime'
import { queueDirectMessagePush } from '@/lib/mobile-push'
import { enforceApiRateLimit, requireRequestUser, sanitizeText } from '@/lib/security'
import { BANNED_WORD_MESSAGE, CONTENT_CONTAINS_BANNED_WORD, checkBannedWords } from '@/lib/content-moderation'
import { isStickerVisible, recordStickerUsage } from '@/lib/sticker-center'
import { assertStickerUsableInWrite, isStickerSendUnavailable } from '@/lib/sticker-pack-access'
import { publicModerationText } from '@/lib/content-moderation'
import { resolvePostShareViews } from '@/lib/post-share-service'
import { parsePostShareSnapshot, type PostShareMessageView } from '@/lib/post-share-types'
import { resolveMaterialShareViews } from '@/lib/material-share-service'
import { parseMaterialShareSnapshot, type MaterialShareMessageView } from '@/lib/material-share-types'
import { getConversationRelation, getMessagePermission, lockedMessagePermission, reserveFirstMessageQuota } from '@/lib/relation'
import { createNotificationWithDb } from '@/lib/notification-write'
import { lockRelationPair, withRelationRetry } from '@/lib/relation-lock'
import { directMessageReferenceId, directQuoteMetadata, unavailableDirectQuote, type DirectQuoteView } from '@/lib/direct-message-quote'
import { DIRECT_QUOTE_CHECK_LIMIT, getVisibleQuotedTargets, resolveDirectQuoteTargets, resolveDirectQuoteViews } from '@/lib/direct-message-quote-server'

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0' }
const messageSelect = {
  id: true,
  conversationId: true,
  type: true,
  content: true,
  moderationStatus: true,
  senderId: true,
  createdAt: true,
  sequence: true,
  clientMessageId: true,
  metadata: true,
  stickerId: true,
  isDeleted: true,
  sticker: { select: historicalStickerSelect },
} as const

async function getConversation(userId: string, conversationId: string) {
  return prisma.conversation.findFirst({
    where: { id: conversationId, ConversationParticipant: { some: { userId, isDeleted: false } } },
    select: {
      id: true,
      ConversationParticipant: { select: { userId: true, ...directReceiptSelect } },
    },
  })
}

export async function GET(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const rateLimited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/direct-conversations/messages',
    ip: { limit: 240, windowSeconds: 60 },
    user: { limit: 120, windowSeconds: 60 },
  })
  if (rateLimited) return rateLimited
  const { conversationId } = await params
  const conversation = await getConversation(user.id, conversationId)
  if (!conversation) return NextResponse.json({ message: '会话不存在或无权查看' }, { status: 404, headers: privateHeaders })

  const url = new URL(request.url)
  const sequenceOrder = url.searchParams.get('order') === 'commit'
  const anchorInput = url.searchParams.get('anchor')
  const anchorId = directMessageReferenceId(anchorInput)
  if (anchorInput !== null && !anchorId) return messageFailure(400, 'INVALID_QUOTE', '原消息参数无效')
  const recheckIds = [...new Set(url.searchParams.getAll('quoteReply').slice(0, DIRECT_QUOTE_CHECK_LIMIT)
    .flatMap(value => directMessageReferenceId(value) ?? []))]
  const targetId = directMessageReferenceId(url.searchParams.get('quoteTarget'))
  const draftTarget = targetId ? (await resolveDirectQuoteTargets(user.id, conversationId, [targetId])).get(targetId) : null
  const anchor = anchorId ? (await resolveDirectQuoteTargets(user.id, conversationId, [anchorId])).get(anchorId) : null
  if (anchorId && !anchor) return messageFailure(404, 'QUOTE_UNAVAILABLE', '原消息已不可用')
  const cursor = anchor ? null : parseCursor(url.searchParams.get('after'), sequenceOrder)
  const before = anchor || cursor ? null : parseCursor(url.searchParams.get('before'), sequenceOrder)
  const take = cursor ? 101 : 51
  const viewerParticipant = conversation.ConversationParticipant.find((participant) => participant.userId === user.id)
  const scope = { AND: [{ conversationId }, directVisibleAfterClear(viewerParticipant)] }
  const rows = anchor ? await loadQuoteWindow(scope, anchor, sequenceOrder) : await prisma.directMessage.findMany({
    where: {
      conversationId,
      AND: [
        directVisibleAfterClear(viewerParticipant),
        cursor ? cursorWhere(cursor, 'after', sequenceOrder) : before ? cursorWhere(before, 'before', sequenceOrder) : {},
      ],
    },
    orderBy: cursor
      ? [...(sequenceOrder ? [{ sequence: 'asc' as const }] : []), { createdAt: 'asc' }, { id: 'asc' }]
      : [...(sequenceOrder ? [{ sequence: 'desc' as const }] : []), { createdAt: 'desc' }, { id: 'desc' }],
    take,
    select: messageSelect,
  })
  const hasMore = !anchor && rows.length > (cursor ? 100 : 50)
  const limitedRows = rows.slice(0, cursor ? 100 : 50)
  const ordered = anchor || cursor ? limitedRows : limitedRows.reverse()
  if (anchor && (!(await getVisibleQuotedTargets(user.id, conversationId, [anchor.id])).has(anchor.id) ||
    !ordered.some(message => message.id === anchor.id && !message.isDeleted))) {
    return messageFailure(404, 'QUOTE_UNAVAILABLE', '原消息已不可用')
  }
  const peer = conversation.ConversationParticipant.find((participant) => participant.userId !== user.id)
  const relation = peer ? await getConversationRelation(user.id, peer.userId) : null

  const replyRows = await getVisibleQuotedTargets(user.id, conversationId, recheckIds)
  const [postShareViews, materialShareViews, quotes] = await Promise.all([
    resolvePostShareViews(ordered, user.id),
    resolveMaterialShareViews(ordered, user.id),
    resolveDirectQuoteViews(user.id, conversationId, [...ordered.filter(row => row.moderationStatus !== 'VIOLATION'), ...Array.from(replyRows.values(), row => ({ ...row, isDeleted: false }))]),
  ])
  return NextResponse.json({
    messages: ordered.map((message) => {
      const snapshot = parsePostShareSnapshot(message.metadata)
      const materialSnapshot = parseMaterialShareSnapshot(message.metadata)
      return serializeMessage(
        message,
        user.id,
        peer,
        snapshot ? postShareViews.get(snapshot.postId) : undefined,
        materialSnapshot ? materialShareViews.get(materialSnapshot.materialId) : undefined,
        quotes.get(message.id),
      )
    }),
    ...(anchor ? { anchorMessageId: anchor.id } : {}),
    ...(targetId ? { quoteTarget: draftTarget ? { available: true } : unavailableDirectQuote } : {}),
    ...(recheckIds.length ? { quoteReceipts: recheckIds.map(messageId => ({ messageId, quote: quotes.get(messageId) ?? unavailableDirectQuote })) } : {}),
    cursor: ordered.length ? formatCursor(ordered[ordered.length - 1], sequenceOrder) : url.searchParams.get('after'),
    beforeCursor: ordered.length ? formatCursor(ordered[0], sequenceOrder) : url.searchParams.get('before'),
    hasMore: cursor ? hasMore : false,
    hasOlder: cursor ? false : hasMore,
    peerLastReadAt: peer?.lastReadAt || null,
    peerLastReadSequence: peer?.lastReadSequence.toString() ?? '0',
    relation,
  }, { headers: privateHeaders })
}

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  let senderId = ''
  let idempotencyKey = ''
  let messageMode: 'NORMAL' | 'FIRST' | null = null
  let attempt: DirectMessageIdentity | null = null
  try {
    const guard = await requireRequestUser(request)
    if (!guard.user) return guard.response
    const user = guard.user
    senderId = user.id
    const limited = await enforceApiRateLimit(request, user.id, {
      endpoint: '/api/direct-conversations/messages',
      ip: { limit: 60, windowSeconds: 60 },
      user: { limit: 30, windowSeconds: 60 },
    }, '私信发送过于频繁，请稍后再试')
    if (limited) return limited
    const { conversationId } = await params
    const body = await request.json().catch(() => null)
    const stickerId = body?.stickerId ? String(body.stickerId).trim() : ''
    const rawContent = String(body?.content ?? '').trim()
    const quoteMessageId = directMessageReferenceId(body?.quoteMessageId)
    if (body?.quoteMessageId != null && !quoteMessageId) return messageFailure(400, 'INVALID_QUOTE', '原消息参数无效')
    attempt = { conversationId, type: stickerId ? 'STICKER' : 'TEXT', content: '', stickerId: stickerId || null, quoteMessageId }

    // 表情消息：仅校验 stickerId 可见性，无需文本内容
    if (stickerId) {
      const clientMessageId = String(body?.clientMessageId || '').trim()
      idempotencyKey = clientMessageId
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
        return messageFailure(400, 'INVALID_CLIENT_MESSAGE_ID', '消息幂等标识无效')
      }
      const conversation = await getConversation(user.id, conversationId)
      if (!conversation) return messageFailure(404, 'NOT_PARTICIPANT', '会话不存在或无权发送')
      const otherUserId = conversation.ConversationParticipant.length === 2 ? conversation.ConversationParticipant.find((participant) => participant.userId !== user.id)?.userId : undefined
      if (!otherUserId) return messageFailure(409, 'NOT_PARTICIPANT', '会话成员无效')
      const recipient = await prisma.user.findFirst({
        where: { id: otherUserId, status: 'ACTIVE', isDeleted: false },
        select: { id: true },
      })
      if (!recipient) return messageFailure(404, 'NOT_PARTICIPANT', '接收用户不存在或不可用')
      const existing = await prisma.directMessage.findUnique({
        where: { senderId_clientMessageId: { senderId: user.id, clientMessageId } },
        select: messageSelect,
      })
      if (existing) {
        if (!sameDirectMessageAttempt(existing, attempt)) return messageFailure(409, 'DUPLICATE_MESSAGE', '该消息标识已被其他内容使用')
        emitRealtimeMany([user.id, otherUserId], 'message', { conversationId })
        return NextResponse.json({
          success: true,
          duplicate: true,
          message: await serializeSentMessage(existing, user.id),
        }, { headers: privateHeaders })
      }

      if (!(await isStickerVisible(stickerId, user.id))) return messageFailure(400, 'INVALID_STICKER', '该表情不可用或已被隐藏')
      const permission = await getMessagePermission(user.id, otherUserId)
    if (!permission.allowed) return messageFailure(403, permission.code, permission.message)
    const now = new Date()
      let outcome
      try {
        outcome = await withRelationRetry(() => prisma.$transaction(async (tx) => {
          await lockRelationPair(tx, user.id, otherUserId)
          const replay = await tx.directMessage.findUnique({ where: { senderId_clientMessageId: { senderId: user.id, clientMessageId } }, select: messageSelect })
          if (replay) {
            if (!attempt || !sameDirectMessageAttempt(replay, attempt)) throw new Error('DUPLICATE_MESSAGE')
            return { message: replay, duplicate: true }
          }
          const permission = await lockedMessagePermission(tx, user.id, otherUserId)
          if (!permission.allowed) throw Object.assign(new Error(permission.code), { relationCode: permission.code })
          messageMode = permission.mode
          await assertStickerUsableInWrite(tx, user.id, stickerId)
          await assertQuoteTarget(tx, user.id, conversationId, quoteMessageId)
          const sequence = await allocateDirectMessageSequence(tx, conversationId)
          const created = await tx.directMessage.create({
            data: { conversationId, sequence, senderId: user.id, type: 'STICKER', content: '', stickerId, clientMessageId, ...(quoteMessageId ? { metadata: directQuoteMetadata(quoteMessageId) } : {}) },
            select: messageSelect,
          })
          if (messageMode === 'FIRST') {
            await reserveFirstMessageQuota(tx, user.id, otherUserId, conversationId, created.id)
            await notifyFirstMessage(tx, user.id, otherUserId, created.id)
          }
          await tx.conversation.updateMany({
            where: {
              id: conversationId,
              OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: created.createdAt } }],
            },
            data: { lastMessageAt: created.createdAt },
          })
          await advanceDirectSenderRead(tx, conversationId, user.id, sequence, now)
          return { message: created, duplicate: false }
        }))
      } catch (error) {
        if (isStickerSendUnavailable(error)) return messageFailure(409, 'INVALID_STICKER', '该表情已不可发送，请刷新表情列表。')
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          return messageFailure(403, 'QUOTA_USED', '已发送一条主动消息，等待对方回复后即可继续聊天。')
        }
        throw error
      }
      const { message, duplicate } = outcome
      if (duplicate) return NextResponse.json({ success: true, duplicate: true, message: await serializeSentMessage(message, user.id) }, { headers: privateHeaders })
      await recordStickerUsage(user.id, stickerId)
      await queueDirectMessagePush(prisma, { userId: otherUserId, messageId: message.id, conversationId })
      emitRealtimeMany([user.id, otherUserId], 'message', { conversationId })
      return NextResponse.json({
        success: true,
        duplicate: false,
        message: await serializeSentMessage(message, user.id),
      }, { status: 201, headers: privateHeaders })
    }

    if (!rawContent) return messageFailure(400, 'INVALID_CONTENT', '消息不能为空')
    if (rawContent.length > 1000) return messageFailure(413, 'INVALID_CONTENT', '消息不能超过1000个字符')
    const content = sanitizeText(rawContent, 1000)
    attempt.content = content
    if (!content) return messageFailure(400, 'INVALID_CONTENT', '消息不能为空')
    if ((await checkBannedWords(content)).blocked) return messageFailure(400, CONTENT_CONTAINS_BANNED_WORD, BANNED_WORD_MESSAGE)
    const clientMessageId = String(body?.clientMessageId || '').trim()
    idempotencyKey = clientMessageId
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientMessageId)) {
      return messageFailure(400, 'INVALID_CLIENT_MESSAGE_ID', '消息幂等标识无效')
    }

    const conversation = await getConversation(user.id, conversationId)
    if (!conversation) return messageFailure(404, 'NOT_PARTICIPANT', '会话不存在或无权发送')
    const otherUserId = conversation.ConversationParticipant.length === 2 ? conversation.ConversationParticipant.find((participant) => participant.userId !== user.id)?.userId : undefined
    if (!otherUserId) return messageFailure(409, 'NOT_PARTICIPANT', '会话成员无效')
    const recipient = await prisma.user.findFirst({
      where: { id: otherUserId, status: 'ACTIVE', isDeleted: false },
      select: { id: true },
    })
    if (!recipient) return messageFailure(404, 'NOT_PARTICIPANT', '接收用户不存在或不可用')
    const existing = await prisma.directMessage.findUnique({
      where: { senderId_clientMessageId: { senderId: user.id, clientMessageId } },
      select: messageSelect,
    })
    if (existing) {
      if (!sameDirectMessageAttempt(existing, attempt)) return messageFailure(409, 'DUPLICATE_MESSAGE', '该消息标识已被其他内容使用')
      emitRealtimeMany([user.id, otherUserId], 'message', { conversationId })
      return NextResponse.json({
        success: true,
        duplicate: true,
        message: await serializeSentMessage(existing, user.id),
      }, { headers: privateHeaders })
    }

    const permission = await getMessagePermission(user.id, otherUserId)
    if (!permission.allowed) return messageFailure(403, permission.code, permission.message)
    const now = new Date()
    const outcome = await withRelationRetry(() => prisma.$transaction(async (tx) => {
      await lockRelationPair(tx, user.id, otherUserId)
          const replay = await tx.directMessage.findUnique({ where: { senderId_clientMessageId: { senderId: user.id, clientMessageId } }, select: messageSelect })
          if (replay) {
            if (!attempt || !sameDirectMessageAttempt(replay, attempt)) throw new Error('DUPLICATE_MESSAGE')
            return { message: replay, duplicate: true }
          }
          const permission = await lockedMessagePermission(tx, user.id, otherUserId)
      if (!permission.allowed) throw Object.assign(new Error(permission.code), { relationCode: permission.code })
      messageMode = permission.mode
      await assertQuoteTarget(tx, user.id, conversationId, quoteMessageId)
      const sequence = await allocateDirectMessageSequence(tx, conversationId)
      const created = await tx.directMessage.create({
        data: { conversationId, sequence, senderId: user.id, content, type: 'TEXT', clientMessageId, ...(quoteMessageId ? { metadata: directQuoteMetadata(quoteMessageId) } : {}) },
        select: messageSelect,
      })
      if (messageMode === 'FIRST') {
        try {
          await reserveFirstMessageQuota(tx, user.id, otherUserId, conversationId, created.id)
            await notifyFirstMessage(tx, user.id, otherUserId, created.id)
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            throw Object.assign(new Error('QUOTA_USED'), { name: 'OpeningQuotaUsedError' })
          }
          throw error
        }
      }
      await tx.conversation.updateMany({
        where: {
          id: conversationId,
          OR: [{ lastMessageAt: null }, { lastMessageAt: { lt: created.createdAt } }],
        },
        data: { lastMessageAt: created.createdAt },
      })
      await advanceDirectSenderRead(tx, conversationId, user.id, sequence, now)
      return { message: created, duplicate: false }
    }))
    const { message, duplicate } = outcome
    if (duplicate) return NextResponse.json({ success: true, duplicate: true, message: await serializeSentMessage(message, user.id) }, { headers: privateHeaders })
    await queueDirectMessagePush(prisma, { userId: otherUserId, messageId: message.id, conversationId })
    emitRealtimeMany([user.id, otherUserId], 'message', { conversationId })
    return NextResponse.json({
      success: true,
      duplicate: false,
      message: await serializeSentMessage(message, user.id),
    }, { status: 201, headers: privateHeaders })
  } catch (error) {
    if (error instanceof Error && error.message === 'QUOTE_UNAVAILABLE') return messageFailure(404, 'QUOTE_UNAVAILABLE', '原消息已不可用')
    if (error instanceof Error && error.message === 'DUPLICATE_MESSAGE') return messageFailure(409, 'DUPLICATE_MESSAGE', '该消息标识已被其他内容使用')
    if (error instanceof Error && 'relationCode' in error) return messageFailure(403, String(error.relationCode), '关系已变更，无法发送消息')
    if (error instanceof Error && error.message === 'QUOTA_USED') {
      return messageFailure(403, 'QUOTA_USED', '已发送一条主动消息，等待对方回复后即可继续聊天。')
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && senderId && idempotencyKey) {
      const duplicate = await prisma.directMessage.findUnique({
        where: { senderId_clientMessageId: { senderId, clientMessageId: idempotencyKey } },
        select: messageSelect,
      }).catch(() => null)
      if (duplicate && attempt && sameDirectMessageAttempt(duplicate, attempt)) {
        return NextResponse.json({
          success: true,
          duplicate: true,
          message: await serializeSentMessage(duplicate, senderId),
        }, { headers: privateHeaders })
      }
      return messageFailure(409, 'DUPLICATE_MESSAGE', '该消息标识已被其他内容使用')
    }
    console.error('[direct-message.send]', {
      code: error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined,
      name: error instanceof Error ? error.name : 'UnknownError',
    })
    return messageFailure(500, 'DATABASE_ERROR', '消息发送失败，请稍后重试')
  }
}

type SelectedMessage = Prisma.DirectMessageGetPayload<{ select: typeof messageSelect }>

async function loadQuoteWindow(scope: Prisma.DirectMessageWhereInput, anchor: { id: string; createdAt: Date; sequence: bigint | null }, sequenceOrder: boolean) {
  const position = sequenceOrder && anchor.sequence !== null ? { sequence: anchor.sequence } : { createdAt: anchor.createdAt, id: anchor.id }
  const [older, newer] = await Promise.all([
    prisma.directMessage.findMany({
      where: { AND: [scope, cursorWhere(position, 'before', sequenceOrder)] },
      orderBy: [...(sequenceOrder ? [{ sequence: 'desc' as const }] : []), { createdAt: 'desc' }, { id: 'desc' }], take: 12, select: messageSelect,
    }),
    prisma.directMessage.findMany({
      where: { AND: [scope, { OR: [{ id: anchor.id }, cursorWhere(position, 'after', sequenceOrder)] }] },
      orderBy: [...(sequenceOrder ? [{ sequence: 'asc' as const }] : []), { createdAt: 'asc' }, { id: 'asc' }], take: 13, select: messageSelect,
    }),
  ])
  return [...older.reverse(), ...newer]
}

async function assertQuoteTarget(tx: Prisma.TransactionClient, userId: string, conversationId: string, targetId: string | null) {
  if (targetId && !(await resolveDirectQuoteTargets(userId, conversationId, [targetId], tx)).has(targetId)) {
    throw new Error('QUOTE_UNAVAILABLE')
  }
}

async function serializeSentMessage(message: SelectedMessage, viewerId: string) {
  const quotes = await resolveDirectQuoteViews(viewerId, message.conversationId, [message])
  return serializeMessage(message, viewerId, null, undefined, undefined, quotes.get(message.id))
}

async function notifyFirstMessage(tx: Prisma.TransactionClient, senderId: string, recipientId: string, messageId: string) {
  await createNotificationWithDb(tx, { data: {
    recipientId, actorId: senderId, type: 'MESSAGE', title: '收到一条主动消息',
    content: '对方关注了你并发送了一条消息，回复后即可正常聊天，无需回关。', link: '/friends', key: `first-message:${messageId}`,
  } })
}

function messageFailure(status: number, code: string, error: string) {
  return NextResponse.json(
    { success: false, error, code, message: error },
    { status, headers: privateHeaders },
  )
}

type DirectCursor = { sequence: bigint } | { createdAt: Date; id: string }

function parseCursor(value: string | null, sequenceOrder: boolean): DirectCursor | null {
  if (!value || value.length > 240) return null
  if (sequenceOrder && /^s:[1-9]\d{0,18}$/.test(value)) {
    const sequence = BigInt(value.slice(2))
    return sequence <= BigInt('9223372036854775807') ? { sequence } : null
  }
  const separator = value.lastIndexOf('|')
  if (separator <= 0) return null
  const createdAt = new Date(value.slice(0, separator))
  const id = value.slice(separator + 1)
  return Number.isNaN(createdAt.getTime()) || !id ? null : { createdAt, id }
}

function cursorWhere(cursor: DirectCursor, direction: 'after' | 'before', sequenceOrder: boolean): Prisma.DirectMessageWhereInput {
  const compare = direction === 'after' ? 'gt' : 'lt'
  if ('sequence' in cursor) {
    return direction === 'after' ? { sequence: { gt: cursor.sequence } } :
      { OR: [{ sequence: null }, { sequence: { lt: cursor.sequence } }] }
  }
  const dated: Prisma.DirectMessageWhereInput = { OR: [
    { createdAt: { [compare]: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: { [compare]: cursor.id } },
  ] }
  if (!sequenceOrder) return dated
  const legacy = { sequence: null, ...dated }
  return direction === 'after' ? { OR: [legacy, { sequence: { not: null } }] } : legacy
}

function formatCursor(message: { createdAt: Date; id: string; sequence: bigint | null }, sequenceOrder: boolean) {
  return sequenceOrder && message.sequence !== null
    ? `s:${message.sequence}`
    : `${message.createdAt.toISOString()}|${message.id}`
}

function serializeMessage(
  message: {
    id: string
    type: string
    content: string
    moderationStatus: string
    senderId: string
    createdAt: Date
    sequence: bigint | null
    clientMessageId: string | null
    stickerId: string | null
    isDeleted: boolean
    sticker: import('@/lib/sticker-pack-history').HistoricalSticker | null
    metadata: unknown
  },
  currentUserId: string,
  peer: Parameters<typeof directPositionReadAt>[1] | null,
  postShareView?: PostShareMessageView,
  materialShareView?: MaterialShareMessageView,
  quote?: DirectQuoteView,
) {
  const postShare = message.isDeleted ? null : postShareView
  return {
    id: message.id,
    type: message.type,
    content: message.isDeleted ? '' : publicModerationText(message.content, message.moderationStatus),
    senderId: message.senderId,
    clientMessageId: message.clientMessageId,
    recalled: message.isDeleted,
    stickerId: message.isDeleted ? null : message.stickerId,
    stickerUrl: message.isDeleted ? null : toPublicMediaUrl(historicalStickerUrl(message.sticker)),
    postShare: message.type === 'POST_SHARE' ? postShare || null : null,
    materialShare: message.type === 'MATERIAL_SHARE' ? materialShareView || null : null,
    ...(!message.isDeleted && message.moderationStatus !== 'VIOLATION' && quote ? { quote } : {}),
    ...(message.isDeleted || message.moderationStatus === 'VIOLATION' ? { quotable: false } : {}),
    createdAt: message.createdAt.toISOString(),
    sequence: message.sequence?.toString() ?? null,
    readAt: message.senderId === currentUserId ? directPositionReadAt(message, peer ?? undefined) : null,
  }
}
