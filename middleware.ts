import { SignJWT, jwtVerify, errors as joseErrors, type JWTPayload } from 'jose'
import { NextResponse, type NextRequest } from 'next/server'
import { authCookieName, getSessionCookieOptions, SESSION_MAX_AGE_SECONDS } from '@/lib/auth-cookie'
import { buildPublicAbsoluteUrl, getPublicOrigin, isLocalHostname, safeInternalPath } from '@/lib/url-safety'
import { isCrossSiteRequest, isStateChangingMethod } from '@/lib/csrf'
import { builtinDecorationAssets, siteDecorationEndpoint } from '@/lib/site-decoration'
import { webAccountCookieName, webAccountPolicy } from '@/lib/web-account-web-policy'
import { verifyWebAccountEdgeAdmission, webAccountAdmissionHeader } from '@/lib/web-account-edge-admission'
const noStoreValue = 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0'
const immutableCacheValue = 'public, max-age=31536000, immutable'
const publicFontCacheValue = 'public, max-age=3600, must-revalidate'
const publicDecorationAssets = new Set<string>(Object.values(builtinDecorationAssets))
const cacheablePublicFonts = new Set([
  '/fonts/museum-signature-brand.woff2',
  '/fonts/museum-signature-name.woff2',
  '/fonts/SourceHanSerifSC-SemiBold.ttf',
])
const jwtSecret = new TextEncoder().encode(process.env.JWT_SECRET || 'dev-secret-change-before-production')

// 滚动续期：JWT 剩余有效期不足该阈值时重签 cookie（仍沿用 30 天有效期）。
// 用户持续活跃（长时间停留在想听/听听等 SPA 页面持续请求）不会因固定过期掉登录。
const ROLLING_RENEW_BEFORE_MS = 15 * 24 * 60 * 60 * 1000

const publicExactPaths = new Set([
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/user-agreement',
  '/favicon.ico',
  '/icon.png',
  '/apple-icon.png',
  '/robots.txt',
  '/manifest.webmanifest',
  '/app/android',
  '/d89ed4255676640e037130589550e237.txt',
  '/clinic',
  '/salon',
  '/activities',
  '/shun-master',
  '/api/clinic',
  '/api/app/version',
  '/api/app/download/android',
  '/api/mobile/home-hero',
  '/api/mobile/config',
  '/api/salon/posts',
  '/api/salon/options',
  '/api/share/wechat-logo-v2.png',
])

const immutablePublicExactPaths = new Set([
  '/api/share/wechat-logo-v2.png',
])

const publicPathPrefixes = [
  '/api/auth/',
  '/api/mobile/auth/',
  '/api/mobile/beta/',
  '/api/health/',
  '/_next/',
  '/easmusic/',
  '/images/',
  '/text-covers/v1/',
  '/text-covers/v2/',
  '/fonts/',
  '/uploads/',
  '/icons/',
  '/clinic/',
  '/api/clinic/',
]

// These endpoints perform their own gateway, ticket, and database checks.
// They must bypass the generic browser-session middleware because the media
// gateway deliberately does not forward the user's Cookie to the origin.
const guessSongMediaGatewayPaths = new Set([
  '/api/internal/media/guess-song/authorize',
  '/api/internal/media/guess-song/origin',
])

const immutablePublicPathPrefixes = [
  '/easmusic/',
  '/images/cassette/',
  '/text-covers/v1/',
  '/text-covers/v2/',
]

type VerifiedSession = {
  id: string
  role: string | null
  needsRollingRenew: boolean
  token: string
}

async function renewSessionCookie(request: NextRequest, currentToken: string) {
  try {
    const { payload } = await jwtVerify(currentToken, jwtSecret, { algorithms: ['HS256'] })
    const token = await new SignJWT({ ...payload, sessionIssuedAtMs: typeof payload.sessionIssuedAtMs==='number'?payload.sessionIssuedAtMs:typeof payload.iat==='number'?payload.iat*1000:undefined } as JWTPayload)
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
      .sign(jwtSecret)
    return { token, options: getSessionCookieOptions(request) }
  } catch (error) {
    // Refresh is best-effort. Never clear the old cookie here: a concurrent
    // request may still be using it, and a refresh failure is not proof that
    // the existing session is invalid.
    console.warn('[AUTH_SESSION_RENEWAL]', JSON.stringify({
      reason: 'RENEWAL_FAILED',
      path: request.nextUrl.pathname,
      method: request.method,
      hostname: request.nextUrl.hostname,
      errorName: error instanceof Error ? error.name : 'unknown',
      at: new Date().toISOString(),
    }))
    return null
  }
}

function withNoStoreHeaders(response: NextResponse) {
  response.headers.set('Cache-Control', noStoreValue)
  response.headers.set('CDN-Cache-Control', 'no-store')
  response.headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
  return response
}

function withImmutableCacheHeaders(response: NextResponse) {
  response.headers.set('Cache-Control', immutableCacheValue)
  response.headers.set('CDN-Cache-Control', immutableCacheValue)
  response.headers.set('Cloudflare-CDN-Cache-Control', immutableCacheValue)
  return response
}

function normalizeHost(value: string) {
  const host = value.trim().toLowerCase()
  if (host.startsWith('[')) return host.slice(1, host.indexOf(']'))
  return host.replace(/:\d+$/, '')
}

