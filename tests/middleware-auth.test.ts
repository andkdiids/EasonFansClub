import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, test } from 'node:test'
import { POST as runScheduledPostPublicationJob } from '../app/api/internal/daily-jobs/scheduled-post-publication/route'

test('Shun Master rules page is public while funds and admin APIs require authentication', async () => {
  const rules = await middleware(new NextRequest('https://ecfc.fans/shun-master'))
  assert.equal(rules.headers.get('x-middleware-next'), '1')
  const anonymousAttempt = await middleware(makeMutationRequest('/api/shun-master/attempt', 'POST'))
  assert.equal(anonymousAttempt.status, 401)
  const anonymousAdmin = await middleware(new NextRequest('https://ecfc.fans/api/admin/shun-master'))
  assert.equal(anonymousAdmin.status, 401)
})
import { SignJWT } from 'jose'
import { NextRequest } from 'next/server'
import { authCookieName } from '../lib/auth-cookie'
import { normalizeStoredInternalPath } from '../lib/url-safety'

const TEST_SECRET = 'middleware-test-secret'
process.env.JWT_SECRET = TEST_SECRET

test('scheduled post cancellation reaches the route guard for Bearer only', async () => {
  const path = '/api/posts/post12345/schedule'
  const bearer = await middleware(makeMutationRequest(path, 'DELETE', { bearer: 'test-token' }))
  assert.equal(bearer.status, 200)
  const anonymous = await middleware(makeMutationRequest(path, 'DELETE'))
  assert.equal(anonymous.status, 401)
  const unrelated = await middleware(makeMutationRequest('/api/posts/post12345/other', 'DELETE', { bearer: 'test-token' }))
  assert.equal(unrelated.status, 401)
})

let middleware: typeof import('../middleware').middleware
before(async () => {
  ({ middleware } = await import('../middleware'))
})

test('mobile live photo upload and status reach route authentication without opening unrelated methods', async () => {
  const routes: Array<[string, string]> = [
    ['/api/media/live-photo', 'GET'],
    ['/api/media/live-photo', 'POST'],
    ['/api/media/live-photo/asset12345678', 'GET'],
    ['/api/media/live-photo/asset12345678', 'DELETE'],
    ['/api/media/live-photo/asset12345678/cancel', 'POST'],
  ]
  for (const [path, method] of routes) {
    assert.equal((await middleware(makeMutationRequest(path, method, { bearer: 'invalid-token' }))).status, 200)
    assert.equal((await middleware(makeMutationRequest(path, method))).status, 401)
  }
  for (const [path, method] of [
    ['/api/media/live-photo/asset12345678/convert', 'POST'],
    ['/api/media/live-photo/asset12345678', 'PATCH'],
    ['/api/media/live-photo', 'DELETE'],
  ]) assert.equal((await middleware(makeMutationRequest(path, method, { bearer: 'invalid-token' }))).status, 401)

  const { POST } = await import('../app/api/media/live-photo/route')
  const previousSecret = process.env.MOBILE_ACCESS_TOKEN_SECRET
  process.env.MOBILE_ACCESS_TOKEN_SECRET = 'test-only-mobile-secret-with-32-characters'
  try {
    const invalid = await POST(makeMutationRequest('/api/media/live-photo', 'POST', { bearer: 'invalid-token' }))
    assert.equal(invalid.status, 401)
  } finally {
    if (previousSecret === undefined) delete process.env.MOBILE_ACCESS_TOKEN_SECRET
    else process.env.MOBILE_ACCESS_TOKEN_SECRET = previousSecret
  }
})

async function createToken({
  secret = TEST_SECRET,
  id = 'user-1',
  role = 'USER',
  expiresAt = Math.floor(Date.now() / 1000) + 300,
  includeId = true,
}: Readonly<{
  secret?: string
  id?: string
  role?: string
  expiresAt?: number
  includeId?: boolean
}> = {}) {
  const payload = { role, ...(includeId ? { id } : {}) }
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(secret))
}

function makeRequest(path: string, token?: string | string[], host = 'ecfc.fans') {
  const tokens = Array.isArray(token) ? token : token ? [token] : []
  return new NextRequest(`https://${host}${path}`, tokens.length
    ? { headers: { cookie: tokens.map((value) => `${authCookieName}=${value}`).join('; ') } }
    : undefined)
}

