export type DirectMessageIdentity = { conversationId: string; type: string; content: string; stickerId: string | null }
/** A sender's key cannot be reused to reinterpret an earlier message in another conversation. */
export function sameDirectMessageAttempt(message: DirectMessageIdentity, attempt: DirectMessageIdentity) {
  return message.conversationId === attempt.conversationId && message.type === attempt.type
    && (attempt.type === 'TEXT' ? message.content === attempt.content
      : attempt.type === 'STICKER' && message.stickerId === attempt.stickerId)
}