function isPublicPath(pathname: string) {
  if (publicExactPaths.has(pathname)) return true
  if (pathname === '/api/auth') return true
  // 头像框公开展示参数只包含装饰层所需的展示字段（不含发放记录/来源/有效期），
  // 供未登录访客在公开页面同样看到头像框，因此不需要会话。
  if (pathname === '/api/avatar-frames/equipped') return true
  // The scheduled publication endpoint authenticates its non-browser caller with DAILY_JOB_SECRET.
  if (pathname === '/api/internal/daily-jobs/scheduled-post-publication') return true
  // The leaderboard reward settlement endpoint authenticates its cron caller with DAILY_JOB_SECRET.
  if (pathname === '/api/internal/daily-jobs/leaderboard-rewards') return true
  // Exact market job routes use constant-time DAILY_JOB_SECRET verification, not a user cookie.
  if (pathname === '/api/internal/daily-jobs/frame-creator-revenue' || pathname === '/api/internal/daily-jobs/frame-studio-maintenance') return true
  // The published activity's form schema contains no user submissions or
  // private data, so anonymous visitors may render the login-gated form UI.
  if (/^\/api\/activities\/[^/]+\/form$/.test(pathname)) return true
  if (/^\/api\/activities\/[^/]+\/v2$/.test(pathname)) return true
  if (/^\/api\/activities\/[^/]+\/v2\/(?:poll|test)$/.test(pathname)) return true
  if (publicPathPrefixes.some((prefix) => pathname.startsWith(prefix))) return true
  if (/^\/api\/(?:posts|activities)\/[^/]+\/share-card$/.test(pathname)) return true
  if (/^\/api\/salon\/posts\/[^/]+\/share-card$/.test(pathname)) return true
  if (/^\/api\/material-redemptions\/[^/]+\/share-card$/.test(pathname)) return true
  if (/^\/api\/material-redemptions\/(?!me$|reference-search$)[^/]+$/.test(pathname)) return true
  if (/^\/api\/salon\/media\/[^/]+\/original$/.test(pathname)) return true
  if (/^\/api\/salon\/posts\/[^/]+\/view$/.test(pathname)) return true
  // Public detail pages must be reachable by WeChat and other crawlers. The
  // nested create/edit/register routes remain protected by their page/API
  // guards because they do not match these exact one-segment detail paths.
  if (/^\/posts\/(?!new$)[^/]+$/.test(pathname)) return true
  if (/^\/salon\/[^/]+$/.test(pathname)) return true
  if (/^\/material-redemptions\/(?!me$)[^/]+$/.test(pathname)) return true
  if (/^\/api\/salon\/posts\/[^/]+\/comments$/.test(pathname)) return true
  if (/^\/api\/salon\/posts\/[^/]+$/.test(pathname)) return true
  return /^\/activities\/[^/]+$/.test(pathname)
}

function isImmutablePublicPath(pathname: string) {
  return immutablePublicExactPaths.has(pathname) || immutablePublicPathPrefixes.some((prefix) => pathname.startsWith(prefix))
}

