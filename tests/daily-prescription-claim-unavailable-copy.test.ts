import assert from 'node:assert/strict'
import Module from 'node:module'
import { after, before, test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const claimUnavailable = '医生还未上班，请稍后再来'
const originalUnavailable = '抽奖服务暂时不可用，请稍后再试'
const authUnavailable = '登录服务暂时不可用，请稍后再试'
const issueError = new Error('fixture issue service failure')
const authError = new Error('fixture auth service failure')
const state = {
  issueError: null as Error | null, statusError: null as Error | null,
  authError: null as Error | null, authStatus: 200, originOk: true, busy: false,
  calls: 0, releases: 0,
}
const statusData = { hasDrawn: false, remainingCount: 1, totalPoints: 30, draw: null }
const issuedData = { created: false, draw: { dateKey: '2026-12-27', points: 7, totalPoints: 37 } }
const json = (body: object, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
})
const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
const originalLoad = loader._load
let route: typeof import('../app/api/entertainment/daily-draw/route')
const request = (method: 'GET' | 'POST') => new Request('http://fixture.invalid/api/entertainment/daily-draw', { method })

before(async () => {
  loader._load = function (name, parent, main) {
    if (name === '@/lib/daily-action-badge-event') return { kickDailyActionBadgeSweep: () => undefined }
    if (name === '@/lib/daily-mutation-admission') return {
      dailyMutationAdmission: { acquire: async () => state.busy ? null : () => { state.releases++ } },
    }
    if (name === '@/lib/auth') return { isAuthServiceUnavailableError: (error: unknown) => error === authError }
    if (name === '@/lib/entertainment') return {
      issueEntertainmentDailyDraw: async () => {
        state.calls++
        if (state.issueError) throw state.issueError
        return issuedData
      },
      getEntertainmentDailyDrawStatus: async () => {
        if (state.statusError) throw state.statusError
        return statusData
      },
    }
    if (name === '@/lib/security') return {
      rejectInvalidRequestOrigin: () => state.originOk ? null : json({}, 403),
      requireRequestUser: async () => {
        if (state.authError) throw state.authError
        if (state.authStatus !== 200) return { user: null, response: json({ message: 'fixture auth response' }, state.authStatus) }
        return { user: { id: 'fixture-prescription-user' }, response: null }
      },
      unauthenticatedResponse: (_message: string, _unused: unknown, body: object) => json(body, 401),
    }
    return originalLoad.call(this, name, parent, main)
  }
  route = await import('../app/api/entertainment/daily-draw/route')
})
after(() => { loader._load = originalLoad })

test('actual daily prescription route changes only POST generic service-failure copy and keeps error object/status', async () => {
  const logs: unknown[][] = []
  const originalError = console.error
  console.error = (...args: unknown[]) => { logs.push(args) }
  try {
    state.issueError = issueError
    const failed = await route.POST(request('POST'))
    assert.equal(failed.status, 500)
    assert.deepEqual(await failed.json(), { ok: false, data: null, error: claimUnavailable })
    assert.deepEqual(logs[0], ['[entertainment.dailyDraw.post]', issueError])
    assert.equal(state.releases, 1)

    state.statusError = issueError
    const readFailed = await route.GET(request('GET'))
    assert.equal(readFailed.status, 500)
    assert.deepEqual(await readFailed.json(), { ok: false, data: null, error: originalUnavailable })
    assert.deepEqual(logs[1], ['[entertainment.dailyDraw.get]', issueError])

    state.issueError = authError
    const authFailure = await route.POST(request('POST'))
    assert.equal(authFailure.status, 503)
    assert.deepEqual(await authFailure.json(), { ok: false, data: null, error: authUnavailable })
    assert.deepEqual(logs[2], ['[entertainment.dailyDraw.post]', authError])
    assert.equal(state.releases, 2)

    state.issueError = null
    state.statusError = null
    const successful = await route.POST(request('POST'))
    assert.equal(successful.status, 200)
    assert.deepEqual(await successful.json(), { ok: true, data: {
      ...issuedData, todayDateKey: issuedData.draw.dateKey, hasDrawn: true, remainingCount: 0,
    }, error: null })
    assert.equal(state.releases, 3)
    const calls = state.calls

    state.busy = true
    const busy = await route.POST(request('POST'))
    assert.equal(busy.status, 503)
    assert.equal(busy.headers.get('Retry-After'), '2')
    const busyBody = await busy.json()
    assert.equal(busyBody.code, 'DAILY_MUTATION_BUSY')
    assert.notEqual(busyBody.error, claimUnavailable)
    assert.equal(state.calls, calls)
    state.busy = false

    state.authStatus = 401
    const unauthorized = await route.POST(request('POST'))
    assert.equal(unauthorized.status, 401)
    assert.notEqual((await unauthorized.json()).error, claimUnavailable)
    state.authStatus = 503
    const authResponse = await route.POST(request('POST'))
    assert.equal(authResponse.status, 503)
    assert.deepEqual(await authResponse.json(), { message: 'fixture auth response' })
    state.authStatus = 200

    state.originOk = false
    const crossSite = await route.POST(request('POST'))
    assert.equal(crossSite.status, 403)
    assert.notEqual((await crossSite.json()).error, claimUnavailable)
    assert.equal(state.calls, calls)
    assert.equal(state.releases, 3)
  } finally {
    console.error = originalError
    Object.assign(state, { issueError: null, statusError: null, authError: null, authStatus: 200, originOk: true, busy: false })
  }
})

