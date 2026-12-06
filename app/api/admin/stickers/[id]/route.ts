import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { emitRealtime } from '@/lib/realtime'
import { requireAdmin, sanitizeText } from '@/lib/security'
import { toPublicMediaUrl } from '@/lib/media-url'
import { getStickerPackReviewNotificationLink } from '@/lib/sticker-pack-editing'
import { safeNotificationWrite } from '@/lib/notification-transaction'
import { createNotification } from '@/lib/notification-write'

export const dynamic = 'force-dynamic'

/**
 * 审核单个表情包合集：通过（APPROVED）或拒绝（REJECTED）。
 * 拒绝时记录原因（rejectionReason）；通过时清除历史原因。
 * 审核结束向创作者发送一条 ADMIN 通知。
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAdmin('sticker_manage')
  if (!guard.user) return guard.response

  const { id } = await params
  if (!id) return NextResponse.json({ message: '缺少表情包标识' }, { status: 400 })

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ message: '请求无效' }, { status: 400 })

  const action = body.action
  if (action !== 'approve' && action !== 'reject') {
    return NextResponse.json({ message: '审核动作无效' }, { status: 400 })
  }

  const existing = await prisma.stickerPack.findUnique({
    where: { id },
    select: { id: true, status: true, lifecycle: true, name: true, creatorId: true },
  })
  if (!existing || existing.lifecycle === 'DELETED') return NextResponse.json({ message: '表情包不存在' }, { status: 404 })
  if (existing.status === 'REJECTED' && action === 'approve') return NextResponse.json({ code: 'REVIEW_CONFLICT_REJECT_WINS', message: '该内容已被拒绝，无法再次通过' }, { status: 409 })
  if (existing.status === (action === 'approve' ? 'APPROVED' : 'REJECTED')) return NextResponse.json({ code: 'ALREADY_REVIEWED', message: '该表情包已经处理，不能重复审核' }, { status: 409 })
  if (existing.status !== 'PENDING' && !(existing.status === 'APPROVED' && action === 'reject')) return NextResponse.json({ code: 'REVIEW_NOT_ALLOWED', message: '该表情包当前状态不允许执行该审核操作' }, { status: 409 })

  const reviewedAt = new Date()
  const rejectionReason = action === 'reject'
    ? sanitizeText(body.rejectionReason, 500)
    : null
  if (action === 'reject' && !rejectionReason) {
    return NextResponse.json({ message: '请填写拒绝原因' }, { status: 400 })
  }
  const data = action === 'approve'
    ? { status: 'APPROVED' as const, reviewedAt, rejectionReason: null }
    : { status: 'REJECTED' as const, reviewedAt, rejectionReason }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`id\` FROM \`StickerPack\` WHERE \`id\` = ${id} FOR UPDATE`
      const current = await tx.stickerPack.findUnique({ where: { id }, select: { id: true, name: true, status: true, lifecycle: true, rejectionReason: true, reviewedAt: true, creatorId: true } })
      if (!current || current.lifecycle === 'DELETED') throw new Error('STICKER_PACK_NOT_FOUND')
      if (current.status === 'REJECTED' && action === 'approve') throw new Error('STICKER_REVIEW_CONFLICT_REJECT_WINS')
      if (current.status === (action === 'approve' ? 'APPROVED' : 'REJECTED')) throw new Error('STICKER_REVIEW_ALREADY_REVIEWED')
      if (current.status !== 'PENDING' && !(current.status === 'APPROVED' && action === 'reject')) throw new Error('STICKER_REVIEW_NOT_ALLOWED')
      const changed = await tx.stickerPack.updateMany({
        where: { id, status: current.status },
        data,
      })
      if (changed.count === 0) throw new Error('STICKER_PACK_NOT_PENDING')

      const review = await tx.stickerPack.findUnique({
        where: { id },
        select: {
          id: true,
          name: true,
          status: true,
          rejectionReason: true,
          reviewedAt: true,
          creatorId: true,
        },
      })
      if (!review) throw new Error('STICKER_PACK_NOT_FOUND')

      await tx.adminActionLog.create({ data: { adminId: guard.user!.id, targetUserId: review.creatorId,
        action: action === 'approve' ? 'STICKER_PACK_ADMIN_REVIEW_APPROVE' : 'STICKER_PACK_ADMIN_REVIEW_REJECT',
        detail: { packId: id, before: current.status, after: review.status, reason: rejectionReason },
      } })
      return review
    }, { timeout: 15_000, maxWait: 5_000 })
    const title = action === 'approve'
      ? `你的表情包《${updated.name}》已通过审核`
      : `你的表情包《${updated.name}》未通过审核`
    const content = action === 'approve'
      ? '已经上架表情商店，可在「我的表情包 → 我创建的表情包」查看详情。'
      : `原因：${updated.rejectionReason || '内容不符合规范'}`
    await safeNotificationWrite(
      () => createNotification({
        data: {
          recipientId: updated.creatorId,
          actorId: guard.user.id,
          type: 'ADMIN',
          title,
          content,
          link: getStickerPackReviewNotificationLink(updated.id, updated.status),
          key: `sticker-pack-review:${updated.id}:${updated.status.toLowerCase()}:${reviewedAt.getTime()}`,
        },
      }),
      { operation: 'sticker-pack-review', userId: updated.creatorId, notificationType: 'ADMIN' },
    )
    emitRealtime(updated.creatorId, 'notification')
    // 返回完整的 pack 给前端以刷新本地状态
    const pack = await prisma.stickerPack.findUnique({
      where: { id: updated.id },
      select: {
        id: true,
        name: true,
        description: true,
        coverUrl: true,
        type: true,
        status: true,
        rejectionReason: true,
        reviewedAt: true,
        createdAt: true,
        creator: { select: { id: true, nickname: true, uid: true } },
        stickers: {
          orderBy: { sort: 'asc' },
          select: { id: true, name: true, url: true, type: true, sort: true },
        },
      },
    })
    revalidatePath('/admin/stickers')
    revalidatePath('/profile/stickers')
    revalidatePath(`/profile/stickers/${updated.id}/edit`)
    return NextResponse.json({ pack: pack ? serializePack(pack) : null })
  } catch (error) {
    if (error instanceof Error && error.message === 'STICKER_REVIEW_CONFLICT_REJECT_WINS') {
      return NextResponse.json({ code: 'REVIEW_CONFLICT_REJECT_WINS', message: '该内容已被拒绝，无法再次通过' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'STICKER_REVIEW_ALREADY_REVIEWED') {
      return NextResponse.json({ code: 'ALREADY_REVIEWED', message: '该表情包已经处理，不能重复审核' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'STICKER_REVIEW_NOT_ALLOWED') {
      return NextResponse.json({ code: 'REVIEW_NOT_ALLOWED', message: '该表情包当前状态不允许执行该审核操作' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'STICKER_PACK_NOT_PENDING') {
      return NextResponse.json({ code: 'REVIEW_CONFLICT', message: '该表情包已被其他管理员处理，请刷新列表' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'STICKER_PACK_NOT_FOUND') {
      return NextResponse.json({ message: '表情包不存在' }, { status: 404 })
    }
    console.error('[admin.sticker.review]', error)
    return NextResponse.json({ message: '审核失败，请稍后重试' }, { status: 500 })
  }
}

function serializePack(p: {
  id: string
  name: string
  description: string | null
  coverUrl: string | null
  type: 'STATIC' | 'GIF'
  status: 'PENDING' | 'APPROVED' | 'REJECTED'
  rejectionReason: string | null
  reviewedAt: Date | null
  createdAt: Date
  creator: { id: string; nickname: string; uid: number }
  stickers: { id: string; name: string | null; url: string; type: 'STATIC' | 'GIF'; sort: number }[]
}) {
  return {
    id: p.id,
    name: p.name,
    description: p.description,
    coverUrl: toPublicMediaUrl(p.coverUrl),
    type: p.type,
    status: p.status,
    rejectionReason: p.rejectionReason,
    reviewedAt: p.reviewedAt ? p.reviewedAt.toISOString() : null,
    createdAt: p.createdAt.toISOString(),
    creator: p.creator,
    stickers: p.stickers.map((sticker) => ({ ...sticker, url: toPublicMediaUrl(sticker.url) || sticker.url })),
  }
}
