import { NextRequest, NextResponse } from 'next/server'
import { authCookieName, getSessionCookieDeletionOptions } from '@/lib/auth-cookie'
import { appendLegacyHostCookieDeletion } from '@/lib/auth-session-cookie'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { publicImageUrl } from '@/lib/images'
import { getAuthReadPrisma } from '@/lib/auth-read-prisma'
import { enforceApiRateLimit, rateLimitResponse } from '@/lib/security'
import { verifyWebAccountCredentials, webAccountProofFromLegacyCookie } from '@/lib/web-account-credentials'
import { getWebAccountAdminConfig,renewalFromAdminConfig } from '@/lib/web-account-admin-config'
import { mayRenewWebAccountSlot } from '@/lib/web-account-validity'
import { isWebAccountRuntimeEnabled,isWebAccountSessionSupported, webAccountStore as store } from '@/lib/web-account-runtime'
import { getLegacyAccountRequestActor, legacyAccountCookieValues } from '@/lib/web-account-ingress'
import { legacyAccountViewFromIssue, legacyCredentialDigest } from '@/lib/web-account-legacy-view'
import { revokeWebAccountSockets, revokeLegacyAccountSockets } from '@/lib/web-account-socket-fence'
import { deriveWebAccountEnrollmentHandle, digestWebAccountHandle,parseWebAccountViewGeneration } from '@/lib/web-account-session-fence'
import { sameOriginWebAccountMutation, webAccountCookieName, webAccountCookieOptions, webAccountFenceCookieName, webAccountFenceCookieOptions } from '@/lib/web-account-web-policy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }

const statusByCode: Record<string, number> = {
  DISABLED: 404, AUTH_REQUIRED: 401, REAUTH_REQUIRED: 401, INVALID_CREDENTIALS: 401, INVALID_ORIGIN: 403,
  INVALID_INPUT: 400, STALE_ACCOUNT_VIEW: 409, LIMIT_REACHED: 409, SLOT_NOT_AVAILABLE: 404,
  IDENTITY_UNAVAILABLE: 503,
}

function reply(code: string, data?: unknown) {
  const status = statusByCode[code] ?? 200
  return NextResponse.json({ ok: status < 400, code, ...(data === undefined ? {} : { data }) }, { status, headers: privateHeaders })
}

function normalizedId(value: unknown) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,80}$/i.test(value) ? value : null
}