test('real prescription UI displays exact route message and enables a manual retry, preserving a distinct busy error', {
  skip: process.env.DAILY_PRESCRIPTION_COPY_BROWSER_QA !== '1', timeout: 60_000,
}, async () => {
  const originalError = console.error
  console.error = () => undefined
  state.issueError = issueError
  const first = await route.POST(request('POST'))
  state.issueError = null
  state.busy = true
  const second = await route.POST(request('POST'))
  state.busy = false
  console.error = originalError
  const firstBody = await first.json()
  const secondBody = await second.json()
  const bundle = await buildFixtureBundle(`
    import { createElement } from 'react'
    import { createRoot } from 'react-dom/client'
    import { DailyPrescriptionDetail } from './components/games/DailyPrescriptionDetail'
    createRoot(document.getElementById('root')).render(createElement(DailyPrescriptionDetail))
  `)
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
      try {
        await serveShell(context, bundle.css)
        let posts = 0
        await context.route('http://post-qa.test/api/**', async intercepted => {
          const path = new URL(intercepted.request().url()).pathname
          if (path === '/api/entertainment/daily-draw') {
            if (intercepted.request().method() === 'POST') {
              posts++
              await intercepted.fulfill({ status: posts === 1 ? first.status : second.status, json: posts === 1 ? firstBody : secondBody })
              return
            }
            return intercepted.fulfill({ json: { ok: true, data: statusData } })
          }
          if (path === '/api/profile/prescription-theme') return intercepted.fulfill({ json: { theme: 'CLASSIC' } })
          if (path === '/api/entertainment/daily-draw/history') return intercepted.fulfill({ json: { ok: true, data: { records: [], pagination: { page: 1, pageSize: 6, total: 0, totalPages: 1, hasPrevious: false, hasNext: false } } } })
          return intercepted.fulfill({ status: 503, json: { ok: false } })
        })
        const page = await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({ content: bundle.js })
        const button = page.getByRole('button', { name: '领取今日处方', exact: true })
        await button.click()
        const alert = page.locator('.daily-prescription-error')
        await alert.getByText(claimUnavailable, { exact: true }).waitFor()
        assert.equal(await alert.textContent(), claimUnavailable)
        assert.equal(await button.isEnabled(), true)
        assert.equal(posts, 1)
        await button.click()
        await alert.getByText(secondBody.error, { exact: true }).waitFor()
        assert.equal(await alert.textContent(), secondBody.error)
        assert.equal(await button.isEnabled(), true)
        assert.equal(posts, 2)
      } finally { await context.close() }
    } finally { await browser.close() }
  }
})
