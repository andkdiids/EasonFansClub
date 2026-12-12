import { Prisma } from '@prisma/client'
import { directClearBoundarySql } from '@/lib/direct-conversation-read'
import { parseMaterialShareSnapshot } from '@/lib/material-share-types'
import { parsePostShareSnapshot } from '@/lib/post-share-types'
import { resolveMaterialShareViews } from '@/lib/material-share-service'
import { resolvePostShareViews } from '@/lib/post-share-service'
import { prisma } from '@/lib/prisma'
import { historicalStickerSelect, historicalStickerUrl } from '@/lib/sticker-pack-history'
import { directQuoteTarget, summarizeDirectQuote, unavailableDirectQuote, type DirectQuoteView } from '@/lib/direct-message-quote'

type Target = { id: string; senderId: string; type: string; content: string; createdAt: Date; sequence: bigint | null; metadata: unknown; stickerId: string | null }
type Reader = Pick<Prisma.TransactionClient, '$queryRaw'>

export const DIRECT_QUOTE_CHECK_LIMIT = 100

/** Authorization and each viewer's clear cutoff are checked in the same DB read. */
export async function getVisibleQuotedTargets(
  viewerId: string,
  conversationId: string,
  targetIds: readonly string[],
  db: Reader = prisma,
) {
  const ids = [...new Set(targetIds)]
  if (!ids.length) return new Map<string, Target>()
  const rows = await db.$queryRaw<Target[]>(Prisma.sql`
    SELECT dm.id, dm.senderId, dm.type, dm.content, dm.createdAt, dm.sequence, dm.metadata, dm.stickerId
    FROM DirectMessage dm
    INNER JOIN ConversationParticipant cp ON cp.conversationId = dm.conversationId
      AND cp.userId = ${viewerId} AND cp.isDeleted = false
    WHERE dm.conversationId = ${conversationId} AND dm.id IN (${Prisma.join(ids)})
      AND dm.isDeleted = false AND dm.moderationStatus <> 'VIOLATION'
      AND ${directClearBoundarySql}
  `)
  return new Map(rows.map(row => {
    let metadata = row.metadata
    if (typeof metadata === 'string') {
      try { metadata = JSON.parse(metadata) } catch { metadata = null }
    }
    return [row.id, { ...row, metadata }]
  }))
}

export async function resolveDirectQuoteTargets(
  viewerId: string,
  conversationId: string,
  ids: readonly string[],
  db: Reader = prisma,
) {
  const found = await getVisibleQuotedTargets(viewerId, conversationId, ids, db)
  const targets = [...found.values()]
  const stickerIds = [...new Set(targets.flatMap(row => row.type === 'STICKER' && row.stickerId ? [row.stickerId] : []))]
  const [posts, materials, stickers] = await Promise.all([
    resolvePostShareViews(targets.filter(row => row.type === 'POST_SHARE'), viewerId),
    resolveMaterialShareViews(targets.filter(row => row.type === 'MATERIAL_SHARE'), viewerId),
    stickerIds.length ? prisma.sticker.findMany({ where: { id: { in: stickerIds } }, select: { id: true, ...historicalStickerSelect } }) : [],
  ])
  const visibleStickers = new Set(stickers.filter(row => historicalStickerUrl(row)).map(row => row.id))
  const visible = new Map<string, Target & { summary: string }>()
  for (const target of targets) {
    if (target.type === 'STICKER' && (!target.stickerId || !visibleStickers.has(target.stickerId))) continue
    if (target.type === 'POST_SHARE') {
      const post = parsePostShareSnapshot(target.metadata)
      if (!post || !posts.get(post.postId)?.available) continue
    }
    if (target.type === 'MATERIAL_SHARE') {
      const material = parseMaterialShareSnapshot(target.metadata)
      if (!material || !materials.get(material.materialId)?.available) continue
    }
    const summary = summarizeDirectQuote(target.type, target.content)
    if (summary) visible.set(target.id, { ...target, summary })
  }
  return visible
}

export async function resolveDirectQuoteViews(
  viewerId: string,
  conversationId: string,
  rows: readonly { id: string; metadata: unknown; isDeleted: boolean }[],
) {
  const refs = rows.flatMap(row => {
    const target = row.isDeleted ? null : directQuoteTarget(row.metadata)
    return target ? [{ id: row.id, target }] : []
  })
  const targets = await resolveDirectQuoteTargets(viewerId, conversationId, refs.map(row => row.target))
  return new Map<string, DirectQuoteView>(refs.map(row => {
    const target = targets.get(row.target)
    return [row.id, target ? { available: true, targetMessageId: target.id, senderId: target.senderId, summary: target.summary } : unavailableDirectQuote]
  }))
}