function makeMutationRequest(path: string, method: string, auth: { cookie?: string; bearer?: string } = {}) {
  const headers = new Headers()
  if (auth.cookie) headers.set('cookie', `${authCookieName}=${auth.cookie}`)
  if (auth.bearer) headers.set('authorization', `Bearer ${auth.bearer}`)
  return new NextRequest(`https://ecfc.fans${path}`, { method, headers })
}

function getRedirect(response: Response) {
  assert.ok(response.status === 307 || response.status === 308)
  const location = response.headers.get('location')
  assert.ok(location)
  return new URL(location, 'https://ecfc.fans')
}

async function expectUnauthorizedApi(path: string) {
  const response = await middleware(makeRequest(path))
  assert.equal(response.status, 401)
  assert.match(response.headers.get('content-type') || '', /application\/json/)
  assert.deepEqual(await response.json(), {
    ok: false,
    code: 'UNAUTHENTICATED',
    message: '请先登录',
  })
}

test('未登录业务页面统一重定向到 login 并保留 next', async () => {
  for (const path of ['/', '/music', '/music/xxx', '/profile']) {
    const response = await middleware(makeRequest(path))
    const location = getRedirect(response)
    assert.equal(location.pathname, '/login')
    assert.equal(location.searchParams.get('next'), path)
  }
})

test('未登录敏感 API 返回 JSON 401，不重定向 HTML', async () => {
  await expectUnauthorizedApi('/api/music/songs/song-1/playback')
  await expectUnauthorizedApi('/api/notifications/unread-summary')
  await expectUnauthorizedApi('/api/posts')
  await expectUnauthorizedApi('/api/checkin')
})

test('实况照片封面与视频对匿名访客放行，其余实况接口仍要求登录', async () => {
  for (const kind of ['cover', 'video']) {
    const path = `/api/media/live-photo/asset_12345678/${kind}`
    const response = await middleware(makeRequest(path))
    assert.equal(response.status, 200, `${kind} 需要到达路由内的可见性校验`)
    assert.equal(response.headers.get('x-middleware-next'), '1')
    // 路由自身会按「已发布=public+immutable，否则 private+no-store」设置缓存头，
    // 中间件不能再套一层 no-store，否则已发布帖子的封面永远无法被 CDN/浏览器缓存。
    assert.equal(response.headers.get('cache-control'), null, '中间件不得覆盖实况媒体的缓存策略')
  }

  for (const path of [
    '/api/media/live-photo',
    '/api/media/live-photo/asset_12345678',
    '/api/media/live-photo/asset_12345678/cancel',
    '/api/media/live-photo/asset_12345678/convert',
  ]) {
    await expectUnauthorizedApi(path)
  }
})

test('Angel Gift CD passes only preview POST and scoped audio GET/HEAD to the Bearer route guard', async () => {
  const preview = '/api/angel-gift/cd-preview'
  const audio = preview + '/clip_1-V6/audio'
  for (const [path, method] of [[preview, 'POST'], [audio + '?revision=r1', 'GET'], [audio, 'HEAD']]) {
    const next = await middleware(makeMutationRequest(path, method, { bearer: 'route-test' }))
    assert.equal(next.headers.get('x-middleware-next'), '1', method + ' ' + path)
    assert.match(next.headers.get('cache-control') || '', /no-store/)
    assert.equal((await middleware(makeMutationRequest(path, method))).status, 401)
  }
  for (const [path, method] of [[preview, 'GET'], [audio, 'POST'], [audio + '/extra', 'GET'],
    [preview + '/invalid.id/audio', 'GET'], [preview + '/' + 'x'.repeat(81) + '/audio', 'GET']]) {
    assert.equal((await middleware(makeMutationRequest(path, method, { bearer: 'route-test' }))).status, 401)
  }
})

test('EasMusic 受保护音频与听歌统计允许 Bearer 到达路由认证，匿名仍被拦截', async () => {
  const routes: Array<[string, string]> = [
    ['/api/music/songs/song-1/playback/audio', 'GET'],
    ['/api/music/songs/song-1/playback/audio', 'HEAD'],
    ['/api/music/listening', 'GET'],
    ['/api/music/listening', 'POST'],
  ]
  for (const [path, method] of routes) {
    const bearer = await middleware(makeMutationRequest(path, method, { bearer: 'mobile-audio-token' }))
    assert.equal(bearer.status, 200, `${method} ${path} reaches route-level Bearer auth`)
    const anonymous = await middleware(makeMutationRequest(path, method))
    assert.equal(anonymous.status, 401, `${method} ${path} remains protected anonymously`)
  }

  const unrelated = await middleware(makeMutationRequest('/api/music/songs/song-1/unknown', 'GET', { bearer: 'mobile-audio-token' }))
  assert.equal(unrelated.status, 401, 'the audio allowlist does not open unrelated song routes')
})

