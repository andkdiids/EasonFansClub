import type { Prisma } from '@prisma/client'
import { verifySessionToken } from './auth'
import { authenticateLoginCredentials, consumeLoginRateLimit, parseLoginCredentials, recordLoginSecurityEvent } from './auth-credentials'
import { isCurrentWebAccountProof, webAccountCredentialLifetime } from './web-account-validity'
import { prisma } from './prisma'
import { sameOriginWebAccountMutation, webAccountPolicy } from './web-account-web-policy'

/** Share the original login risk buckets and parser. Never return password or account fields. */
export async function verifyWebAccountCredentials(request: Request, body: unknown,existing=false,configured?:{memberSeconds:number;adminSeconds:number}) {
  const policy = webAccountPolicy()
  if (!policy.enabled&&!existing) return { code: 'DISABLED' as const }
  if (!sameOriginWebAccountMutation(request, process.env.NODE_ENV !== 'production')) return { code: 'INVALID_ORIGIN' as const }
  const parsed = parseLoginCredentials(body)
  if (!parsed.ok) return { code: 'INVALID_INPUT' as const, errors: parsed.errors, message: parsed.message }
  const limit = await consumeLoginRateLimit(request, parsed.credentials)
  if (limit.limited) return { code: 'RATE_LIMITED' as const, limit }
  const authenticatedAt = new Date()
  const checked = await authenticateLoginCredentials(parsed.credentials, {
    onFailure: (userId, reason) => recordLoginSecurityEvent(userId, request, reason),
  })
  if (!checked.ok) return { code: 'INVALID_CREDENTIALS' as const }
  const lifetimeSeconds=await webAccountCredentialLifetime(prisma,checked.user.id,configured)
  if(lifetimeSeconds===null)return {code:'INVALID_CREDENTIALS' as const}
  return {
    code: 'VERIFIED' as const,
    login: { userId: checked.user.id, authenticatedAt, expiresAt: new Date(authenticatedAt.getTime() + lifetimeSeconds * 1000) },
  }
}

/** Called with a freshly validated legacy cookie, never a body value or an inactive saved slot. */
export async function webAccountProofFromLegacyCookie(cookieValue: string, tx: Prisma.TransactionClient,configured?:{memberSeconds:number;adminSeconds:number}) {
  const policy = webAccountPolicy()
  if (!policy.enabled) return null
  const decoded = await verifySessionToken(cookieValue)
  if (!decoded) return null
  const { exp } = decoded as typeof decoded & { exp?: number }
  const issued = decoded.sessionIssuedAtMs ?? (typeof decoded.iat === 'number' ? decoded.iat * 1000 : Number.NaN)
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(exp) || issued <= 0 || typeof exp !== 'number' || exp * 1000 <= Date.now()) return null
  const age=await webAccountCredentialLifetime(tx,decoded.id,configured)
  if(age===null)return null
  const authenticatedAt = new Date(issued)
  const expiry = Math.min(exp * 1000, issued + age * 1000)
  if (expiry <= Date.now() || !(await isCurrentWebAccountProof(tx, { userId: decoded.id, authenticatedAt }))) return null
  return { userId: decoded.id, authenticatedAt, expiresAt: new Date(expiry),sessionNonce:decoded.sessionNonce }
}
