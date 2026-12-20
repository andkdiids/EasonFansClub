import { createHash, randomBytes } from 'node:crypto'

const opaqueToken = /^[A-Za-z0-9_-]{43}$/

/** Only the HttpOnly browser cookie gets the raw, random container handle. */
export function createWebAccountHandle() {
  const handle = randomBytes(32).toString('base64url')
  return { handle, digest: digestWebAccountHandle(handle)! }
}
export function digestWebAccountHandle(handle?: string | null) {
  return typeof handle === 'string' && opaqueToken.test(handle)
    ? createHash('sha256').update('ecfc:web-account-container:v1:').update(handle).digest('hex')
    : null
}

export type WebAccountIdentitySnapshot = {
  containerId: string
  slotId: string
  generation: number
}

// The version is a stale-view precondition, not a credential. Membership and
// credential freshness must come from the durable server-side container.
export function parseWebAccountViewGeneration(value?: string | null) {
  if (typeof value !== 'string' || !/^[1-9][0-9]{0,9}$/.test(value)) return null
  const parsed = Number(value)
  return parsed <= 2_147_483_647 ? parsed : null
}

export function approveWebAccountWrite(verifiedActiveSlot: WebAccountIdentitySnapshot | null, assertedGeneration?: string | null) {
  if (!verifiedActiveSlot) return { code: 'AUTH_REQUIRED' as const }
  if (parseWebAccountViewGeneration(assertedGeneration) !== verifiedActiveSlot.generation) {
    return { code: 'STALE_ACCOUNT_VIEW' as const }
  }
  return { code: 'ADMITTED' as const, actor: { ...verifiedActiveSlot } }
}