async function boundedJson(request: NextRequest) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '') || !request.body) return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let source = ''
  try {
    while (true) {
      const read = await reader.read()
      if (read.done) break
      bytes += read.value.byteLength
      if (bytes > 8192) { await reader.cancel(); return null }
      source += decoder.decode(read.value, { stream: true })
    }
    const value: unknown = JSON.parse(source + decoder.decode())
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

function cookieHandle(request: NextRequest) {
  const tokens = request.cookies.getAll(webAccountCookieName)
  if (tokens.length === 0) return { handle: null, invalid: false }
  if (tokens.length !== 1 || !tokens[0].value) return { handle: null, invalid: true }
  return { handle: tokens[0].value, invalid: false }
}

async function validatedLegacyProof(request: NextRequest,configured?:{memberSeconds:number;adminSeconds:number}) {
  // Next's RequestCookies collapses same-name cookies into a Map, keeping
  // only the final value. Legacy Domain/Host cookies can coexist. Use the
  // very same raw parser as ingress, then accept only its pinned identity
  // AND exact session version; another valid cookie cannot replace that proof.
  const sessionCookies = legacyAccountCookieValues(request.headers.get('cookie') ?? undefined)
  const pinned = getLegacyAccountRequestActor()
  if (!pinned && sessionCookies.length !== 1) return null
  // A rolling JWT can retain its sessionVersion even if iat/exp differ.
  // Bind the exact credential selected by trusted Node ingress, not just
  // the session view. Never try another proof after its policy check fails.
  const cookie = pinned
    ? sessionCookies.slice(0, 3).find(token => legacyCredentialDigest(token) === pinned.credentialDigest)
    : sessionCookies[0]
  if (!cookie) return null
  return getAuthReadPrisma().$transaction(async (tx) => {
    const proof = await webAccountProofFromLegacyCookie(cookie, tx, configured)
    if (!proof) return null
    if (pinned) {
      const view = legacyAccountViewFromIssue(proof.userId, proof.authenticatedAt, proof.sessionNonce)
      if (!view || view.ownerId !== pinned.view.ownerId || view.sessionVersion !== pinned.view.sessionVersion || proof.userId !== pinned.user.id) return null
    }
    return proof
  })
}

// Minimal focus/resume probe. No saved-account metadata and no mutation.
export async function HEAD(request: NextRequest) {
  const result = (status: number) => new NextResponse(null, { status, headers: privateHeaders })
  if (!isWebAccountSessionSupported()) return result(404)
  const fetchSite = request.headers.get('sec-fetch-site')
  if (request.headers.has('authorization') || (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')) return result(403)
  const cookie = cookieHandle(request)
  if (cookie.invalid) return result(401)
  const container = request.headers.get('x-ecfc-account-container')
  const generation = request.headers.get('x-ecfc-account-generation')
  const legacyOwner = request.headers.get('x-ecfc-account-legacy-owner')
  try {
    if (cookie.handle) {
      if (legacyOwner !== null || !normalizedId(container) || parseWebAccountViewGeneration(generation) === null) return result(409)
      const actor = await store.resolve(cookie.handle)
      if (!actor) return result(401)
      return actor.containerId === container && actor.generation === parseWebAccountViewGeneration(generation) ? result(204) : result(409)
    }
    if (container !== null || generation !== null || !normalizedId(legacyOwner)) return result(409)
    const legacyVersion=request.headers.get('x-ecfc-account-legacy-session')
    if(legacyVersion!==null){
      const pinned=getLegacyAccountRequestActor()
      return pinned&&pinned.user.id===legacyOwner&&pinned.view.sessionVersion===legacyVersion?result(204):result(409)
    }
    const proof = await validatedLegacyProof(request)
    if (!proof) return result(401)
    return proof.userId === legacyOwner ? result(204) : result(409)
  } catch { return result(503) }
}
export async function GET(request: NextRequest) {
  if (!isWebAccountSessionSupported()) return reply('DISABLED')
  const fetchSite = request.headers.get('sec-fetch-site')
  if (request.headers.has('authorization') || (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none')) return reply('INVALID_ORIGIN')
  const cookie = cookieHandle(request)
  if (cookie.invalid) return reply('AUTH_REQUIRED')
  const assertedContainer = request.headers.get('x-ecfc-account-container')
  const assertedGeneration = request.headers.get('x-ecfc-account-generation')
  try {
    const {config:policy}=await getWebAccountAdminConfig()
    const canAdd=isWebAccountRuntimeEnabled()&&policy.enabled
    if (!cookie.handle) {
      if(!canAdd)return reply('DISABLED')
      if (assertedContainer !== null || assertedGeneration !== null) return reply('STALE_ACCOUNT_VIEW')
      const proof = await validatedLegacyProof(request,policy)
      return proof ? reply('NOT_ENROLLED', { maxSlots: policy.maxSlots, ownerId: proof.userId }) : reply('REAUTH_REQUIRED')
    }
    // Account metadata is private. An old page may not inspect a replacement
    // container or view merely because its browser now has a different cookie.
    if (!normalizedId(assertedContainer) || parseWebAccountViewGeneration(assertedGeneration) === null) return reply('STALE_ACCOUNT_VIEW')
    const state = await store.list(cookie.handle)
    if (!state) return reply('AUTH_REQUIRED')
    const { container, slots } = state
    if (assertedContainer !== container.id || parseWebAccountViewGeneration(assertedGeneration) !== container.generation) return reply('STALE_ACCOUNT_VIEW')
    const now = new Date()
    const accounts = slots.map(({ user, id, isValid, lastUsedAt, expiryReason }) => {
      const frame = user.EquippedAvatarFrame
      const woreFrame = frame && frame.userId === user.id && frame.status === 'ACTIVE'
        && frame.AvatarFrame.status === 'ACTIVE' && (!frame.expiresAt || frame.expiresAt > now) ? frame.AvatarFrame : null
      return {
        slotId: id, uid: user.uid, nickname: getPublicUserDisplayName(user), avatarUrl: publicImageUrl(user.Profile?.avatarUrl),
        frame: woreFrame ? {
          frameId: woreFrame.id, name: woreFrame.name, imageUrl: publicImageUrl(woreFrame.imageUrl),
          avatarScale: woreFrame.avatarScale, avatarOffsetX: woreFrame.avatarOffsetX,
          avatarOffsetY: woreFrame.avatarOffsetY, frameScale: woreFrame.frameScale,
        } : null,
        current: id === container.activeSlotId, status: isValid ? 'VALID' : 'EXPIRED',
        ...(!isValid && expiryReason ? { expiryReason } : {}),
        lastUsedAt: lastUsedAt.toISOString(),
      }
    })
    return reply('OK', { view: { containerId: container.id, generation: String(container.generation) }, accounts, maxSlots: policy.maxSlots,canAdd })
  } catch (error) {
    console.warn('[web-account.list]', { name: error instanceof Error ? error.name : 'Unknown' })
    return reply('IDENTITY_UNAVAILABLE')
  }
}

export async function POST(request: NextRequest) {
  if (!isWebAccountSessionSupported()) return reply('DISABLED')
  if (!sameOriginWebAccountMutation(request, process.env.NODE_ENV !== 'production')) return reply('INVALID_ORIGIN')
  try {
    const limit = await enforceApiRateLimit(request, null, { endpoint: '/api/auth/web-accounts', ip: { limit: 30, windowSeconds: 60 } })
    if (limit) {
      limit.headers.set('Cache-Control', privateHeaders['Cache-Control'])
      return limit
    }
    const body = await boundedJson(request)
    if (!body) return reply('INVALID_INPUT')
    const {config:policy}=await getWebAccountAdminConfig()
    const canAdd=isWebAccountRuntimeEnabled()&&policy.enabled
    const cookie = cookieHandle(request)
    if (cookie.invalid) return reply('AUTH_REQUIRED')
    const handle = cookie.handle
    if (body.action === 'establish') {
      if(!canAdd)return reply('DISABLED')
      if (handle) return reply('STALE_ACCOUNT_VIEW')
      const expectedUserId = normalizedId(body.expectedUserId)
      if (!expectedUserId) return reply('STALE_ACCOUNT_VIEW')
      const login = await validatedLegacyProof(request,policy)
      if (!login) return reply('REAUTH_REQUIRED')
      if (login.userId !== expectedUserId) return reply('STALE_ACCOUNT_VIEW')
      const legacyActor=getLegacyAccountRequestActor()
      if(legacyActor){
        const originalView=legacyAccountViewFromIssue(login.userId,login.authenticatedAt,login.sessionNonce)
        if(!originalView||originalView.ownerId!==legacyActor.view.ownerId||originalView.sessionVersion!==legacyActor.view.sessionVersion)return reply('STALE_ACCOUNT_VIEW')
      }
      // Origin already passed sameOriginWebAccountMutation. Bind the one-time
      // enrollment to the exact site and original verified JWT issue time.
      const site = new URL(request.headers.get('origin') ?? request.headers.get('referer') ?? request.url).origin
      const stableHandle = deriveWebAccountEnrollmentHandle(login, site, process.env.JWT_SECRET)
      if(!stableHandle)return reply('IDENTITY_UNAVAILABLE')
      const renewal=renewalFromAdminConfig(policy)
      const result = await store.establish(login, renewal.retentionSeconds, stableHandle,renewal.browserSeconds)
      if (result.code !== 'ESTABLISHED') return reply(result.code)
      const originalView=legacyAccountViewFromIssue(login.userId,login.authenticatedAt,login.sessionNonce)
      if(originalView)revokeLegacyAccountSockets(originalView,site)
      const view = { containerId: result.actor.containerId, generation: String(result.actor.generation) }
      const response = reply(result.code, { view })
      response.cookies.set(webAccountCookieName, result.handle, webAccountCookieOptions(result.cookieExpiresAt))
      response.cookies.set(webAccountFenceCookieName,'1',webAccountFenceCookieOptions())
      response.cookies.set(authCookieName, '', getSessionCookieDeletionOptions(request))
      if (getSessionCookieDeletionOptions(request).domain) appendLegacyHostCookieDeletion(response, request)
      return response
    }
    if (!handle) return reply('AUTH_REQUIRED')
    const containerId = normalizedId(body.containerId)
    const generation = typeof body.generation === 'string' ? body.generation : null
    if (!containerId || parseWebAccountViewGeneration(generation) === null) return reply('STALE_ACCOUNT_VIEW')
    const view = { containerId, generation }
    const slotId = normalizedId(body.slotId)
    if(body.action==='renew'){
      const result=await store.renewActive(handle,view,renewalFromAdminConfig(policy),policy.renewEnabled?mayRenewWebAccountSlot:async()=>false)
      // Never emit a Set-Cookie for an asynchronous renewal. The browser's
      // bounded opaque pointer is stable; the authenticated slot is extended
      // transactionally on the server only.
      return reply(result.code)
    }
    if (body.action === 'switch') {
      if (!slotId || ['active', 'all'].includes(slotId)) return reply('INVALID_INPUT')
      const digest=digestWebAccountHandle(handle)
      if(!digest)return reply('AUTH_REQUIRED')
      const switchLimit=await enforceApiRateLimit(request,null,{endpoint:'/api/auth/web-accounts/switch',ip:{limit:30,windowSeconds:60},account:{key:digest,limit:policy.switchesPerMinute,windowSeconds:60}})
      if(switchLimit){switchLimit.headers.set('Cache-Control',privateHeaders['Cache-Control']);return switchLimit}
      const result = await store.switch(handle, view, slotId)
      if (result.code === 'SWITCHED') revokeWebAccountSockets(containerId, result.actor.generation)
      return result.code === 'SWITCHED' ? reply(result.code, { view: { containerId, generation: String(result.actor.generation) } }) : reply(result.code)
    }
    if (body.action === 'add' || body.action === 'reverify') {
      if(body.action==='add'&&!canAdd)return reply('DISABLED')
      if (body.action === 'reverify' && (!slotId || ['active', 'all'].includes(slotId))) return reply('INVALID_INPUT')
      const proof = await verifyWebAccountCredentials(request, body,body.action==='reverify',policy)
      if (proof.code === 'RATE_LIMITED') {
        const response = rateLimitResponse(proof.limit, '登入嘗試過於頻繁，請稍後再試')
        response.headers.set('Cache-Control', privateHeaders['Cache-Control'])
        return response
      }
      if (proof.code === 'INVALID_INPUT') return reply(proof.code, { errors: proof.errors, message: proof.message })
      if (proof.code !== 'VERIFIED') return reply(proof.code)
      const result = await store.addOrReverify(handle, view, proof.login, policy.maxSlots, body.action === 'reverify' ? slotId! : undefined,renewalFromAdminConfig(policy))
      if (result.code === 'SAVED') revokeWebAccountSockets(containerId, result.actor.generation)
      return result.code === 'SAVED' ? reply(result.code, { view: { containerId, generation: String(result.actor.generation) } }) : reply(result.code)
    }
    if (body.action === 'remove' || body.action === 'logout-active' || body.action === 'logout-all') {
      if (body.action === 'remove' && (!slotId || ['active', 'all'].includes(slotId))) return reply('INVALID_INPUT')
      if (body.action === 'logout-all' && body.confirmed !== true) return reply('INVALID_INPUT')
      const target = body.action === 'logout-all' ? 'all' : body.action === 'logout-active' ? 'active' : slotId!
      const result = await store.remove(handle, view, target)
      if (result.code === 'REMOVED') revokeWebAccountSockets(containerId, result.generation)
      else if (result.code === 'LOGGED_OUT') revokeWebAccountSockets(containerId)
      const response = result.code === 'REMOVED'
        ? reply(result.code, { view: { containerId, generation: String(result.generation) }, hasActiveAccount: Boolean(result.activeSlotId) })
        : reply(result.code)
      if (result.code === 'LOGGED_OUT') {
        response.cookies.set(webAccountCookieName, '', webAccountCookieOptions(new Date(0)))
        response.cookies.set(webAccountFenceCookieName,'1',webAccountFenceCookieOptions())
        response.cookies.set(authCookieName, '', getSessionCookieDeletionOptions(request))
        if (getSessionCookieDeletionOptions(request).domain) appendLegacyHostCookieDeletion(response, request)
      }
      return response
    }
    return reply('INVALID_INPUT')
  } catch (error) {
    console.warn('[web-account.manage]', { name: error instanceof Error ? error.name : 'Unknown' })
    return reply('IDENTITY_UNAVAILABLE')
  }
}
