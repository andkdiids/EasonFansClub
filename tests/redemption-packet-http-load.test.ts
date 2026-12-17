import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer, request as sendHttp } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { matchedProbeSlots, matchedWaveCount, selectMatchedProbeSlots } from './fixtures/packet-qa-matched-window.mjs'
import { createMysqlCpuReader, mysqlCpuDelta } from './fixtures/packet-qa-mysql-cgroup.mjs'
import { directHistoryControl, safeCoverage, verifyCoverage } from './fixtures/packet-phase-coverage.mjs'
import { qaJsonResponse } from './fixtures/packet-qa-json-response.mjs'

const qa = process.env.PACKET_LOAD_QA_DATABASE_URL
test('packet HTTP burst with a concurrent authenticated notifications probe', { skip: !qa, timeout: 600_000 }, async t => {
  const url = new URL(qa!)
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/redemption_packet_load_qa')
  assert.equal(url.search, '', 'Use a plain disposable database URL without overrides')
  assert.equal(process.env.PACKET_LOAD_QA_ACK, 'disposable-local-database')
  url.searchParams.set('connection_limit', '4')
  url.searchParams.set('pool_timeout', '2')
  process.env.DATABASE_URL = url.toString()
  const realEdge = Number(process.env.PACKET_LOAD_QA_REAL_EDGE_PORT || 0)
  if (realEdge) {
    assert.ok([8080, 8081].includes(realEdge))
    assert.ok(process.env.MOBILE_ACCESS_TOKEN_SECRET?.startsWith('qa-hosted-'))
    assert.ok(process.env.REDEMPTION_PACKET_SECRET?.startsWith('qa-hosted-'))
  } else {
    process.env.MOBILE_ACCESS_TOKEN_SECRET = randomUUID() + randomUUID()
    process.env.REDEMPTION_PACKET_SECRET = randomUUID() + randomUUID()
  }
  process.env.TRUSTED_CLIENT_IP_SOURCE = 'nginx'
  const standalone = process.env.PACKET_LOAD_QA_STANDALONE === '1'
  const edge = process.env.PACKET_LOAD_QA_EDGE === '1'
  assert.ok(!edge || standalone, 'QA edge requires a standalone packet process')
  const split = process.env.PACKET_LOAD_QA_SPLIT === '1'
  assert.ok(!realEdge || !standalone && !edge && !split)
  assert.ok(!split || edge, 'Split QA requires the standalone runtime and QA edge')
  const profile = process.env.PACKET_LOAD_QA_PROFILE
  if (profile === 'phase-preflight' || profile === 'cpu-preflight' || profile === 'app-wait-preflight') assert.equal(realEdge, 8080, 'preflight requires isolated split localhost edge')
  const matched = realEdge !== 0 && profile === 'matched10'
  const cpuWindowFile = matched && process.env.PACKET_LOAD_QA_CPU_WINDOWS === '1' ? process.env.PACKET_LOAD_QA_CPU_WINDOW_FILE : undefined
  const cpuWindows: { wave: number; window: 'idle' | 'mixed'; startEpochMs: number; endEpochMs: number }[] = []
  if (cpuWindowFile) t.after(() => {
    try { writeFileSync(cpuWindowFile, JSON.stringify(cpuWindows), { mode: 0o600 }) }
    catch { console.log(JSON.stringify({ phase: 'qa-cpu-windows', status: 'unsupported', reason: 'artifact-unavailable' })) }
  })
  const appWaitSampling = matched && process.env.PACKET_LOAD_QA_APP_WAIT === '1'
  const dense = realEdge !== 0 && (matched || profile === 'paired100')
  const workload = matched ? 'matched10-requires-all-commits' : 'equal-offered-not-matched-commits'
  const sizes = (process.env.PACKET_LOAD_QA_SIZES || '50,100').split(',').map(Number)
  assert.ok(sizes.every(n => matched ? n === 10 : [50, 100, 300, 500, 1200, 2000].includes(n)))
  if (matched) assert.equal(sizes.length, matchedWaveCount, 'matched10 requires the predeclared series')

  const [{ POST }, { GET }, { createMobileAccessToken }, { createPacket }, { prisma }] = await Promise.all([
    import('../app/api/redemption-codes/packets/route'),
    import('../app/api/notifications/unread-count/route'),
    import('../lib/mobile-auth'),
    import('../lib/redemption-packets'),
    import('../lib/prisma'),
  ])
  const db = new PrismaClient()
  const users: string[] = [], packets: string[] = []
  const ip = (i: number) => `11.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`
  let probeBoard: { id: string; slug: string } | undefined, probePost: string | undefined
  let packetUpstream: string | undefined, edgeActive = 0, edgeForwarded = 0, edgeRejected = 0
  const server = createServer(async (req, res) => {
    try {
      const target = new URL(req.url || '/', 'http://127.0.0.1')
      // QA-only edge: reject before reading/forwarding a new claim once the
      // private upstream is full. No automatic retries and no product config.
      if (edge && !split && req.method === 'POST' && target.pathname === '/api/redemption-codes/packets') {
        if (edgeActive >= 10) {
          edgeRejected++
          req.resume()
          res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '3', 'Connection': 'close' })
          res.end('{"ok":false,"code":"PACKET_BUSY"}')
          return
        }
        const length = Number(req.headers['content-length'])
        if (!packetUpstream || !Number.isSafeInteger(length) || length < 0 || length > 8192 || req.headers['transfer-encoding']) {
          req.resume()
          res.writeHead(413, { 'Content-Type': 'application/json', 'Connection': 'close' })
          res.end('{"code":"QA_EDGE_BODY_REJECTED"}')
          return
        }
        edgeForwarded++
        edgeActive++
        const cleanup = () => { edgeActive-- }
        try {
          await new Promise<void>((resolve, reject) => {
            res.once('close', resolve)
            const upstream = sendHttp(packetUpstream + target.pathname, {
              method: 'POST', agent: false,
              headers: {
                'content-length': length,
                'content-type': req.headers['content-type'] || 'application/json',
                authorization: req.headers.authorization || '',
                'x-ecfc-client-ip': req.headers['x-ecfc-client-ip'] || '',
              },
            }, result => {
              res.writeHead(result.statusCode || 502, result.headers)
              result.once('error', reject)
              result.pipe(res)
            })
            upstream.once('error', reject)
            upstream.setTimeout(26_000, () => upstream.destroy(new Error('QA upstream timeout')))
            res.once('close', () => { if (!res.writableFinished) upstream.destroy() })
            req.pipe(upstream)
          })
        } catch {
          res.destroy()
        } finally {
          cleanup()
        }
        return
      }
      const headers = new Headers()
      for (const [name, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(name, value)
      const body = []
      for await (const chunk of req) body.push(chunk as Buffer)
      const request = new Request(target, { method: req.method, headers, body: body.length ? Buffer.concat(body) : undefined })
      const response = req.method === 'POST' && target.pathname === '/api/redemption-codes/packets' ? await POST(request)
        : req.method === 'GET' && target.pathname === '/api/notifications/unread-count' ? await GET(request)
          : new Response(null, { status: 404 })
      res.writeHead(response.status, Object.fromEntries(response.headers))
      res.end(Buffer.from(await response.arrayBuffer()))
    } catch {
      res.writeHead(500, { 'Content-Type': 'application/json' })
      res.end('{"code":"QA_ADAPTER_ERROR"}')
    }
  })
  await db.$connect()
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen({ port: 0, host: '127.0.0.1', backlog: 2048 }, resolve) })
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    let base = `http://127.0.0.1:${address.port}`
    let packetBase = base
    if (standalone) {
      const reservation = createServer()
      await new Promise<void>((resolve, reject) => {
        reservation.once('error', reject)
        reservation.listen(0, '127.0.0.1', resolve)
      })
      const packetAddress = reservation.address()
      assert.ok(packetAddress && typeof packetAddress !== 'string')
      await new Promise<void>(resolve => reservation.close(() => resolve()))
      packetBase = 'http://127.0.0.1:' + packetAddress.port
      packetUpstream = packetBase
      const packetChild = spawn(process.execPath, ['scripts/packet-http.mjs'], {
        env: {
          ...process.env, PACKET_HTTP_PORT: String(packetAddress.port), PACKET_HTTP_ISOLATED_BUILD: '1',
          JWT_SECRET: randomUUID() + randomUUID(), NEXT_TELEMETRY_DISABLED: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let log = ''
      function appendLog(data: Buffer) { log = (log + String(data)).slice(-8192) }
      packetChild.stdout.on('data', appendLog)
      packetChild.stderr.on('data', appendLog)
      t.after(async () => {
        if (packetChild.exitCode === null && packetChild.signalCode === null) {
          const exit = once(packetChild, 'exit')
          packetChild.kill()
          await exit
        }
      })
      for (let i = 0; ; i++) {
        assert.ok(packetChild.exitCode === null && i < 120, 'standalone readiness failed: ' + log)
        const health = await fetch(packetBase + '/healthz', { signal: AbortSignal.timeout(300), redirect: 'manual' }).catch(() => null)
        if (health?.ok && (await health.json()).service === 'redemption-packet-http') break
        await sleep(300)
      }
    }
    if (split) {
      async function spawnAdapter(role: 'edge' | 'notifications') {
        const child = spawn(process.execPath, ['--import', 'tsx', 'tests/fixtures/packet-load-http-child.ts'], {
          env: { ...process.env, PACKET_LOAD_QA_CHILD: role, PACKET_LOAD_QA_UPSTREAM: packetBase },
          stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        })
        t.after(async () => {
          if (child.exitCode === null && child.signalCode === null) {
            const exited = once(child, 'exit')
            child.kill()
            await exited
          }
        })
        const [message] = await once(child, 'message', { signal: AbortSignal.timeout(30_000) })
        assert.ok(message && Number.isSafeInteger(message.port))
        return 'http://127.0.0.1:' + message.port
      }
      const [separateEdge, separateNotifications] = await Promise.all([spawnAdapter('edge'), spawnAdapter('notifications')])
      packetBase = separateEdge
      base = separateNotifications
    }
    if (realEdge) base = packetBase = 'http://127.0.0.1:' + realEdge
    const expiry = new Date(Date.now() + 30 * 60_000)
    const run = 'packet-load-' + randomUUID()
    const claimantCount = matched ? sizes.reduce((total, size) => total + size, 0) : Math.max(...sizes)
    const fixtures = Array.from({ length: claimantCount + 11 }, (_, i) => ({ id: randomUUID(), sid: randomUUID(), name: `${run}-${i}`, i }))
    users.push(...fixtures.map(u => u.id))
    await db.user.createMany({ data: fixtures.map(u => ({ id: u.id, username: u.name, usernameNormalized: u.name, nickname: u.name, passwordHash: 'synthetic-only', points: 0, status: 'ACTIVE' })) })
    await db.profile.createMany({ data: fixtures.map(u => ({ userId: u.id, displayName: u.name })) })
    await db.mobileAuthSession.createMany({ data: fixtures.map(u => ({ id: u.sid, userId: u.id, refreshTokenHash: randomUUID(), expiresAt: expiry })) })
    if (realEdge) {
      probeBoard = await db.board.create({ data: { name: run, slug: run, postCount: 1 }, select: { id: true, slug: true } })
      const post = await db.post.create({ data: { authorId: users[0], boardId: probeBoard.id, title: run, content: 'Synthetic load fixture' }, select: { id: true } })
      probePost = post.id
    }
    const expectedNoticeCounts = (matched || profile === 'phase-preflight' || profile === 'cpu-preflight' || profile === 'app-wait-preflight') ? await (async () => {
      const now = Date.now()
      const publishedAt = new Date(now - 3_600_000)
      const future = new Date(now + 3_600_000)
      const seed = (link: string | null) => ({
        id: randomUUID(), title: run, content: 'Synthetic notification benchmark', link,
        createdById: users[0], publishedAt, publishAt: publishedAt,
      })
      const read = seed('/feedback/qa-read')
      const rows = [
        read, seed('/feedback/qa-unread'), seed(null), seed('/qa-system'),
        { ...seed(null), expireAt: publishedAt },
        { ...seed(null), publishAt: future },
        { ...seed(null), published: false },
        { ...seed(null), type: 'UPDATE' as const },
      ]
      await db.systemNotification.createMany({ data: rows })
      const probeIds = users.slice(1, 11)
      await db.systemNotificationRead.createMany({ data: probeIds.filter((_, i) => i % 2 === 0).map(userId => ({ userId, notificationId: read.id })) })
      return probeIds.map((_, i) => i % 2 === 0 ? 3 : 4)
    })() : undefined
    const people = await Promise.all(fixtures.map(async u => ({ ...u, token: await createMobileAccessToken(u.id, u.sid) })))
    const qaBrowserCookies = realEdge ? await Promise.all(people.slice(1, 11).map(async user => {
      const { authCookieName, createSessionToken } = await import('../lib/auth')
      const { uid } = await db.user.findUniqueOrThrow({ where: { id: user.id }, select: { uid: true } })
      const jwt = await createSessionToken({ id: user.id, uid, username: user.name, nickname: user.name, role: 'USER' })
      return authCookieName + '=' + jwt
    })) : []
    const realProbeDriver = realEdge ? spawn(process.execPath, ['tests/fixtures/packet-load-independent-probes.mjs'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }) : null
    if (realProbeDriver) {
      t.after(() => { realProbeDriver.kill() })
      const [ready] = await once(realProbeDriver, 'message', { signal: AbortSignal.timeout(10_000) })
      assert.equal(ready, 'ready')
    }
    type RequestBody = { password: string; requestKey: string; action: 'CLAIM' }
    function request(user: (typeof people)[number], body?: RequestBody, overrideBase?: string, wave = false) {
      return qaJsonResponse(() => fetch((overrideBase ?? (body && (!edge || split) ? packetBase : base)) + (body ? '/api/redemption-codes/packets' : '/api/notifications/unread-count'), {
        method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(body ? 30_000 : 2_000),
        headers: { Authorization: 'Bearer ' + user.token, 'Content-Type': 'application/json', 'X-ECFC-Client-IP': ip(user.i + 1), ...(realEdge ? { 'X-QA-Client-IP': ip(user.i + 1), ...(wave ? { 'X-QA-Load-Wave': '1' } : {}) } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      }))
    }
    type ProbeRow = { slot?: number; kind?: string; startedAt: number; lagMs?: number; status: number; ms: number; json: { code?: string; count?: number }; valid?: boolean }
    async function probe(start = performance.now(), at = Date.now() + (realEdge ? 250 : 0), timing?: {wave: number; phase: 'idle' | 'mixed'}): Promise<ProbeRow[]> {
      if (realProbeDriver) {
        const received = once(realProbeDriver, 'message', { signal: AbortSignal.timeout(10_000) })
        realProbeDriver.send({ port: realEdge, tokens: people.slice(1, 11).map(u => u.token), cookies: qaBrowserCookies, at, dense, expectedNoticeCounts, board: probeBoard?.slug, post: probePost, ...(appWaitSampling ? {timing} : {}) })
        const [message] = await received
        assert.ok(Array.isArray(message.rows), String(message.failure || 'Invalid probe response'))
        return message.rows
      }
      return Promise.all(Array.from({ length: 60 }, async (_, i) => {
        await sleep(Math.max(0, 100 * i - (performance.now() - start)))
        const startedAt = performance.now() - start
        return { startedAt, ...await request(people[1 + i % 10]) }
      }))
    }
    function stats(rows: { ms: number; status: number; json: { code?: string } }[]) {
      const durations = rows.map(row => row.ms).sort((a,b) => a-b)
      const percentile = (p: number) => durations[Math.ceil(durations.length*p)-1]
      const outcomes: Record<string, number> = {}
      for (const row of rows) { const key = row.status + (row.json.code ? ':' + row.json.code : ''); outcomes[key] = (outcomes[key] || 0) + 1 }
      return { p50: percentile(.50), p95: percentile(.95), p99: percentile(.99), outcomes }
    }
    const probeValid = (r: ProbeRow) => r.status === 200 && (realEdge ? r.valid === true : typeof r.json.count === 'number')
    if (realEdge) {
      const direct = await request(people[1], undefined, 'http://127.0.0.1:3000')
      const proxy = await request(people[1])
      function describe(result: typeof direct) {
        return { status: result.status, issue: result.issue, code: String(result.json.code || '').slice(0, 40), ms: result.ms, validCount: Number.isInteger(result.json.count) }
      }
      console.log(JSON.stringify({ phase: 'seeded-auth-preflight', realEdge, direct: describe(direct), proxy: describe(proxy) }))
      assert.ok(direct.status === 200 && !direct.issue && (expectedNoticeCounts ? direct.json.count === expectedNoticeCounts[0] : Number.isInteger(direct.json.count)), 'seeded notification authentication must succeed directly on real Next')
      assert.ok(proxy.status === 200 && !proxy.issue && (expectedNoticeCounts ? proxy.json.count === expectedNoticeCounts[0] : Number.isInteger(proxy.json.count)), 'same seeded authentication must succeed through real Nginx')
    } else {
      const direct = await request(people[1])
      assert.ok(direct.status === 200 && !direct.issue && Number.isInteger(direct.json.count), 'real notification auth must succeed before the benchmark')
    }
    if (profile === 'app-wait-preflight') {
      assert.equal(process.env.PACKET_LOAD_QA_APP_WAIT, '1')
      assert.ok(probeBoard && probePost && expectedNoticeCounts)
      await db.like.create({ data: { postId: probePost, userId: people[1].id } })
      const unread = await qaJsonResponse(() => fetch(base + '/api/notifications/unread-count', {
        headers: { Authorization: 'Bearer ' + people[1].token, 'X-QA-Route-Wait': 'control' },
        redirect: 'manual', signal: AbortSignal.timeout(2000),
      }))
      const feed = await fetch(base + '/api/forum/feed?page=1&pageSize=5&board=' + encodeURIComponent(probeBoard.slug), {
        headers: { Cookie: qaBrowserCookies[0], 'X-QA-Route-Wait': 'control' },
        redirect: 'manual', signal: AbortSignal.timeout(2000),
      })
      assert.ok(unread.status === 200 && !unread.issue && unread.json.count === expectedNoticeCounts[0])
      const payload = await feed.json() as { page?: number; posts?: { id?: string; likedByMe?: boolean }[] }
      assert.ok(feed.status === 200 && payload.page === 1 && Array.isArray(payload.posts) && payload.posts.some(item => item.id === probePost && item.likedByMe === true))
      return // No packet creation, claim traffic, observer SQL or timed waves.
    }
    if (profile === 'cpu-preflight') {
      const readCpu=createMysqlCpuReader({env:process.env})
      const before=readCpu()
      if (before.status!=='observed') {
        console.log(JSON.stringify({phase:'qa-mysql-cpu-preflight',...before}))
        assert.fail('INCONCLUSIVE: isolated MySQL cgroup provenance or counters unavailable')
      }
      // One bounded SQL-only positive control, no packet, balance or ledger writes.
      await db.$queryRaw`SELECT BENCHMARK(20000, SHA2('packet-qa-cpu-fixture',256)) AS operated`
      await sleep(20)
      const result=mysqlCpuDelta(before,readCpu())
      console.log(JSON.stringify({phase:'qa-mysql-cpu-preflight',...result}))
      assert.ok(result.status==='observed' && result.usage_usec>0 && result.quotaMicros===result.periodMicros,
        'INCONCLUSIVE: MySQL service must show positive CPU and the configured 1-core quota')
      return // Hard exit before packet creation or timed claims; digest preflight remains independent.
    }
    if (profile === 'phase-preflight') {
      assert.ok(realEdge && probeBoard && probePost, 'coverage preflight requires a seeded loopback edge')
      const seededBoard=probeBoard.slug, seededPost=probePost
      const observerUrl=new URL(qa!)
      observerUrl.searchParams.set('connection_limit','1')
      observerUrl.searchParams.set('connect_timeout','2')
      observerUrl.searchParams.set('pool_timeout','2')
      const observer=new PrismaClient({datasources:{db:{url:observerUrl.href}},log:[]})
      const diag=await verifyCoverage({
        snapshot:()=>safeCoverage({env:process.env,db:observer}),
        preparedRead:()=>directHistoryControl({env:process.env,db}),
        notificationRead:async()=>{
          const result=await request(people[4])
          assert.equal(result.status,200)
          assert.ok(!result.issue && expectedNoticeCounts && result.json.count === expectedNoticeCounts[3])
        },
        forumRead:async()=>{
          const target=base+'/api/forum/feed?page=1&pageSize=5&board='+encodeURIComponent(seededBoard)
          const result=await qaJsonResponse(()=>fetch(target,{headers:{Cookie:qaBrowserCookies[3]},signal:AbortSignal.timeout(2000)}))
          assert.equal(result.status,200)
          assert.ok(!result.issue && Array.isArray(result.json.posts) && result.json.posts.some((item: { id?: string })=>item.id===seededPost))
        },
      }).finally(()=>observer.$disconnect())
      console.log(JSON.stringify(diag))
      assert.ok(diag.covered, 'INCONCLUSIVE: digest coverage not proven on actual prepared and HTTP reads')
      return // Preflight never creates a packet or issues a claim.
    }
    const latencyGates: boolean[] = []
    const pairs = new Map<string, { mixed: ProbeRow[]; idle: ProbeRow[]; waves: number }>()
    let waveIndex = 0
    const claimResults: Awaited<ReturnType<typeof request>>[] = []
    const dispatchLags: number[] = []
    let completedWaveMilliseconds = 0
    for (const size of sizes) {
      const idleAfter = dense && waveIndex++ % 2 === 1
      await Promise.all(people.slice(1, 11).map(user => request(user)))
      const idleProbe = async () => {
        const timing = appWaitSampling ? {wave: waveIndex, phase: 'idle' as const} : undefined
        if (!cpuWindowFile) return probe(undefined, undefined, timing)
        const startEpochMs = Date.now()
        const rows = await probe(undefined, undefined, timing)
        cpuWindows.push({ wave: waveIndex, window: 'idle', startEpochMs, endEpochMs: Date.now() })
        return rows
      }
      let baseline = idleAfter ? [] : await idleProbe()
      if (!matched) assert.ok(baseline.every(probeValid))
      const password = 'qa-' + randomUUID()
      const budget = size * 7
      const packet = await createPacket(people[0].id, { name: run, password, expiryMode: 'UNTIL_SOLD_OUT', totalSlots: size, publish: true, reward: { type: 'RANDOM_POINTS', budget, min: 3, max: 11, allocationMode: 'VARIED' } })
      packets.push(packet.id)
      // Avoid the real per-user/IP rate cap without altering the matched load schedule.
      const claimantOffset = 11 + (matched ? (waveIndex - 1) * size : 0)
      const usersForWave = people.slice(claimantOffset, claimantOffset + size)
      assert.equal(usersForWave.length, size)
      const before = new Map((await db.user.findMany({ where: { id: { in: usersForWave.map(u => u.id) } }, select: { id: true, points: true } })).map(u => [u.id, u.points]))
      const wave = usersForWave.map(user => ({ user, data: { password, requestKey: randomUUID(), action: 'CLAIM' as const } }))
      edgeForwarded = 0
      edgeRejected = 0
      const at = Date.now() + (realEdge ? 250 : 0)
      const burstStart = performance.now() + Math.max(0, at - Date.now())
      let burstElapsed = 0
      let firstDispatchedAt = Infinity, lastReturnedAt = -Infinity
      const [outcomes, mixed] = await Promise.all([sleep(Math.max(0, at - Date.now())).then(() => Promise.all(wave.map(async (a, i) => {
        const scheduledAt = at + (matched ? i * 40 : 0)
        if (matched) await sleep(Math.max(0, scheduledAt - Date.now()))
        if (matched) dispatchLags.push(Math.max(0, Date.now() - scheduledAt))
        firstDispatchedAt = Math.min(firstDispatchedAt, Date.now() - at)
        const row = await request(a.user, a.data, undefined, true)
        lastReturnedAt = Math.max(lastReturnedAt, Date.now() - at)
        return row
      }))).then(rows => {
        burstElapsed = Math.round(performance.now() - burstStart)
        return rows
      }), probe(burstStart, at, appWaitSampling ? {wave: waveIndex, phase: 'mixed'} : undefined)])
      if (cpuWindowFile) cpuWindows.push({ wave: waveIndex, window: 'mixed', startEpochMs: at, endEpochMs: Date.now() })
      if (split) {
        edgeForwarded = outcomes.filter(row => row.admission === 'forwarded').length
        edgeRejected = outcomes.filter(row => row.admission === 'rejected').length
      }
      if (idleAfter) baseline = await idleProbe()
      let matchedIdle: ProbeRow[] | undefined
      let matchedMixed: ProbeRow[] | undefined
      if (matched) {
        try {
          assert.ok([...baseline, ...mixed].every(probeValid), 'all paired requests must remain valid')
          matchedIdle = selectMatchedProbeSlots(baseline)
          matchedMixed = selectMatchedProbeSlots(mixed, firstDispatchedAt, lastReturnedAt)
        } catch (error) {
          const timings = (rows: ProbeRow[]) => rows.map(({ slot, startedAt, lagMs, status, valid }) =>
            ({ slot, dueMs: (slot ?? 0) * 20, actualMs: startedAt, lagMs, status, valid }))
          console.log(JSON.stringify({ phase: 'qa-matched-schedule-invalid', realEdge, wave: waveIndex,
            firstDispatchedAt, lastReturnedAt, idle: timings(baseline), mixed: timings(mixed) }))
          throw error
        }
      }
      assert.ok(baseline.every(probeValid), 'all paired idle requests must remain valid')
      const edgeAccounted = edgeForwarded + edgeRejected
      const overlap = matchedMixed ?? mixed.filter(r => dense
        ? r.startedAt >= firstDispatchedAt && r.startedAt < lastReturnedAt
        : r.startedAt < burstElapsed)
      const succeeded = outcomes.filter(r => r.status === 200)
      if (matched) {
        claimResults.push(...outcomes)
        completedWaveMilliseconds += lastReturnedAt - firstDispatchedAt
      }
      if (realEdge) for (const kind of ['notifications', 'forum']) {
        const samples = overlap.filter(r => r.kind === kind)
        const control = baseline.filter(r => r.kind === kind).slice(0, samples.length)
        if (dense) {
          const key = size + ':' + kind
          const group = pairs.get(key) ?? { mixed: [], idle: [], waves: 0 }
          const comparableIdle: ProbeRow[] = matchedIdle ?? baseline
          const idleBySlot = new Map(comparableIdle.filter(r => r.kind === kind).map(r => [r.slot, r]))
          for (const sample of samples) {
            const paired = idleBySlot.get(sample.slot)
            assert.ok(paired, 'missing idle sample at the identical scheduled slot')
            group.mixed.push(sample)
            group.idle.push(paired)
          }
          if (samples.length) group.waves++
          pairs.set(key, group)
          console.log(JSON.stringify({ realEdge, size, kind, wave: waveIndex, samples: samples.length, idleAfter, windowMs: lastReturnedAt - firstDispatchedAt, observed: samples.length ? stats(samples) : null }))
          continue
        }
        assert.ok(samples.length > 0, 'No overlapping samples for ' + kind)
        const observed = stats(samples), matchedBaseline = stats(control)
        latencyGates.push(observed.p95 <= matchedBaseline.p95 * 1.25)
        console.log(JSON.stringify({ realEdge, size, kind, samples: samples.length, matched: matchedBaseline, observed, within25Percent: latencyGates.at(-1) }))
      }
      console.log(JSON.stringify({ mode: realEdge ? (realEdge === 8080 ? 'real-nginx-split' : 'real-nginx-shared') : split ? 'qa-split-edge-packet-next' : edge ? 'qa-edge-packet-next' : standalone ? 'packet-next-separate-process' : process.env.REDEMPTION_PACKET_DB_ISOLATION === '1' ? 'dedicated-pool-same-process' : 'shared-pool-same-process', size, burstElapsed, edgeForwarded: realEdge ? null : edgeForwarded, edgeRejected: realEdge ? null : edgeRejected, edgeAttribution: realEdge ? 'see-nginx-summary' : 'qa-adapter', workload, offered: size, committed: succeeded.length, baseline: stats(baseline), notificationFullWindow: stats(mixed), notificationWhileBurstActive: !dense && overlap.length ? { samples: overlap.length, matchedBaseline: stats(baseline.slice(0, overlap.length)), ...stats(overlap) } : null, claims: stats(outcomes) }))
      assert.ok(succeeded.length > 0, 'a successful claim is required to validate the ledger')
      const winner = outcomes.findIndex(r => r.status === 200)
      const replay = await request(wave[winner].user, wave[winner].data)
      assert.equal(replay.status, 200, 'unexpected replay response: ' + JSON.stringify({
        wave: dense ? waveIndex : null, status: replay.status,
        code: typeof replay.json.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(replay.json.code) ? replay.json.code : null,
        retryAfterSeconds: typeof replay.retry === 'string' && /^[0-9]{1,4}$/.test(replay.retry) ? Number(replay.retry) : null,
      }))
      assert.equal(replay.json.id, outcomes[winner].json.id)
      assert.equal(replay.json.pointsAmount, outcomes[winner].json.pointsAmount)
      const claims = await db.redemptionPacketClaim.findMany({ where: { packetId: packet.id } })
      const claimedUsers = new Set(claims.map(row => row.userId))
      assert.equal(claimedUsers.size, claims.length)
      assert.equal(new Set(claims.map(row => row.slot)).size, claims.length)
      assert.equal(claims.length, succeeded.length)
      const journalKey = (value: unknown) => value && typeof value === 'object' && 'pointsBusinessKey' in value && typeof value.pointsBusinessKey === 'string' ? value.pointsBusinessKey : null
      const logs = await db.pointLog.findMany({ where: { businessKey: { in: claims.map(row => journalKey(row.journal)).filter((key): key is string => key !== null) } } })
      assert.equal(logs.length, claims.length)
      const amounts = new Map(logs.map(log => [log.businessKey, log]))
      for (const claim of claims) {
        const log = amounts.get(journalKey(claim.journal))
        assert.equal(log?.userId, claim.userId)
        assert.equal(log?.points, claim.pointsAmount)
      }
      const grants = new Map(claims.map(row => [row.userId, row.pointsAmount]))
      const after = await db.user.findMany({ where: { id: { in: [...before.keys()] } }, select: { id: true, points: true } })
      assert.equal(after.length, before.size)
      for (const user of after) assert.equal(user.points - before.get(user.id)!, grants.get(user.id) ?? 0)
      const snapshot = await db.redemptionPacket.findUniqueOrThrow({ where: { id: packet.id } })
      assert.equal(snapshot.claimedSlots, claims.length)
      assert.equal(snapshot.remainingBudget + claims.reduce((sum, row) => sum + row.pointsAmount, 0), budget)
      console.log(JSON.stringify({ size, reconciledClaims: claims.length, reconciledLedgerEntries: logs.length, replayStable: true, budgetConserved: true }))
      if (matched) assert.equal(succeeded.length, size, 'matched-work comparison invalid: unequal committed workload')
      assert.ok(mixed.every(probeValid), 'notification probes must remain valid')
      if (edge) assert.equal(edgeAccounted, size, 'not all offered requests reached the QA edge')
      for (const r of outcomes) {
        if (r.status === 200) assert.ok(typeof r.json.id === 'string' && typeof r.json.pointsAmount === 'number' && r.json.pointsAmount >= 3 && r.json.pointsAmount <= 11)
        else assert.ok(r.status === 503 && r.json.code === 'PACKET_BUSY' && r.retry === '3', JSON.stringify(r))
      }
    }
    if (matched) {
      const orderedLag = [...dispatchLags].sort((a, b) => a - b)
      const dispatchLagP95Ms = orderedLag[Math.ceil(orderedLag.length * 0.95) - 1]
      assert.equal(claimResults.length, matchedWaveCount * 10)
      console.log(JSON.stringify({
        phase: 'matched-settlement-summary', realEdge, workload, waves: sizes.length,
        offered: claimResults.length, committed: claimResults.filter(r => r.status === 200).length,
        claimRoundTrips: stats(claimResults), dispatchLagP95Ms, offeredGapMs: 40, matchedProbeSlots,
        totalBurstWallMs: completedWaveMilliseconds,
      }))
      assert.ok(dispatchLagP95Ms <= 20, 'INCONCLUSIVE: load-generator lag exceeded half the fixed inter-arrival gap')
    }
    if (dense) {
      let inconclusive = false
      assert.equal(pairs.size, 2, 'paired profile must report both route strata')
      for (const [stratum, group] of pairs) {
        const enough = group.mixed.length >= 100 && group.waves >= 8 && group.mixed.length === group.idle.length
        const idle = group.idle.length ? stats(group.idle) : null
        const mixed = group.mixed.length ? stats(group.mixed) : null
        const within25Percent = enough && idle && mixed ? mixed.p95 <= idle.p95 * 1.25 : null
        console.log(JSON.stringify({ phase: 'paired-overlap', realEdge, workload, stratum, pairs: group.mixed.length, waves: group.waves, idle, mixed, within25Percent, verdict: !enough ? 'inconclusive' : within25Percent ? 'within-threshold' : 'breach' }))
        inconclusive ||= !enough
        if (within25Percent !== null) latencyGates.push(within25Percent)
      }
      if (realEdge === 8080) assert.ok(!inconclusive, 'INCONCLUSIVE: need 100 paired overlapping samples from at least 8 waves per route')
    }
    if (realEdge === 8080) assert.ok(latencyGates.every(Boolean), 'At least one main route exceeded the matched overlap p95 +25% gate')
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    if (packets.length) await db.redemptionPacketFailure.deleteMany({ where: { packetId: { in: packets } } })
    if (packets.length) await db.redemptionPacketClaim.deleteMany({ where: { packetId: { in: packets } } })
    if (packets.length) await db.redemptionPacketCode.deleteMany({ where: { packetId: { in: packets } } })
    if (packets.length) await db.redemptionPacket.deleteMany({ where: { id: { in: packets } } })
    if (probePost) await db.post.delete({ where: { id: probePost } })
    if (probeBoard) await db.board.delete({ where: { id: probeBoard.id } })
    await db.pointLog.deleteMany({ where: { userId: { in: users } } })
    await db.user.deleteMany({ where: { id: { in: users } } })
    await db.$disconnect()
    await prisma.$disconnect()
  }
})
