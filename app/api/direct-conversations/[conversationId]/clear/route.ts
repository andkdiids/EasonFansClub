import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth'
import { clearDirectConversation } from '@/lib/direct-conversation-read'
import { emitRealtime } from '@/lib/realtime'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, unauthenticatedResponse } from '@/lib/security'

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0' }

export async function POST(request: Request, { params }: { params: Promise<{ conversationId: string }> }) {
  const denied = rejectInvalidRequestOrigin(request)
  if (denied) return denied
  const user = await getCurrentUser()
  if (!user) return unauthenticatedResponse('请先登录', privateHeaders)
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/direct-conversations/clear',
    user: { limit: 30, windowSeconds: 60 },
  })
  if (limited) return limited
  const { conversationId } = await params
  const result = await clearDirectConversation(user.id, conversationId)
  if (!result) return NextResponse.json({ message: '会话不存在或无权操作' }, { status: 404, headers: privateHeaders })

  // Clearing history is a private view operation, not a peer notification.
  emitRealtime(user.id, 'message', { conversationId })
  return NextResponse.json({ ok: true, ...result }, { headers: privateHeaders })
}
