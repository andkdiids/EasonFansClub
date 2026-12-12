import { NextResponse } from 'next/server'
import { directConversationReadMenuEnabled, markDirectConversationRead } from '@/lib/direct-conversation-read'
import { emitRealtime } from '@/lib/realtime'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0' }

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const denied = rejectInvalidRequestOrigin(request)
  if (denied) return denied
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/direct-conversations/read',
    user: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited
  const { conversationId } = await params
  const body = await request.json().catch(() => null)
  if (body?.intent === 'menu' && !directConversationReadMenuEnabled())
    return NextResponse.json({ message: '暂不可用' }, { status: 404, headers: privateHeaders })
  const messageId = typeof body?.messageId === 'string' ? body.messageId.trim() : ''
  if (!messageId || messageId.length > 191) return NextResponse.json({ message: '缺少已读消息位置' }, { status: 400, headers: privateHeaders })
  const result = await markDirectConversationRead(user.id, conversationId, messageId)
  if (!result.ok) return NextResponse.json({
    message: result.reason === 'CONVERSATION' ? '会话不存在或无权操作' : '消息不存在或不属于该会话',
  }, { status: 404, headers: privateHeaders })
  if (result.updated) emitRealtime(user.id, 'message', { conversationId })
  return NextResponse.json({
    readAt: result.readAt, readSequence: result.readSequence, unreadCount: result.unreadCount,
  }, { headers: privateHeaders })
}
