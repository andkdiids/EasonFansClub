import { createHash } from 'node:crypto'

/** Optional native retry identity, using the existing comment primary key. */
export function socialSubmissionId(key: string | null, userId: string, postId: string) {
  if (key === null) return undefined
  if (!/^[a-zA-Z0-9_-]{8,128}$/.test(key)) throw new Error('SOCIAL_SUBMISSION_KEY_INVALID')
  return 'sad_' + createHash('sha256').update(JSON.stringify([userId, postId, key])).digest('hex').slice(0, 48)
}