test('Post Like 的 POST/DELETE 支持 Bearer，同时保留 Cookie 与匿名保护', async () => {
  const path = '/api/posts/test-post/like'
  for (const method of ['POST', 'DELETE']) {
    const bearerResponse = await middleware(makeMutationRequest(path, method, { bearer: 'middleware-test-bearer' }))
    assert.equal(bearerResponse.status, 200, `${method} Bearer reaches the route guard`)
  }

  const anonymousResponse = await middleware(makeMutationRequest(path, 'DELETE'))
  assert.equal(anonymousResponse.status, 401, 'anonymous DELETE remains blocked')

  const validCookie = await createToken()
  for (const method of ['POST', 'DELETE']) {
    const cookieResponse = await middleware(makeMutationRequest(path, method, { cookie: validCookie }))
    assert.equal(cookieResponse.status, 200, `Web Cookie ${method} remains authenticated`)
  }

  const unrelatedResponse = await middleware(makeMutationRequest('/api/rc10-unlisted-private-probe', 'DELETE', { bearer: 'middleware-test-bearer' }))
  assert.equal(unrelatedResponse.status, 401, 'Bearer is not opened for unrelated protected DELETE routes')

  const route = readFileSync('app/api/posts/[postId]/like/route.ts', 'utf8')
  assert.match(route, /async function updateLike[\s\S]*?requireRequestUser\(request\)/)
  assert.match(route, /export async function DELETE[\s\S]*?updateLike\(request, context, false\)/)
  assert.match(readFileSync('lib/forum-post-like.ts', 'utf8'), /where: \{ postId, userId \}/)
})

test('Ecenter 偏好 GET/PATCH 支持 Bearer 与 Web Cookie，匿名及其他受保护路由仍拒绝', async () => {
  const path = '/api/users/me/e-center-preferences'
  const bearerGet = await middleware(new NextRequest(`https://ecfc.fans${path}`, {
    headers: { authorization: 'Bearer valid-mobile-access-token' },
  }))
  assert.equal(bearerGet.status, 200, 'GET Bearer reaches the request-aware route guard')

  const bearerPatch = await middleware(makeMutationRequest(path, 'PATCH', { bearer: 'valid-mobile-access-token' }))
  assert.equal(bearerPatch.status, 200, 'PATCH Bearer reaches the request-aware route guard')

  const validCookie = await createToken()
  const cookieGet = await middleware(makeRequest(path, validCookie))
  assert.equal(cookieGet.status, 200, 'GET Web Cookie remains authenticated')
  const cookiePatch = await middleware(makeMutationRequest(path, 'PATCH', { cookie: validCookie }))
  assert.equal(cookiePatch.status, 200, 'PATCH Web Cookie remains authenticated')

  for (const method of ['GET', 'PATCH']) {
    const anonymous = await middleware(new NextRequest(`https://ecfc.fans${path}`, { method }))
    assert.equal(anonymous.status, 401, `anonymous ${method} remains rejected`)
  }

  const unrelated = await middleware(makeMutationRequest('/api/rc10-unlisted-private-probe', 'PATCH', { bearer: 'valid-mobile-access-token' }))
  assert.equal(unrelated.status, 401, 'Bearer is not opened for unrelated protected routes')
})

test('公告区权限查询与发帖路由允许 Bearer 到达权限守卫，匿名仍被拒绝', async () => {
  const validCookie = await createToken()
  for (const path of ['/api/forum/discover', '/api/posts']) {
    const bearer = await middleware(makeMutationRequest(path, 'POST', { bearer: 'mobile-access-token' }))
    assert.equal(bearer.status, 200, `${path} Bearer reaches route-level auth and permission checks`)

    const cookie = await middleware(makeMutationRequest(path, 'POST', { cookie: validCookie }))
    assert.equal(cookie.status, 200, `${path} keeps Web Cookie authentication`)

    const anonymous = await middleware(makeMutationRequest(path, 'POST'))
    assert.equal(anonymous.status, 401, `${path} remains protected anonymously`)
  }

  const unrelated = await middleware(makeMutationRequest('/api/rc10-unlisted-private-probe', 'POST', { bearer: 'mobile-access-token' }))
  assert.equal(unrelated.status, 401, 'announcement access does not open unrelated POST routes')

  const postRoute = readFileSync('app/api/posts/route.ts', 'utf8')
  assert.match(postRoute, /configuredBoard\?\.slug === 'announcements' && !await hasAdminPermission\(user, 'post_manage'\)/)
  assert.match(postRoute, /board\.slug === 'announcements' && !await hasAdminPermission\(user, 'post_manage'\)/)
})

