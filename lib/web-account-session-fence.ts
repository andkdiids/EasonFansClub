import { createHash, createHmac, randomBytes } from 'node:crypto'

const opaqueToken = /^[A-Za-z0-9_-]{43}$/

/** Only the HttpOnly browser cookie gets the raw, random container handle. */
export function createWebAccountHandle() {
  const handle = randomBytes(32).toString('base64url')
  return { handle, digest: digestWebAccountHandle(handle)! }
}
/** Stable, secret-derived one-time enrollment handle for one verified JWT
 * session on one exact app origin. Never accept this value from request JSON.
 * Unique handleDigest makes concurrent tabs converge without storing raw keys. */
export function deriveWebAccountEnrollmentHandle(proof:Readonly<{userId:string;authenticatedAt:Date;sessionNonce?:string}>,origin:string,secret:string|undefined){
  if(!secret||secret==='dev-secret-change-before-production'||secret.length<32||!proof.userId||!Number.isSafeInteger(proof.authenticatedAt.getTime()))return null
  let parsed:URL
  try{parsed=new URL(origin)}catch{return null}
  if(parsed.origin!==origin||!['https:','http:'].includes(parsed.protocol))return null
  if(proof.sessionNonce!==undefined&&!/^[a-f0-9-]{36}$/i.test(proof.sessionNonce))return null
  const identity=proof.sessionNonce===undefined?['ecfc:web-enrollment:v1',origin,proof.userId,proof.authenticatedAt.getTime()]:['ecfc:web-enrollment:v2',origin,proof.userId,proof.authenticatedAt.getTime(),proof.sessionNonce]
  return createHmac('sha256',secret).update(JSON.stringify(identity)).digest('base64url')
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
