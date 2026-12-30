import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { revalidatePath } from 'next/cache'

import { prisma } from '@/lib/prisma'
import { lockStickerPack } from '@/lib/sticker-pack-access'
import { emitRealtimeMany } from '@/lib/realtime'
import { requireRequestUser, rejectInvalidRequestOrigin } from '@/lib/security'
import { safeNotificationWrite } from '@/lib/notification-transaction'
import { createManyNotifications } from '@/lib/notification-write'
import { buildReviewCenterUrl } from '@/lib/review-center'

export const dynamic = 'force-dynamic'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ packId: string }> },
) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const { packId } = await params
  if (!packId) return NextResponse.json({ message: '缺少合集标识' }, { status: 400 })

  const pack = await prisma.stickerPack.findUnique({
    where: { id: packId },
    select: { id: true, name: true, creatorId: true, status: true, lifecycle: true, isOfficial: true },
  })
  if (!pack || pack.lifecycle === 'DELETED') return NextResponse.json({ message: '表情包不存在' }, { status: 404 })
  if (pack.creatorId !== guard.user.id) return NextResponse.json({ message: '无权提交该表情包' }, { status: 403 })
  if (pack.isOfficial) return NextResponse.json({ message: '官方表情包不能通过用户审核流程提交' }, { status: 403 })
  if (pack.status === 'PENDING') return NextResponse.json({ message: '该表情包已经在审核中' }, { status: 409 })
  if (pack.status !== 'REJECTED') return NextResponse.json({ message: '只有被退回的表情包可以重新提交审核' }, { status: 403 })

  try {
    let administratorIds: string[] = []
    await prisma.$transaction(async (tx) => {
      if (!(await lockStickerPack(tx, packId))) throw new Error('STICKER_PACK_NOT_REJECTED')
      const current = await tx.stickerPack.findFirst({
        where: { id: packId, creatorId: guard.user.id, status: 'REJECTED', lifecycle: { not: 'DELETED' }, isOfficial: false },
        select: { id: true, name: true, creatorId: true },
      })
      if (!current) throw new Error('STICKER_PACK_NOT_REJECTED')

      const stickerCount = await tx.sticker.count({ where: { packId } })
      if (stickerCount < 6) throw new Error('STICKER_PACK_TOO_FEW')
      if (stickerCount > 60) throw new Error('STICKER_PACK_TOO_MANY')

      const updated = await tx.stickerPack.updateMany({
        where: { id: packId, creatorId: guard.user.id, status: 'REJECTED', lifecycle: { not: 'DELETED' }, isOfficial: false },
        // Keep rejectionReason as the latest review feedback history. The
        // client only renders it while status is REJECTED.
        data: { status: 'PENDING', reviewedAt: null },
      })
      if (updated.count === 0) throw new Error('STICKER_PACK_NOT_REJECTED')
    }, { timeout: 15_000, maxWait: 5_000 })

    await safeNotificationWrite(
      async () => {
        const administrators = await prisma.user.findMany({
          where: {
            role: { in: ['ADMIN', 'SUPER_ADMIN'] },
            status: 'ACTIVE',
            isDeleted: false,
            OR: [
              { role: 'SUPER_ADMIN' },
              { AdminPermission: { some: { permissionKey: 'sticker_manage', enabled: true } } },
            ],
          },
          select: { id: true },
        })
        administratorIds = administrators.map((administrator) => administrator.id)
        if (!administrators.length) return
        await createManyNotifications({
          data: administrators.map((administrator) => ({
            recipientId: administrator.id,
            actorId: guard.user.id,
            type: 'REVIEW' as const,
            title: '表情包重新提交审核',
            content: `用户重新提交了表情包《${pack.name}》，请前往审核中心处理。`,
            link: buildReviewCenterUrl('STICKER', packId),
            key: `sticker-pack-resubmit:${packId}:${randomUUID()}`,
          })),
          skipDuplicates: true,
        })
      },
      { operation: 'sticker-pack-resubmit', userId: guard.user.id, notificationType: 'REVIEW' },
    )

    emitRealtimeMany(administratorIds, 'notification')
    revalidatePath('/profile/stickers')
    revalidatePath(`/profile/stickers/${packId}/edit`)
    revalidatePath('/admin/stickers')
    return NextResponse.json({ success: true, packId, status: 'PENDING' })
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === 'STICKER_PACK_TOO_FEW') {
        return NextResponse.json({ message: '一个表情包合集至少需要 6 张表情，请补充后再提交审核' }, { status: 400 })
      }
      if (error.message === 'STICKER_PACK_TOO_MANY') {
        return NextResponse.json({ message: '一个表情包合集最多 60 张表情' }, { status: 400 })
      }
      if (error.message === 'STICKER_PACK_NOT_REJECTED') {
        return NextResponse.json({ message: '表情包状态已变化，请刷新后重试' }, { status: 409 })
      }
    }
    console.error('[sticker.pack.resubmit]', error)
    return NextResponse.json({ message: '重新提交失败，请稍后重试' }, { status: 500 })
  }
}
