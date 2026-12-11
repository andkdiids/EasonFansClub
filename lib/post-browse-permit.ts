import { createHmac, timingSafeEqual } from 'node:crypto'

const TTL_MS = 30 * 60 * 1000

function signature(secret: string, userId: string, postId: string, issuedAt: number) {
  return createHmac('sha256', secret).update(JSON.stringify(['post-footprint-v1', userId, postId, issuedAt])).digest('hex')
}

function browseSecret() {
  return process.env.AUTH_SECRET || process.env.JWT_SECRET
}

export function createPostBrowsePermit(userId: string, postId: string, now = Date.now()) {
  const secret = browseSecret()
  if (!secret) return undefined
  return now + '.' + signature(secret, userId, postId, now)
}

export function verifyPostBrowsePermit(value: string | null, userId: string, postId: string, now = Date.now()) {
  const secret = browseSecret()
  if (!secret || !value || !/^\d{13}\.[a-f\d]{64}$/.test(value)) return false
  const issuedAt = Number(value.slice(0, 13))
  if (issuedAt > now || now - issuedAt >= TTL_MS) return false
  const provided = Buffer.from(value.slice(14), 'hex')
  return timingSafeEqual(provided, Buffer.from(signature(secret, userId, postId, issuedAt), 'hex'))
}