function isMobileBearerBusinessRequest(request: NextRequest, pathname: string) {
  if (!/^Bearer\s+/i.test(request.headers.get('authorization') || '')) return false
  if (['GET', 'POST'].includes(request.method) && pathname === '/api/profile/view-history') return true
  // Owner-only privacy settings: exact methods, identity and CSRF remain in the handler.
  if (['GET', 'PATCH'].includes(request.method) && pathname === '/api/settings/privacy') return true
  if (request.method === 'GET' && pathname === '/api/studio/frame-revenue') return true
  // Voice handlers enforce the actual native session, owner and resource permissions.
  if (request.method === 'GET' && pathname === '/api/voice-comment/permission') return true
  if (['GET', 'HEAD'].includes(request.method) && /^\/api\/voice-comment\/audio\/[A-Za-z0-9_-]{1,100}$/.test(pathname)) return true
  if (request.method === 'POST' && (
    pathname === '/api/voice-comment/upload'
    || pathname === '/api/voice-comment/chameleon/event'
    || /^\/api\/voice-comment\/audio\/[A-Za-z0-9_-]{1,100}\/event$/.test(pathname)
    || /^\/api\/voice-comment\/report\/[A-Za-z0-9_-]{1,100}$/.test(pathname)
  )) return true
  // The delivery handler verifies the mobile session, campaign, rights and clip revision.
  if (request.method === 'POST' && pathname === '/api/angel-gift/cd-preview') return true
  if (['GET', 'HEAD'].includes(request.method) && /^\/api\/angel-gift\/cd-preview\/[A-Za-z0-9_-]{1,80}\/audio$/.test(pathname)) return true
  const socialId = '[a-zA-Z0-9_-]{1,191}'
  // Profile social endpoints independently verify the user and visibility.
  if (request.method === 'GET' && new RegExp(`^/api/users/${socialId}/(?:relationship|connections|followers|following)$`).test(pathname)) return true
  if (['POST', 'DELETE'].includes(request.method) && new RegExp(`^/api/users/${socialId}/follow$`).test(pathname)) return true
  if (request.method === 'PATCH' && new RegExp(`^/api/friends/${socialId}/remark$`).test(pathname)) return true
  // Exact creator upload/editor routes; request handlers retain owner and moderation checks.
  if (request.method === 'GET' && pathname === '/api/stickers/my') return true
  if (['GET','PATCH'].includes(request.method) && new RegExp(`^/api/stickers/my/${socialId}$`).test(pathname)) return true
  if (request.method === 'POST' && new RegExp(`^/api/stickers/my/${socialId}/(?:stickers|submit)$`).test(pathname)) return true
  if (request.method === 'POST' && pathname === '/api/stickers/upload-pack') return true
  if (request.method === 'DELETE' && new RegExp(`^/api/stickers/${socialId}$`).test(pathname) && !['/api/stickers/my','/api/stickers/store','/api/stickers/favorite','/api/stickers/center','/api/stickers/upload','/api/stickers/upload-pack','/api/stickers/report'].includes(pathname)) return true
  // Native post management shares the Web handlers' owner/moderator checks.
  if (request.method === 'GET' && new RegExp(`^/api/posts/${socialId}/edit$`).test(pathname)) return true
  if (['PATCH', 'DELETE'].includes(request.method) && new RegExp(`^/api/posts/${socialId}$`).test(pathname) && !['/api/posts/draft', '/api/posts/scheduled', '/api/posts/reference-search'].includes(pathname)) return true
  if (['POST', 'DELETE'].includes(request.method) && new RegExp(`^/api/posts/${socialId}/profile-pin$`).test(pathname)) return true
  if (request.method === 'PATCH' && new RegExp(`^/api/posts/${socialId}/profile-group$`).test(pathname)) return true
  if (request.method === 'POST' && pathname === '/api/profile/post-groups') return true
  // Salon handlers resolve the mobile session and retain owner/moderator checks.
  if (pathname === '/api/salon/posts' && ['GET', 'POST'].includes(request.method)) return true
  if (pathname === '/api/salon/posts/mine' && request.method === 'GET') return true
  if (request.method === 'GET' && new RegExp(`^/api/salon/posts/${socialId}(?:/comments)?$`).test(pathname)) return true
  if (request.method === 'GET' && new RegExp(`^/api/salon/media/${socialId}/original$`).test(pathname)) return true
  if (request.method === 'POST' && new RegExp(`^/api/salon/posts/${socialId}/(?:like|comments|view)$`).test(pathname)) return true
  if (['PATCH', 'DELETE'].includes(request.method) && new RegExp(`^/api/salon/posts/${socialId}$`).test(pathname) && pathname !== '/api/salon/posts/mine') return true
  if (request.method === 'DELETE' && new RegExp(`^/api/salon/comments/${socialId}$`).test(pathname)) return true
  // Strict Studio community routes; handlers independently resolve Bearer/Cookie identity.
  if (request.method === 'GET' && pathname === '/api/studio/gallery') return true
  if (request.method === 'GET' && new RegExp(`^/api/studio/projects/${socialId}/(?:public|interactions|share-card)$`).test(pathname)) return true
  if (request.method === 'GET' && /^\/api\/users\/\d{1,5}\/studio-works$/.test(pathname)) return true
  if (['POST','DELETE'].includes(request.method) && new RegExp(`^/api/studio/projects/${socialId}/(?:like|favorite)$`).test(pathname)) return true
  if (request.method === 'POST' && new RegExp(`^/api/studio/projects/${socialId}/(?:publish|download)$`).test(pathname)) return true
  if (request.method === 'DELETE' && new RegExp(`^/api/studio/projects/${socialId}$`).test(pathname)) return true
  if (request.method === 'POST' && pathname === '/api/uploads/studio-physical-cover') return true
  if (pathname === '/api/studio/projects' && ['GET','POST'].includes(request.method)) return true
  if (request.method === 'GET' && new RegExp(`^/api/studio/projects/${socialId}(?:/thumbnail)?$`).test(pathname)) return true
  if (request.method === 'POST' && ['/api/studio/avatar-frame/projects','/api/studio/avatar-frame/submit','/api/studio/avatar-frame/optimize','/api/studio/frame-assets'].includes(pathname)) return true
  if (request.method === 'GET' && new RegExp(`^/api/studio/frame-assets/${socialId}$`).test(pathname)) return true
  // Exact avatar-frame user endpoints; their handlers independently authenticate the mobile session.
  if (request.method === 'GET' && (pathname === '/api/avatar-frames' || pathname === '/api/avatar-frames/offers' || pathname === '/api/market/avatar-frames')) return true
  if (['POST', 'DELETE'].includes(request.method) && pathname === '/api/avatar-frames/equip') return true
  if (request.method === 'POST' && new RegExp(`^/api/avatar-frames/${socialId}/claim$`).test(pathname)) return true
  if (request.method === 'GET' && new RegExp(`^/api/market/avatar-frames/${socialId}$`).test(pathname)) return true
  if (request.method === 'POST' && new RegExp(`^/api/market/avatar-frames/${socialId}/purchase$`).test(pathname)) return true
  if (request.method === 'GET' && /^\/api\/market\/avatar-frames\/purchases\/[A-Za-z0-9_-]{8,100}$/.test(pathname)) return true
  if (request.method === 'GET' && new RegExp(`^/api/anywhere-door(?:/${socialId}(?:/comments)?)?$`).test(pathname)) return true
  if (request.method === 'POST' && new RegExp(`^/api/anywhere-door/${socialId}/(?:like|comments)$`).test(pathname)) return true
  if (request.method === 'DELETE' && new RegExp(`^/api/anywhere-door/comments/${socialId}$`).test(pathname)) return true
  if (['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method) &&
    /^\/api\/clinic(?:\/(?:records|me|reports|daily-report|[a-z0-9]{1,40}(?:\/(?:aspirin|consultations))?|consultations\/[a-z0-9]{1,40}(?:\/(?:aspirin|mouthpiece))?))?$/.test(pathname)) return true
  if (pathname === '/api/redemption-codes/packets' && ['GET', 'POST'].includes(request.method)) return true
  if (pathname === '/api/media/live-photo' && ['GET', 'POST'].includes(request.method)) return true
  // Only the existing owner-scoped upload-session endpoint is admitted.
  if (pathname === '/api/media/post-video/upload' && ['GET', 'POST'].includes(request.method)) return true
  if (request.method === 'GET' && /^\/api\/media\/post-video\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/(?:cover|video)$/.test(pathname)) return true
  if (/^\/api\/media\/live-photo\/[a-zA-Z0-9_-]{8,64}$/.test(pathname) && ['GET', 'DELETE'].includes(request.method)) return true
  if (/^\/api\/media\/live-photo\/[a-zA-Z0-9_-]{8,64}\/cancel$/.test(pathname) && request.method === 'POST') return true
  if (request.method === 'GET' && /^\/api\/shun-master\/(?:status|config|records|items|item-history|target-friends)$/.test(pathname)) return true
  if (request.method === 'GET' && /^\/api\/shun-master\/(?:letter|capture-letter)\/[a-z0-9]{1,40}$/.test(pathname)) return true
  if (request.method === 'POST' && /^\/api\/shun-master\/(?:attempt|extra-attempt|gift|pending-item|capture\/[a-z0-9]{1,40}\/(?:start|guess|retry-item|revenge-item))$/.test(pathname)) return true
  if (request.method === 'POST' && /^\/api\/shun-master\/round\/[a-z0-9]{1,40}\/(?:notify|letter|captured|capture-letter)$/.test(pathname)) return true
  // Admin handlers perform the same server-side role and permission checks
  // through requireAdmin/requireSuperAdmin. This only lets authenticated
  // native requests reach those handlers without a browser Cookie.
  if (/^\/api\/admin(?:\/|$)/.test(pathname) && ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return true
  // V2 route handlers authenticate each user/admin action again; this only
  // lets the established Mobile bearer session reach the shared business API.
  if (['GET', 'POST', 'PATCH'].includes(request.method) && /^\/api\/(?:admin\/)?activities\/[^/]+\/v2(?:\/.*)?$/.test(pathname)) return true
  if (request.method === 'GET') {
    return pathname === '/api/admin/cantonese/review'
      || pathname === '/api/angel-gift'
      || pathname === '/api/angel-gift/history'
      || pathname === '/api/angel-gift/ranking'
      || pathname === '/api/home'
      || pathname === '/api/today'
      || pathname === '/api/activities'
      || pathname === '/api/activities/me/registrations'
      || /^\/api\/activities\/[^/]+$/.test(pathname)
      || /^\/api\/activities\/[^/]+\/(?:form|my-form-submissions)$/.test(pathname)
      || pathname === '/api/stickers/store'
      || /^\/api\/stickers\/store\/[^/]+$/.test(pathname)
      || pathname === '/api/stickers/center'
      || pathname === '/api/activities/me/topic-participations'
      || /^\/api\/topic-activity-form-submissions\/[^/]+$/.test(pathname)
      || /^\/api\/activities\/[^/]+\/form-submissions\/[^/]+\/replies\/[^/]+\/assets\/[^/]+\/original$/.test(pathname)
      || /^\/api\/activities\/[^/]+\/form-submissions\/[^/]+\/assets\/[^/]+\/original$/.test(pathname)
      || /^\/api\/activities\/[^/]+\/assets\/[^/]+\/preview$/.test(pathname)
      || /^\/api\/admin\/activities\/[^/]+\/form-submissions$/.test(pathname)
      || pathname === '/api/admin/cantonese/courses'
      || pathname === '/api/learning/cantonese/course'
      || pathname === '/api/learning/cantonese/speaking'
      || pathname === '/api/learning/cantonese/progress'
      || /^\/api\/admin\/cantonese\/review\/(?:teaching|question|audio)\/[^/]+$/.test(pathname)
      || /^\/api\/admin\/cantonese\/review\/audio\/[^/]+\/preview$/.test(pathname)
      || pathname === '/api/admin/review'
      || pathname === '/api/growth'
      || pathname === '/api/direct-conversations'
      || /^\/api\/direct-conversations\/[^/]+\/(?:messages|search)$/.test(pathname)
      || pathname === '/api/posts'
      || pathname === '/api/users/me/e-center-preferences'
      || pathname === '/api/checkin'
      || pathname === '/api/checkin/history'
      || pathname === '/api/checkin/messages'
      || /^\/api\/checkin\/history\/[^/]+$/.test(pathname)
      || pathname === '/api/entertainment/daily-draw'
      || pathname === '/api/entertainment/daily-draw/history'
      || pathname === '/api/entertainment/daily-draw/distribution'
      || pathname === '/api/points/today'
      || pathname === '/api/points/history'
      || pathname === '/api/entertainment/guess-song/sessions'
      || /^\/api\/entertainment\/guess-song\/sessions\/[^/]+$/.test(pathname)
      || /^\/api\/entertainment\/guess-song\/sessions\/[^/]+\/audio$/.test(pathname)
      || /^\/api\/learning\/cantonese\/audio\/[^/]+$/.test(pathname)
      || pathname === '/api/entertainment/guess-song/search'
      || pathname === '/api/entertainment/guess-song/leaderboard'
      || pathname === '/api/entertainment/leaderboard'
      || pathname === '/api/entertainment/forget-lyrics'
      || pathname === '/api/users/me/badges'
      || /^\/api\/users\/me\/badges\/[^/]+$/.test(pathname)
      || /^\/api\/badge-series\/[^/]+$/.test(pathname)
      || /^\/api\/badges\/[a-zA-Z0-9_-]{1,191}\/motion$/.test(pathname)
      || /^\/api\/posts\/[^/]+$/.test(pathname)
      || /^\/api\/posts\/[^/]+\/replies$/.test(pathname)
      || /^\/api\/posts\/[^/]+\/like$/.test(pathname)
      || /^\/api\/replies\/[^/]+\/like$/.test(pathname)
      || pathname === '/api/notifications'
      || pathname === '/api/notifications/unread-count'
      || pathname === '/api/notifications/unread-summary'
      || pathname === '/api/feedback'
      || pathname === '/api/material-redemptions'
      || pathname === '/api/material-redemptions/me'
      || /^\/api\/material-redemptions\/orders\/[^/]+$/.test(pathname)
      || pathname === '/api/friends/activity'
      || pathname === '/api/account/security'
      || pathname === '/api/topics'
      || /^\/api\/topics\/[^/]+$/.test(pathname)
      || pathname === '/api/posts/draft'
      || pathname === '/api/boards'
      || pathname === '/api/search'
      || pathname === '/api/users/me'
      || pathname === '/api/users/me/e-center-preferences'
      || pathname === '/api/growth'
      || /^\/api\/users\/[^/]+\/public-modules$/.test(pathname)
      || /^\/api\/users\/[^/]+\/badges$/.test(pathname)
      || /^\/api\/users\/[^/]+\/post-groups$/.test(pathname)
      || pathname === '/api/friends/list'
      || pathname === '/api/friends/requests/received'
      || pathname === '/api/friends/requests/sent'
      || pathname === '/api/friend-groups'
      || pathname === '/api/learning/cantonese/speech/history'
      || pathname === '/api/music/albums'
      || pathname === '/api/music/cassette'
      || /^\/api\/music\/albums\/[^/]+$/.test(pathname)
      || /^\/api\/music\/songs\/[^/]+$/.test(pathname)
      || /^\/api\/music\/songs\/[^/]+\/playback$/.test(pathname)
      || /^\/api\/music\/songs\/[^/]+\/playback\/audio$/.test(pathname)
      || pathname === '/api/music/listening'
      || pathname === '/api/music/search'
      || pathname === '/api/music/live'
      || pathname === '/api/music/live/categories'
      || /^\/api\/music\/live\/(?:tours|concerts)\/[^/]+$/.test(pathname)
      || pathname === '/api/music/live/me'
      || pathname === '/api/music/live/me/concerts'
      || pathname === '/api/music/live/me/songs'
      || pathname === '/api/music/concerts/options'
      || pathname === '/api/music/concerts/contributions'
      || /^\/api\/music\/concerts\/contributions\/[^/]+$/.test(pathname)
      || /^\/api\/music\/live\/attendance\/[^/]+\/photos$/.test(pathname)
      || /^\/api\/music\/live\/concerts\/[^/]+\/attendance$/.test(pathname)
      || pathname === '/api/music/reviews'
      || /^\/api\/music\/reviews\/[^/]+$/.test(pathname)
      || pathname === '/api/ratings/songs'
      || /^\/api\/ratings\/songs\/[^/]+$/.test(pathname)
      || pathname === '/api/ratings/albums'
      || /^\/api\/ratings\/albums\/[^/]+$/.test(pathname)
      || pathname === '/api/ratings/public-comments'
      || pathname === '/api/ratings/me'
      || pathname === '/api/ratings/personal-ranking'
      || pathname === '/api/ratings/personal-ranking/options'
  }
  if (request.method === 'POST') {
    return pathname === '/api/admin/cantonese/content'
      || pathname === '/api/angel-gift'
      || pathname === '/api/angel-gift/draw-result'
      || pathname === '/api/angel-gift/recycle'
      || pathname === '/api/angel-gift/recycle/all'
      || pathname === '/api/feedback'
      || pathname === '/api/uploads/feedback-image'
      || pathname === '/api/today'
      || (pathname === '/api/uploads/today-image' && request.nextUrl.searchParams.get('scope') !== 'admin')
      || pathname === '/api/uploads/profile-image'
      || /^\/api\/material-redemptions\/[^/]+\/exchange$/.test(pathname)
      || pathname === '/api/account/security/password/change'
      || pathname === '/api/account/security/questions'
      || /^\/api\/activities\/[^/]+\/register$/.test(pathname)
      || /^\/api\/activities\/[^/]+\/register\/cancel$/.test(pathname)
      || /^\/api\/stickers\/store\/[^/]+\/add$/.test(pathname)
      || pathname === '/api/admin/cantonese/assist'
      || pathname === '/api/admin/cantonese/review/import/preview'
      || pathname === '/api/admin/cantonese/questions'
      || pathname === '/api/admin/cantonese/audio'
      || /^\/api\/admin\/cantonese\/audio\/[^/]+\/generate$/.test(pathname)
      || pathname === '/api/learning/cantonese/speech/assess'
      || /^\/api\/learning\/cantonese\/progress\/lesson-\d{2,3}$/.test(pathname)
      || pathname === '/api/admin/cantonese/review/batch'
      || pathname === '/api/admin/cantonese/review/import'
      || pathname === '/api/admin/cantonese/review/import/adopt'
      || pathname === '/api/forum/discover'
      || pathname === '/api/growth/claim'
      || pathname === '/api/growth/refresh'
      || pathname === '/api/growth/actions/share'
      || pathname === '/api/direct-conversations'
      || /^\/api\/direct-conversations\/[^/]+\/(?:messages|read|pin|mute)$/.test(pathname)
      || /^\/api\/direct-conversations\/[^/]+\/messages\/[^/]+\/recall$/.test(pathname)
      || pathname === '/api/checkin'
      || pathname === '/api/entertainment/daily-draw'
      || pathname === '/api/entertainment/guess-song/sessions'
      || /^\/api\/entertainment\/guess-song\/sessions\/[^/]+\/(?:play|answer|pause|resume|abandon)$/.test(pathname)
      || pathname === '/api/users/me/badge/equip'
      || pathname === '/api/posts'
      || pathname === '/api/uploads/content-image'
      || pathname === '/api/uploads/topic-activity-image'
      || /^\/api\/activities\/[^/]+\/form-submissions$/.test(pathname)
      || /^\/api\/admin\/topic-activity-form-submissions\/[^/]+\/replies$/.test(pathname)
      || pathname === '/api/friends/requests'
      || /^\/api\/friends\/requests\/[^/]+\/(?:accept|reject)$/.test(pathname)
      || pathname === '/api/friend-groups'
      || /^\/api\/posts\/[^/]+\/replies$/.test(pathname)
      || /^\/api\/posts\/[^/]+\/like$/.test(pathname)
      || /^\/api\/replies\/[^/]+\/like$/.test(pathname)
      || pathname === '/api/notifications/read-all'
      || pathname === '/api/notifications/native-scope/read-all'
      || /^\/api\/notifications\/[^/]+\/read$/.test(pathname)
      || /^\/api\/music\/(?:songs|albums)\/[^/]+\/like$/.test(pathname)
      || pathname === '/api/music/native-queue'
      || pathname === '/api/music/listening'
      || pathname === '/api/ratings/reviews'
      || /^\/api\/ratings\/reviews\/[^/]+\/like$/.test(pathname)
      || /^\/api\/music\/reviews\/[^/]+\/interactions$/.test(pathname)
      || /^\/api\/ratings\/(?:songs|albums)\/[^/]+$/.test(pathname)
      || pathname === '/api/ratings/personal-ranking'
      || pathname === '/api/ratings/personal-ranking/items'
      || /^\/api\/music\/live\/concerts\/[^/]+\/attendance$/.test(pathname)
      || pathname === '/api/music/concerts/contributions'
      || /^\/api\/music\/live\/attendance\/[^/]+\/photos$/.test(pathname)
  }
  if (request.method === 'PUT' || request.method === 'PATCH') {
    return (request.method === 'PATCH' && pathname === '/api/admin/review')
      || (request.method === 'PUT' && /^\/api\/activities\/[^/]+\/v2\/lottery\/winners\/[^/]+\/address$/.test(pathname))
      || (request.method === 'PATCH' && /^\/api\/admin\/topic-activity-submissions\/[^/]+$/.test(pathname))
      || (request.method === 'PATCH' && /^\/api\/admin\/topic-activity-form-submissions\/[^/]+\/review$/.test(pathname))
      || (request.method === 'PATCH' && /^\/api\/admin\/cantonese\/courses\/lesson-\d{2,3}$/.test(pathname))
      || (request.method === 'PATCH' && /^\/api\/admin\/cantonese\/review\/(?:teaching|question|audio)\/[^/]+$/.test(pathname))
      || ((request.method === 'PUT' || request.method === 'PATCH') && pathname === '/api/account/security')
      || ((request.method === 'PUT' || request.method === 'PATCH') && pathname === '/api/account/security/questions')
      || pathname === '/api/posts/draft'
      || (request.method === 'PUT' && pathname === '/api/users/me/badge/equip')
      || (request.method === 'PATCH' && pathname === '/api/users/me/e-center-preferences')
      || pathname === '/api/users/me'
      || /^\/api\/friends\/requests\/[^/]+$/.test(pathname)
      || /^\/api\/friends\/[^/]+\/group$/.test(pathname)
      || /^\/api\/friend-groups\/[^/]+$/.test(pathname)
      || pathname === '/api/notifications'
      || /^\/api\/posts\/[^/]+\/like$/.test(pathname)
      || /^\/api\/replies\/[^/]+\/like$/.test(pathname)
      || /^\/api\/ratings\/personal-ranking\/items\/[^/]+$/.test(pathname)
      || pathname === '/api/ratings/personal-ranking/order'
      || /^\/api\/music\/live\/concerts\/[^/]+\/attendance$/.test(pathname)
      || /^\/api\/music\/concerts\/contributions\/[^/]+$/.test(pathname)
      || /^\/api\/music\/live\/attendance\/[^/]+\/photos\/[^/]+$/.test(pathname)
  }
  if (request.method === 'DELETE') {
    return pathname === '/api/notifications'
      || pathname === '/api/posts/draft'
      || /^\/api\/posts\/[^/]+\/schedule$/.test(pathname)
      || pathname === '/api/users/me/badge/equip'
      || /^\/api\/stickers\/store\/[^/]+\/add$/.test(pathname)
      || /^\/api\/posts\/[^/]+\/like$/.test(pathname)
      || /^\/api\/friends\/[^/]+$/.test(pathname)
      || /^\/api\/friend-groups\/[^/]+$/.test(pathname)
      || /^\/api\/ratings\/reviews\/[^/]+$/.test(pathname)
      || /^\/api\/ratings\/personal-ranking\/items\/[^/]+$/.test(pathname)
      || /^\/api\/music\/live\/concerts\/[^/]+\/attendance$/.test(pathname)
      || /^\/api\/music\/(?:songs|albums)\/[^/]+\/like$/.test(pathname)
      || /^\/api\/music\/concerts\/contributions\/[^/]+$/.test(pathname)
      || /^\/api\/music\/live\/attendance\/[^/]+\/photos\/[^/]+$/.test(pathname)
  }
  if (request.method === 'HEAD') {
    return /^\/api\/entertainment\/guess-song\/sessions\/[^/]+\/audio$/.test(pathname)
      || /^\/api\/music\/songs\/[^/]+\/playback\/audio$/.test(pathname)
  }
  return false
}

function isApiPath(pathname: string) {
  return pathname === '/api' || pathname.startsWith('/api/')
}

type SessionVerification = {
  session: VerifiedSession | null
  internalError: boolean
  reason?: 'NO_SESSION' | 'TOKEN_EXPIRED' | 'TOKEN_INVALID' | 'VERIFY_FAILED'
}

async function verifyRequestSession(request: NextRequest): Promise<SessionVerification> {
  // 可能同时存在 Domain=.ecfc.fans 与 host-only 两个同名 cookie
  // （多 host 访问 + 滚动续期种下）。逐个验证，只要一个有效即视为已登录，
  // 避免取到旧/失效 cookie 被误判未登录。
  const tokens = request.cookies.getAll(authCookieName).map((cookie) => cookie.value)
  if (!tokens.length) {
    // 无 Cookie：页面访客走 loginRedirect（已有 [auth.redirect] 日志），
    // 这里补充 API 场景的 NO_COOKIE 诊断。
    if (isApiPath(request.nextUrl.pathname)) {
      console.warn('[AUTH_SESSION_INVALID]', JSON.stringify({
        reason: 'NO_COOKIE',
        path: request.nextUrl.pathname,
        method: request.method,
        hostname: request.nextUrl.hostname,
        userAgent: request.headers.get('user-agent')?.slice(0, 200) || undefined,
      }))
    }
    return { session: null, internalError: false, reason: 'NO_SESSION' }
  }

  let internalError = false
  const reasons: Array<NonNullable<SessionVerification['reason']>> = []
  for (const token of tokens) {
    const result = await tryVerifyToken(token, request)
    if (result.session) return { session: result.session, internalError: false }
    internalError = internalError || result.internalError
    if (result.reason) reasons.push(result.reason)
  }
  const reason = internalError
    ? 'VERIFY_FAILED'
    : reasons.includes('TOKEN_EXPIRED')
      ? 'TOKEN_EXPIRED'
      : 'TOKEN_INVALID'
  return { session: null, internalError, reason }
}

type TokenVerifyResult = {
  session: VerifiedSession | null
  internalError: boolean
  reason?: 'TOKEN_EXPIRED' | 'TOKEN_INVALID' | 'VERIFY_FAILED'
}

async function tryVerifyToken(token: string, request: NextRequest): Promise<TokenVerifyResult> {
  try {
    const { payload } = await jwtVerify(token, jwtSecret, { algorithms: ['HS256'] })
    if (typeof payload.id !== 'string' || !payload.id.trim()) {
      await logSessionInvalid('PAYLOAD_INVALID', request, token)
      return { session: null, internalError: false, reason: 'TOKEN_INVALID' }
    }
    const exp = typeof payload.exp === 'number' ? payload.exp : 0
    const remainingMs = exp * 1000 - Date.now()
    return {
      session: {
        id: payload.id,
        role: typeof payload.role === 'string' ? payload.role : null,
        token,
        // 剩余有效期不足阈值且尚未过期 → 需要滚动续期
        needsRollingRenew: remainingMs > 0 && remainingMs < ROLLING_RENEW_BEFORE_MS,
      },
      internalError: false,
    }
  } catch (error) {
    // 明确区分「已过期」与「签名/格式错误」。JOSE 自身的错误属于用户
    // Cookie 无效；非 JOSE 的未知异常属于认证服务内部故障，不能返回 401。
    if (error instanceof joseErrors.JWTExpired) {
      await logSessionInvalid('SESSION_EXPIRED', request, token)
      return { session: null, internalError: false, reason: 'TOKEN_EXPIRED' }
    }
    if (error instanceof joseErrors.JOSEError) {
      await logSessionInvalid('INVALID_SIGNATURE', request, token)
      return { session: null, internalError: false, reason: 'TOKEN_INVALID' }
    }
    await logSessionInvalid('VERIFICATION_ERROR', request, token)
    return { session: null, internalError: true, reason: 'VERIFY_FAILED' }
  }
}

async function sessionTokenFingerprint(token: string) {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
    return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('').slice(0, 16)
  } catch {
    return 'unavailable'
  }
}

async function logSessionInvalid(reason: string, request: NextRequest, token?: string) {
  console.warn('[AUTH_SESSION_INVALID]', JSON.stringify({
    reason,
    path: request.nextUrl.pathname,
    method: request.method,
    hostname: request.nextUrl.hostname,
    tokenHash: token ? await sessionTokenFingerprint(token) : undefined,
    userAgent: request.headers.get('user-agent')?.slice(0, 200) || undefined,
    at: new Date().toISOString(),
  }))
}

function unauthorizedApiResponse() {
  return withNoStoreHeaders(NextResponse.json(
    { ok: false, code: 'UNAUTHENTICATED', message: '请先登录' },
    { status: 401 },
  ))
}

function authVerificationUnavailableResponse(request: NextRequest) {
  console.error('[AUTH_SESSION_CHECK_FAILED]', JSON.stringify({
    reason: 'VERIFICATION_ERROR',
    path: request.nextUrl.pathname,
    method: request.method,
    hostname: request.nextUrl.hostname,
    requestId: request.headers.get('x-request-id')?.slice(0, 120) || undefined,
    at: new Date().toISOString(),
  }))
  if (isApiPath(request.nextUrl.pathname)) {
    return withNoStoreHeaders(NextResponse.json(
      { ok: false, code: 'AUTH_SESSION_CHECK_FAILED', message: '登录服务暂时不可用，请稍后重试' },
      { status: 503 },
    ))
  }
  return withNoStoreHeaders(new NextResponse('登录服务暂时不可用，请稍后重试', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  }))
}

