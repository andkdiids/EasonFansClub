import type { Prisma } from '@prisma/client'
import { verifySessionToken } from './auth'
import { hasPasswordInvalidation } from './auth-password-invalidation'
import { authenticateLoginCredentials, consumeLoginRateLimit, parseLoginCredentials, recordLoginSecurityEvent } from './auth-credentials'
import { isCompleteActiveUser } from './users'
import { sameOriginWebAccountMutation, webAccountPolicy } from './web-account-web-policy'

const isAdmin = (role: string) => role === 'ADMIN' || role === 'SUPER_ADMIN'

export async function isCurrentWebAccountProof(
  tx: Prisma.TransactionClient,
  authentication: { userId: string; authenticatedAt: Date },
) {
  const time = authentication.authenticatedAt.getTime()
  if (!Number.isFinite(time) || time > Date.now()) return false
  const account = await tx.user.findUnique({
    where: { id: authentication.userId },
    select: { uid: true, status: true, isDeleted: true, Profile: { select: { userId: true } } },
  })
  return Boolean(account && isCompleteActiveUser(account) && !(await hasPasswordInvalidation(tx, authentication.userId, time, true)))
}

/** Share the original login risk buckets and parser. Never return password or account fields. */
export async function verifyWebAccountCredentials(request: Request, body: unknown) {
  const policy = webAccountPolicy()
  if (!policy.enabled) return { code: 'DISABLED' as const }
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
  const lifetimeSeconds = isAdmin(checked.user.role) ? policy.adminSeconds : policy.memberSeconds
  return {
    code: 'VERIFIED' as const,
    login: { userId: checked.user.id, authenticatedAt, expiresAt: new Date(authenticatedAt.getTime() + lifetimeSeconds * 1000) },
  }
}

/** Called with a freshly validated legacy cookie, never a body value or an inactive saved slot. */
export async function webAccountProofFromLegacyCookie(cookieValue: string, tx: Prisma.TransactionClient) {
  const policy = webAccountPolicy()
  if (!policy.enabled) return null
  const decoded = await verifySessionToken(cookieValue)
  if (!decoded) return null
  const { exp } = decoded as typeof decoded & { exp?: number }
  const issued = decoded.sessionIssuedAtMs ?? (typeof decoded.iat === 'number' ? decoded.iat * 1000 : Number.NaN)
  if (!Number.isSafeInteger(issued) || !Number.isSafeInteger(exp) || issued <= 0 || typeof exp !== 'number' || exp * 1000 <= Date.now()) return null
  const account = await tx.user.findUnique({ where: { id: decoded.id }, select: { role: true } })
  if (!account) return null
  const authenticatedAt = new Date(issued)
  const age = isAdmin(account.role) ? policy.adminSeconds : policy.memberSeconds
  const expiry = Math.min(exp * 1000, issued + age * 1000)
  if (expiry <= Date.now() || !(await isCurrentWebAccountProof(tx, { userId: decoded.id, authenticatedAt }))) return null
  return { userId: decoded.id, authenticatedAt, expiresAt: new Date(expiry) }
}
