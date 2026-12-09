import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { emitRealtime } from '@/lib/realtime'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0' }

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/direct-conversations/read',
    user: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited
  const { conversationId } = await params
  const messageId = String((await request.json().catch(() => null))?.messageId || '').trim()
  if (!messageId) return NextResponse.json({ message: '缺少已读消息位置' }, { status: 400, headers: privateHeaders })
  const participant = await prisma.conversationParticipant.findUnique({
    where: { conversationId_userId: { conversationId, userId: user.id } },
    select: { id: true, isDeleted: true, lastReadAt: true, clearedAt: true },
  })
  if (!participant || participant.isDeleted) return NextResponse.json({ message: '会话不存在或无权操作' }, { status: 404, headers: privateHeaders })

  const visibleMessage = await prisma.directMessage.findFirst({
    where: {
      id: messageId,
      conversationId,
      ...(participant.clearedAt ? { createdAt: { gt: participant.clearedAt } } : {}),
    },
    select: { createdAt: true },
  })
  if (!visibleMessage) return NextResponse.json({ message: '消息不存在或不属于该会话' }, { status: 404, headers: privateHeaders })

  const readAt = visibleMessage.createdAt
  const updated = await prisma.conversationParticipant.updateMany({
    where: { id: participant.id, userId: user.id, isDeleted: false, AND: [
      { OR: [{ clearedAt: null }, { clearedAt: { lt: readAt } }] },
      { OR: [{ lastReadAt: null }, { lastReadAt: { lt: readAt } }] },
    ] },
    data: { lastReadAt: readAt },
  })
  const latest = await prisma.conversationParticipant.findUnique({ where: { id: participant.id }, select: { lastReadAt: true, isDeleted: true } })
  if (!latest || latest.isDeleted) return NextResponse.json({ message: '会话不存在或无权操作' }, { status: 404, headers: privateHeaders })
  if (updated.count) emitRealtime(user.id, 'message', { conversationId })
  return NextResponse.json({ readAt: latest.lastReadAt }, { headers: privateHeaders })
}