test('Angel Gift GET/POST routes let Bearer reach the shared route guard and retain Cookie auth', async () => {
  const routes: Array<[string, string]> = [
    ['/api/angel-gift', 'GET'],
    ['/api/angel-gift/history', 'GET'],
    ['/api/angel-gift/ranking', 'GET'],
    ['/api/angel-gift', 'POST'],
    ['/api/angel-gift/recycle', 'POST'],
    ['/api/angel-gift/recycle/all', 'POST'],
  ]
  const validCookie = await createToken()
  for (const [path, method] of routes) {
    const bearer = await middleware(makeMutationRequest(path, method, { bearer: 'valid-mobile-access-token' }))
    assert.equal(bearer.status, 200, `${method} ${path} lets the route guard validate Bearer`)
    const cookie = await middleware(makeMutationRequest(path, method, { cookie: validCookie }))
    assert.equal(cookie.status, 200, `${method} ${path} retains Web Cookie auth`)
    const anonymous = await middleware(makeMutationRequest(path, method))
    assert.equal(anonymous.status, 401, `${method} ${path} remains blocked anonymously`)
  }
  const unrelated = await middleware(makeMutationRequest('/api/rc10-unlisted-private-probe', 'POST', { bearer: 'valid-mobile-access-token' }))
  assert.equal(unrelated.status, 401, 'Angel Gift allowlist does not open unrelated APIs')
  for (const [path,method] of [['/api/angel-gift/ranking','POST'],['/api/angel-gift/ranking','PATCH'],['/api/angel-gift/ranking/other','GET'],['/api/angel-gift/rankings','GET']]) {
    const denied=await middleware(makeMutationRequest(path,method,{bearer:'mobile-access-token'}))
    assert.equal(denied.status,401,`${method} ${path} remains protected by existing middleware`)
  }
})

test('Gift redemption order reads and exchange pass Bearer to route guards without opening unrelated routes', async () => {
  const routes: Array<[string, string]> = [
    ['/api/material-redemptions/me', 'GET'],
    ['/api/material-redemptions/orders/order-123', 'GET'],
    ['/api/material-redemptions/material-123/exchange', 'POST'],
  ]
  const validCookie = await createToken()
  for (const [path, method] of routes) {
    const bearer = await middleware(makeMutationRequest(path, method, { bearer: 'mobile-access-token' }))
    assert.equal(bearer.status, 200, `${method} ${path} reaches its request-aware route guard`)

    const cookie = await middleware(makeMutationRequest(path, method, { cookie: validCookie }))
    assert.equal(cookie.status, 200, `${method} ${path} retains Web Cookie authentication`)

    const anonymous = await middleware(makeMutationRequest(path, method))
    assert.equal(anonymous.status, 401, `${method} ${path} remains protected from anonymous access`)
  }

  for (const [path, method] of [
    ['/api/material-redemptions/orders/order-123/cancel', 'POST'],
    ['/api/material-redemptions/material-123/exchange', 'GET'],
  ] as const) {
    const unsupported = await middleware(makeMutationRequest(path, method, { bearer: 'mobile-access-token' }))
    assert.equal(unsupported.status, 401, `${method} ${path} is not opened by the Gift allowlist`)
  }

  for (const file of [
    'app/api/material-redemptions/me/route.ts',
    'app/api/material-redemptions/orders/[orderId]/route.ts',
    'app/api/material-redemptions/[materialId]/exchange/route.ts',
  ]) {
    assert.match(readFileSync(file, 'utf8'), /requireRequestUser\(request\)/, file)
  }
})

