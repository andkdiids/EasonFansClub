import { directQuoteTarget } from '@/lib/direct-message-quote'

export type DirectMessageIdentity = {
  conversationId: string
  type: string
  content: string
  stickerId: string | null
  quoteMessageId?: string | null
  metadata?: unknown
}
/** A sender's key cannot be reused to reinterpret an earlier message in another conversation. */
export function sameDirectMessageAttempt(message: DirectMessageIdentity, attempt: DirectMessageIdentity) {
  const quote = (item: DirectMessageIdentity) => item.quoteMessageId ?? directQuoteTarget(item.metadata)
  return message.conversationId === attempt.conversationId && message.type === attempt.type
    && quote(message) === quote(attempt)
    && (attempt.type === 'TEXT' ? message.content === attempt.content
      : attempt.type === 'STICKER' && message.stickerId === attempt.stickerId)
}