function forbiddenAdminApiResponse() {
  return withNoStoreHeaders(NextResponse.json(
    { ok: false, code: 'FORBIDDEN', message: '无权限访问' },
    { status: 403 },
  ))
}

function loginRedirect(request: NextRequest, reason: NonNullable<SessionVerification['reason']> = 'NO_SESSION') {
  const nextPath = safeInternalPath(`${request.nextUrl.pathname}${request.nextUrl.search}` || '/', '/')
  const target = `/login?next=${encodeURIComponent(nextPath)}`
  const resolvedOrigin = getPublicOrigin(request)
  const location = buildPublicAbsoluteUrl(target, request)
  console.warn('[auth.redirect]', {
    event: 'AUTH_REDIRECT_LOGIN',
    source: 'middleware',
    path: request.nextUrl.pathname,
    pathname: request.nextUrl.pathname,
    reason,
    hasSessionCookie: request.cookies.getAll(authCookieName).length > 0,
    tokenStatus: reason,
    userId: undefined,
    requestId: request.headers.get('x-request-id')?.slice(0, 120) || undefined,
    host: request.headers.get('host') || '',
    xfHost: request.headers.get('x-forwarded-host') || '',
    xfProto: request.headers.get('x-forwarded-proto') || '',
    resolvedOrigin,
    redirectTarget: target,
  })
  return withNoStoreHeaders(NextResponse.redirect(location))
}