test('Material list and Friends activity GET pass Bearer to route guards while keeping Cookie auth and anonymous protection', async () => {
  const routes: Array<[string, string]> = [
    ['/api/material-redemptions', 'GET'],
    ['/api/friends/activity', 'GET'],
  ]
  const validCookie = await createToken()
  for (const [path, method] of routes) {
    const bearer = await middleware(makeMutationRequest(path, method, { bearer: 'route-guard-validates-this-token' }))
    assert.equal(bearer.status, 200, `${method} ${path} allows the request-aware route guard to validate Bearer`)

    const cookie = await middleware(makeMutationRequest(path, method, { cookie: validCookie }))
    assert.equal(cookie.status, 200, `${method} ${path} preserves Web Cookie authentication`)

    const anonymous = await middleware(makeMutationRequest(path, method))
    assert.equal(anonymous.status, 401, `${method} ${path} remains protected from anonymous callers`)
  }

  for (const path of ['/api/material-redemptions', '/api/friends/activity']) {
    const unsupportedMethod = await middleware(makeMutationRequest(path, 'POST', { bearer: 'route-guard-validates-this-token' }))
    assert.equal(unsupportedMethod.status, 401, `POST ${path} is not opened by the GET-only Bearer allowlist`)
  }

  const unrelated = await middleware(makeMutationRequest('/api/rc11-unlisted-private-probe', 'GET', { bearer: 'route-guard-validates-this-token' }))
  assert.equal(unrelated.status, 401, 'the two explicit GET routes do not widen the general Bearer allowlist')
})

test('话题活动表单 schema 可公开读取；表单提交、历史、附件与管理员操作保持 Bearer/Cookie 双认证', async () => {
  const publicSchema = '/api/activities/topic-test/form'
  assert.equal((await middleware(new NextRequest(`https://ecfc.fans${publicSchema}`))).status, 200)

  const protectedRoutes: Array<[string, string]> = [
    ['/api/activities/topic-test/form-submissions', 'POST'],
    ['/api/activities/topic-test/my-form-submissions', 'GET'],
    ['/api/topic-activity-form-submissions/submission-test', 'GET'],
    ['/api/activities/topic-test/form-submissions/submission-test/replies/reply-test/assets/asset-test/original', 'GET'],
    ['/api/activities/topic-test/form-submissions/submission-test/assets/asset-test/original', 'GET'],
    ['/api/activities/topic-test/assets/asset-test/preview', 'GET'],
    ['/api/admin/activities/topic-test/form-submissions', 'GET'],
    ['/api/uploads/topic-activity-image', 'POST'],
    ['/api/admin/topic-activity-form-submissions/submission-test/review', 'PATCH'],
    ['/api/admin/topic-activity-form-submissions/submission-test/replies', 'POST'],
  ]
  const validCookie = await createToken({ role: 'ADMIN' })
  for (const [path, method] of protectedRoutes) {
    const bearer = await middleware(makeMutationRequest(path, method, { bearer: 'valid-mobile-access-token' }))
    assert.equal(bearer.status, 200, `${method} ${path} lets the canonical route guard validate Bearer`)
    const cookie = await middleware(makeMutationRequest(path, method, { cookie: validCookie }))
    assert.equal(cookie.status, 200, `${method} ${path} keeps Web Cookie auth`)
    const anonymous = await middleware(makeMutationRequest(path, method))
    assert.equal(anonymous.status, 401, `${method} ${path} remains blocked anonymously`)
  }

  const unrelated = await middleware(makeMutationRequest('/api/rc10-unlisted-private-probe', 'PATCH', { bearer: 'valid-mobile-access-token' }))
  assert.equal(unrelated.status, 401, 'form Bearer allowlist does not open unrelated protected routes')
  const forbiddenPreviewMutation = await middleware(makeMutationRequest('/api/activities/topic-test/assets/asset-test/preview', 'PATCH', { bearer: 'valid-mobile-access-token' }))
  assert.equal(forbiddenPreviewMutation.status, 401, 'preview Bearer permission is GET-only')
})

test('Mobile Growth and direct-message routes pass Bearer to route guards, preserve Cookie auth, and keep anonymous blocked', async () => {
  const routes: Array<[string, string]> = [
    ['/api/growth', 'GET'],
    ['/api/growth/claim', 'POST'],
    ['/api/growth/refresh', 'POST'],
    ['/api/direct-conversations', 'GET'],
    ['/api/direct-conversations', 'POST'],
    ['/api/direct-conversations/conversation-1/messages', 'GET'],
    ['/api/direct-conversations/conversation-1/messages', 'POST'],
    ['/api/direct-conversations/conversation-1/read', 'POST'],
  ]
  const validCookie = await createToken()
  for (const [path, method] of routes) {
    const bearer = await middleware(makeMutationRequest(path, method, { bearer: 'valid-mobile-access-token' }))
    assert.equal(bearer.status, 200, `${method} ${path} lets the protected route guard validate Bearer`)
    const cookie = await middleware(makeMutationRequest(path, method, { cookie: validCookie }))
    assert.equal(cookie.status, 200, `${method} ${path} keeps Web Cookie auth`)
    const anonymous = await middleware(makeMutationRequest(path, method))
    assert.equal(anonymous.status, 401, `${method} ${path} remains blocked anonymously`)
  }

  const unrelated = await middleware(makeMutationRequest('/api/direct-conversations/conversation-1/clear', 'POST', { bearer: 'valid-mobile-access-token' }))
  assert.equal(unrelated.status, 401, 'Bearer is not opened for unsupported conversation mutations')
})

test('审核中心 GET/PATCH 的 Bearer 仅通过 middleware，Cookie 保持可用，匿名与其他 admin 路由仍拒绝', async () => {
  const path = '/api/admin/review'
  for (const method of ['GET', 'PATCH']) {
    const bearer = await middleware(makeMutationRequest(path, method, { bearer: 'valid-mobile-access-token' }))
    assert.equal(bearer.status, 200, `${method} Bearer reaches the route permission guard`)
    const anonymous = await middleware(new NextRequest(`https://ecfc.fans${path}`, { method }))
    assert.equal(anonymous.status, 401, `anonymous ${method} remains blocked`)
  }

  const validCookie = await createToken({ role: 'ADMIN' })
  const cookieGet = await middleware(makeRequest(path, validCookie))
  assert.equal(cookieGet.status, 200, 'Web Cookie GET remains authenticated')
  const cookiePatch = await middleware(makeMutationRequest(path, 'PATCH', { cookie: validCookie }))
  assert.equal(cookiePatch.status, 200, 'Web Cookie PATCH remains authenticated')

  const unrelated = await middleware(makeMutationRequest('/api/rc10-unlisted-private-probe', 'PATCH', { bearer: 'valid-mobile-access-token' }))
  assert.equal(unrelated.status, 401, 'Bearer does not open other admin routes')
})

test('Mobile Home Hero GET is public for anonymous and authenticated users', async () => {
  const path = '/api/mobile/home-hero'
  const anonymous = await middleware(new NextRequest(`https://ecfc.fans${path}`))
  assert.equal(anonymous.status, 200)

  const validCookie = await createToken()
  const authenticated = await middleware(makeRequest(path, validCookie))
  assert.equal(authenticated.status, 200)

  const route = readFileSync('app/api/mobile/home-hero/route.ts', 'utf8')
  assert.match(route, /export async function GET\(\)/)
  assert.doesNotMatch(route, /export async function (POST|PATCH|PUT|DELETE)/)
})

test('有效 JWT 可以访问 EasMusic，JWT 必须包含有效 user id', async () => {
  const valid = await createToken()
  const response = await middleware(makeRequest('/music', valid))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('location'), null)

  const missingId = await createToken({ includeId: false })
  const missingIdResponse = await middleware(makeRequest('/music', missingId))
  assert.equal(getRedirect(missingIdResponse).searchParams.get('next'), '/music')
})

test('ecfc.fans 与 www.ecfc.fans 都读取同一个共享会话 Cookie', async () => {
  const token = await createToken()

  for (const host of ['ecfc.fans', 'www.ecfc.fans']) {
    const response = await middleware(makeRequest('/music', token, host))
    assert.equal(response.status, 200, host)
    assert.equal(response.headers.get('location'), null, host)
  }
})

test('同名旧 Cookie 无效但共享域 Cookie 有效时，不误判为未登录', async () => {
  const valid = await createToken()
  const expired = await createToken({ expiresAt: Math.floor(Date.now() / 1000) - 1 })
  const response = await middleware(makeRequest('/music', [expired, valid]))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('location'), null)
})

test('过期、伪造和错误签名 JWT 都按未登录处理', async () => {
  const expired = await createToken({ expiresAt: Math.floor(Date.now() / 1000) - 1 })
  const forged = await createToken({ secret: 'wrong-secret' })

  for (const token of [expired, forged]) {
    const response = await middleware(makeRequest('/music', token))
    const location = getRedirect(response)
    assert.equal(location.pathname, '/login')
    assert.equal(location.searchParams.get('next'), '/music')
  }
})