function adminNoAccessRedirect(request: NextRequest) {
  const fromPath = safeInternalPath(`${request.nextUrl.pathname}${request.nextUrl.search}` || '/admin', '/admin')
  const target = `/admin/no-access?from=${encodeURIComponent(fromPath)}`
  return withNoStoreHeaders(NextResponse.redirect(buildPublicAbsoluteUrl(target, request)))
}

async function authorizeRequest(request: NextRequest) {
  const { pathname } = request.nextUrl
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase()
  const hostHeader = request.headers.get('host')?.split(',')[0]?.trim().toLowerCase()
  const requestHost = normalizeHost(forwardedHost || hostHeader || request.nextUrl.hostname)
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase()
  const isSecure = forwardedProto === 'https' || request.nextUrl.protocol === 'https:'
  const isLocalHost = isLocalHostname(requestHost)

  // 强制 HTTPS：非 localhost 的明文 http 请求一律 308 升级到 https，保留原始 host
  // （ecfc.fans 升 ecfc.fans，www.ecfc.fans 升 www.ecfc.fans，不强制 www→apex）。
  // 否则 Secure 会话 Cookie 无法被浏览器存储，移动端 / 微信「关闭重开」后会丢失登录态。
  // （依赖反代转发的 x-forwarded-proto 判断真实协议，避免回源为 http 时误判。）
  if (!isSecure && !isLocalHost) {
    const securePath = `${request.nextUrl.pathname}${request.nextUrl.search}` || '/'
    return withNoStoreHeaders(NextResponse.redirect(buildPublicAbsoluteUrl(securePath, request), 308))
  }

  // SameSite cookies are a useful baseline, but they do not cover every
  // browser/navigation edge case. Reject an explicitly cross-site browser
  // write while keeping Origin-less native clients and CLI integrations valid.
  const isMobileAuthPath = pathname.startsWith('/api/mobile/auth/')
  if (isApiPath(pathname) && isStateChangingMethod(request.method) && !isMobileAuthPath && isCrossSiteRequest(request)) {
    const response = NextResponse.json(
      { ok: false, code: 'CSRF_BLOCKED', message: '请求来源校验失败，请刷新页面后重试' },
      { status: 403, headers: { Vary: 'Origin, Referer, Sec-Fetch-Site' } },
    )
    return withNoStoreHeaders(response)
  }

  // A Web account container is not the old JWT and must not fall back to it.
  // The custom Node server resolves its opaque cookie and fences each request;
  // Edge accepts only its short-lived cryptographic admission proof.
  // Management requests perform their own full cookie/view validation.
  const webAccounts = request.cookies.getAll(webAccountCookieName)
  if (webAccounts.length && pathname !== '/api/auth/web-accounts') {
    if (webAccounts.length !== 1 || request.headers.has('authorization')) return unauthorizedApiResponse()
    const input = { method: request.method, pathname, cookie: webAccounts[0].value }
    const internalProof = request.headers.get(webAccountAdmissionHeader)
    // An existing-only proof is generated by the custom Node server after
    // it resolves a real container. It remains valid during a feature pause;
    // a regular enrollment-era proof is not accepted with the flag off.
    const feature=webAccountPolicy().enabled
    const admitted = (feature&&await verifyWebAccountEdgeAdmission(internalProof,input,process.env.JWT_SECRET)) ||
      await verifyWebAccountEdgeAdmission(internalProof,{...input,kind:'existing'},process.env.JWT_SECRET)
    const assetAdmitted = !admitted && ['GET','HEAD'].includes(request.method) &&
      ((feature&&await verifyWebAccountEdgeAdmission(internalProof,{...input,kind:'asset'},process.env.JWT_SECRET)) ||
      await verifyWebAccountEdgeAdmission(internalProof,{...input,kind:'existing-asset'},process.env.JWT_SECRET))
    if (!admitted && !assetAdmitted) return unauthorizedApiResponse()
    const clean = new Headers(request.headers)
    clean.delete(webAccountAdmissionHeader)
    const next = NextResponse.next({ request: { headers: clean } })
    if (assetAdmitted && cacheablePublicFonts.has(pathname)) {
      next.headers.set('Cache-Control', publicFontCacheValue)
      next.headers.set('CDN-Cache-Control', publicFontCacheValue)
      next.headers.set('Cloudflare-CDN-Cache-Control', publicFontCacheValue)
      return next
    }
    if (assetAdmitted && isImmutablePublicPath(pathname)) return withImmutableCacheHeaders(next)
    return withNoStoreHeaders(next)
  }
  if (guessSongMediaGatewayPaths.has(pathname)) {
    return NextResponse.next()
  }

  // These business handlers resolve Bearer auth at route level. Let the native
  // app reach the allowlisted paths without a browser Cookie; the route guards
  // still enforce the mobile credential and the global CSRF check remains active.
  if (isMobileBearerBusinessRequest(request, pathname)) {
    return withNoStoreHeaders(NextResponse.next())
  }

  // Live photo delivery is readable by anonymous visitors when the post is
  // approved, and by the owner/reviewers otherwise; the route re-checks that
  // itself. It also sets its own Cache-Control (public+immutable for approved
  // posts, private+no-store otherwise), so it must not inherit the default
  // no-store applied to other public paths. Only these two read-only endpoints
  // are opened: status/cancel/convert stay behind the session guard.
  if (/^\/api\/media\/live-photo\/[^/]+\/(?:cover|video)$/.test(pathname)) {
    return NextResponse.next()
  }

  if ((request.method === 'GET' || request.method === 'HEAD') && cacheablePublicFonts.has(pathname)) {
    const response = NextResponse.next()
    response.headers.set('Cache-Control', publicFontCacheValue)
    response.headers.set('CDN-Cache-Control', publicFontCacheValue)
    response.headers.set('Cloudflare-CDN-Cache-Control', publicFontCacheValue)
    return response
  }

  // Global seasonal reads deliberately omit cookies. Allow only the exact
  // published manifest and checked-in asset registry, never a wildcard/admin write.
  if ((request.method === 'GET' || request.method === 'HEAD') &&
    (pathname === siteDecorationEndpoint || publicDecorationAssets.has(pathname))) {
    return withNoStoreHeaders(NextResponse.next())
  }

  // Activity discovery returns only published, visible entries and has no viewer fields.
  // Keep write routes and individual authenticated registration payloads unchanged.
  if ((request.method === 'GET' || request.method === 'HEAD') && pathname === '/api/activities') {
    return withNoStoreHeaders(NextResponse.next())
  }

  if (isPublicPath(pathname)) {
    const response = NextResponse.next()
    return isImmutablePublicPath(pathname)
      ? withImmutableCacheHeaders(response)
      : withNoStoreHeaders(response)
  }

  const verification = await verifyRequestSession(request)
  if (verification.internalError) return authVerificationUnavailableResponse(request)
  const session = verification.session
  if (!session) return isApiPath(pathname) ? unauthorizedApiResponse() : loginRedirect(request, verification.reason || 'TOKEN_INVALID')

  // 滚动续期：JWT 剩余有效期不足阈值时重签同 claims 的 cookie（沿用 30 天有效期）。
  // 持续活跃用户不会因固定过期在长时间游戏中突然掉登录。
  if (session.needsRollingRenew) {
    const cookie = await renewSessionCookie(request, session.token)
    if (cookie) {
      const response = withNoStoreHeaders(NextResponse.next())
      response.cookies.set(authCookieName, cookie.token, cookie.options)
      return response
    }
  }

  // 后台细粒度权限由服务端 requireAdmin / requireAdminPage 查询权限表；
  // 中间件只负责确认登录，避免把拥有权限但 role 尚未同步为 ADMIN 的用户提前拦截。
  return withNoStoreHeaders(NextResponse.next())
}