test('认证页面和认证 API 保持公开，静态资源与上传资源保持公开', async () => {
  for (const path of ['/login', '/register', '/forgot-password', '/reset-password', '/user-agreement', '/api/auth/login', '/fonts/site.ttf', '/uploads/profile/avatar.png']) {
    const response = await middleware(makeRequest(path))
    assert.equal(response.status, 200, path)
    assert.equal(response.headers.get('location'), null, path)
  }
})

test('middleware只确认登录，后台细粒度权限交给服务端 guard', async () => {
  const userToken = await createToken({ role: 'USER' })
  const pageResponse = await middleware(makeRequest('/admin', userToken))
  assert.equal(pageResponse.status, 200)
  assert.equal(pageResponse.headers.get('location'), null)

  const apiResponse = await middleware(makeRequest('/api/admin/users', userToken))
  assert.equal(apiResponse.status, 200)
  assert.equal(apiResponse.headers.get('location'), null)
  assert.match(readFileSync('components/AdminAccess.tsx', 'utf8'), /hasAdminPermission/)
})

test('管理员 JWT 可以通过 middleware 进入 admin 路由，登录 next 不允许外站或反斜杠', async () => {
  const adminToken = await createToken({ role: 'ADMIN' })
  const pageResponse = await middleware(makeRequest('/admin', adminToken))
  assert.equal(pageResponse.status, 200)

  const middlewareSource = readFileSync('middleware.ts', 'utf8')
  const loginSource = readFileSync('app/login/LoginForm.tsx', 'utf8')
  assert.match(middlewareSource, /jwtVerify\(token, jwtSecret, \{ algorithms: \['HS256'\] \}\)/)
  assert.match(middlewareSource, /payload\.id/)
  assert.match(loginSource, /normalizeStoredInternalPath/)
  assert.equal(normalizeStoredInternalPath('/admin'), '/admin')
  assert.equal(normalizeStoredInternalPath('//evil.example/admin'), null)
  assert.equal(normalizeStoredInternalPath('https://evil.example/admin'), null)
  assert.equal(normalizeStoredInternalPath('https://localhost:3000/admin'), '/admin')
})
test('定时发布内部 API 只绕过浏览器会话层，仍要求专用任务密钥', async () => {
  const path = '/api/internal/daily-jobs/scheduled-post-publication'
  const reachable = await middleware(makeMutationRequest(path, 'POST'))
  assert.equal(reachable.status, 200, 'cron can reach the route-level DAILY_JOB_SECRET check without a browser cookie')

  const unrelated = await middleware(makeMutationRequest('/api/internal/daily-jobs/activity-auto-checkin', 'POST'))
  assert.equal(unrelated.status, 401, 'other internal job routes remain protected by the normal session middleware')

  const previousSecret = process.env.DAILY_JOB_SECRET
  try {
    delete process.env.DAILY_JOB_SECRET
    const unconfigured = await runScheduledPostPublicationJob(new Request('https://ecfc.fans' + path, { method: 'POST' }))
    assert.equal(unconfigured.status, 503)
    process.env.DAILY_JOB_SECRET = 'middleware-test-job-secret'
    const unauthorized = await runScheduledPostPublicationJob(new Request('https://ecfc.fans' + path, { method: 'POST', headers: { 'x-daily-job-secret': 'wrong-secret' } }))
    assert.equal(unauthorized.status, 403)
  } finally {
    if (previousSecret === undefined) delete process.env.DAILY_JOB_SECRET
    else process.env.DAILY_JOB_SECRET = previousSecret
  }
})

test('market cron routes bypass cookie auth only and still require their independent job secret',async()=>{
 const old=process.env.DAILY_JOB_SECRET;process.env.DAILY_JOB_SECRET='isolated-market-secret-test'
 try{
  for(const path of ['/api/internal/daily-jobs/frame-creator-revenue','/api/internal/daily-jobs/frame-studio-maintenance']){
   const allowed=await middleware(makeMutationRequest(path,'POST'));assert.equal(allowed.headers.get('x-middleware-next'),'1')
  }
  const revenue=await import('../app/api/internal/daily-jobs/frame-creator-revenue/route'),maintenance=await import('../app/api/internal/daily-jobs/frame-studio-maintenance/route')
  for(const handler of [revenue.POST,maintenance.POST]){
   assert.equal((await handler(new Request('http://localhost/job',{method:'POST'}))).status,403)
   assert.equal((await handler(new Request('http://localhost/job',{method:'POST',headers:{'x-daily-job-secret':'incorrect'}}))).status,403)
  }
  assert.equal((await middleware(makeMutationRequest('/api/internal/daily-jobs/frame-creator-revenue/other','POST'))).status,401)
 }finally{if(old===undefined)delete process.env.DAILY_JOB_SECRET;else process.env.DAILY_JOB_SECRET=old}
})

test('only known bundled public fonts receive short revalidating cache headers', async () => {
  for (const path of ['/fonts/museum-signature-name.woff2', '/fonts/museum-signature-brand.woff2', '/fonts/SourceHanSerifSC-SemiBold.ttf']) {
    const response = await middleware(makeRequest(path))
    assert.equal(response.headers.get('cache-control'), 'public, max-age=3600, must-revalidate', path)
    assert.equal(response.headers.get('set-cookie'), null, path)
  }
  for (const path of ['/fonts/unknown.woff2', '/uploads/profile/avatar.png', '/api/auth/login', '/api/health/live']) {
    const response = await middleware(makeRequest(path))
    assert.match(response.headers.get('cache-control') ?? '', /no-store/, path)
  }
})

test('Native notification summary GET and explicit clear DELETE admit exact paths only; origin protections stay active', async () => {
  for (const [path,method] of [['/api/notifications/unread-summary','GET'],['/api/notifications','DELETE']]) {
    const bearer=await middleware(makeMutationRequest(path,method,{bearer:'route-must-verify-invalid-token'}))
    assert.equal(bearer.headers.get('x-middleware-next'),'1')
    assert.equal((await middleware(makeMutationRequest(path,method))).status,401)
  }
  for (const [path,method] of [['/api/notifications/unread-summary','DELETE'],['/api/notifications/unread-summary','POST'],['/api/notifications/unread-summary','PATCH'],['/api/notifications/unread-summary/more','GET'],['/api/notifications/unknown','DELETE'],['/api/notifications','POST']])
    assert.equal((await middleware(makeMutationRequest(path,method,{bearer:'invalid-token'}))).status,401)
  const crossSite=new NextRequest('https://ecfc.fans/api/notifications',{method:'DELETE',headers:{authorization:'Bearer invalid-token',origin:'https://other.invalid','sec-fetch-site':'cross-site'}})
  const blocked=await middleware(crossSite)
  assert.equal(blocked.status,403)
  assert.equal((await blocked.json()).code,'CSRF_BLOCKED')
})
test('owner notification paths retain private cache headers after middleware without altering other paths',async()=>{
  for(const [path,method] of [
    ['/api/notifications/unread-summary','GET'],['/api/notifications/unread-count','GET'],['/api/notifications','GET'],
    ['/api/notifications','DELETE'],['/api/notifications/fixture/read','POST'],
  ]){
    for(const auth of [{bearer:'route-authentication-required'},{}]){
      const result=await middleware(makeMutationRequest(path,method,auth))
      assert.equal(result.status,auth.bearer?200:401)
      assert.match(result.headers.get('cache-control')||'',/private.*no-store/)
      assert.match(result.headers.get('vary')||'',/Cookie/i)
      assert.match(result.headers.get('vary')||'',/Authorization/i)
    }
  }
  const crossSite=new NextRequest('https://ecfc.fans/api/notifications',{method:'DELETE',headers:{authorization:'Bearer invalid-token',origin:'https://other.invalid','sec-fetch-site':'cross-site'}})
  const blocked=await middleware(crossSite)
  assert.equal(blocked.status,403)
  assert.equal((await blocked.json()).code,'CSRF_BLOCKED')
  for(const value of ['Origin','Referer','Sec-Fetch-Site','Cookie','Authorization'])assert.ok(blocked.headers.get('vary')?.includes(value))
  for(const [path,method] of [['/api/notifications/unread-summary','POST'],['/api/notifications/other','DELETE'],['/api/feedback','GET']]){
    const result=await middleware(makeMutationRequest(path,method,{bearer:'invalid-token'}))
    assert.doesNotMatch(result.headers.get('cache-control')||'',/private/)
  }
})