// Preserve existing auth, CSRF and account-admission behavior.
// Private suggestion data must not lose its private cache directive
// when the default middleware no-store response headers are merged.
export async function middleware(request: NextRequest) {
  const response = await authorizeRequest(request)
  if (/^\/api\/(?:admin\/)?topic-suggestions(?:\/|$)/.test(request.nextUrl.pathname)) {
    response.headers.set('Cache-Control', 'private, ' + noStoreValue)
  }
  const pathname = request.nextUrl.pathname
  // These owner-specific notification handlers already declare private/no-store.
  // Restore that directive after middleware header merging, without expanding
  // the Bearer allowlist, routing or session/CSRF admission.
  const privateNotification =
    (request.method === 'GET' && (pathname === '/api/notifications/unread-summary' ||
      pathname === '/api/notifications/unread-count' || pathname === '/api/notifications')) ||
    (request.method === 'DELETE' && pathname === '/api/notifications') ||
    (request.method === 'POST' && /^\/api\/notifications\/[^/]+\/read$/.test(pathname))
  const postIdPattern = '[a-zA-Z0-9_-]{1,191}'
  const privatePostManagement =
    (['GET', 'PATCH', 'DELETE'].includes(request.method) &&
      new RegExp(`^/api/posts/${postIdPattern}$`).test(pathname) && !['/api/posts/draft', '/api/posts/scheduled', '/api/posts/reference-search'].includes(pathname)) ||
    (request.method === 'GET' && new RegExp(`^/api/posts/${postIdPattern}/edit$`).test(pathname)) ||
    (['POST', 'DELETE'].includes(request.method) && new RegExp(`^/api/posts/${postIdPattern}/profile-pin$`).test(pathname)) ||
    (request.method === 'PATCH' && new RegExp(`^/api/posts/${postIdPattern}/profile-group$`).test(pathname)) ||
    (request.method === 'POST' && pathname === '/api/profile/post-groups')
  const privatePrivacySettings = ['GET', 'PATCH'].includes(request.method) && pathname === '/api/settings/privacy'
  if (privateNotification || privatePostManagement || privatePrivacySettings) {
    response.headers.set('Cache-Control', 'private, ' + noStoreValue)
    const vary = (response.headers.get('Vary') || '').split(',').map(value => value.trim()).filter(Boolean)
    for (const value of ['Cookie', 'Authorization']) {
      if (!vary.some(existing => existing.toLowerCase() === value.toLowerCase()) && !vary.includes('*')) vary.push(value)
    }
    response.headers.set('Vary', vary.join(', '))
  }
  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|icons/|robots.txt|manifest.webmanifest).*)'],
}
