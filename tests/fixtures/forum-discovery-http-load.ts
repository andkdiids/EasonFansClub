import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'

type Mode = 'recommend' | 'latest' | 'friends'
type Body = { mode: Mode; recommendationPaging?: 'keyset-v2'; board?: string; limit: number; includeTopics: boolean; cursor?: string | null; feedSeed?: string | null; seenPostIds?: string[]; seenAuthorIds?: string[] }
type Phase = 'first' | 'next' | 'refresh'
type Page = {
  posts: { id: string; author: { id: string } }[]
  hasMore: boolean
  nextCursor: string | null
  feedSeed?: string | null
}
type Counter = { count: number; durationMs: number }
type Sample = { phase: Phase; mode: Mode; status: number; ms: number; bytes: number; requestBytes: number }

export async function runIsolatedForumLoad(options: {
  isolatedUrl: URL
  route: (req: Request) => Promise<Response>
  accessTokens: readonly string[]
  queryCounter: () => Counter
  fixtureBoard?: string
  variant: 'before' | 'after'
  referenceTimeMs: number
  mysqlCounters?: () => Promise<Record<string, number>>
}) {
  const { isolatedUrl, route, accessTokens, queryCounter, variant, fixtureBoard, mysqlCounters, referenceTimeMs } = options
  assert.equal(process.env.FORUM_DISCOVERY_LOAD_QA, '1')
  assert.equal(isolatedUrl.protocol, 'mysql:')
  assert.equal(isolatedUrl.hostname, '127.0.0.1')
  assert.equal(isolatedUrl.port, '33397')
  assert.match(isolatedUrl.pathname, /^\/ecfc_forum_discovery_qa_[a-f0-9]{8}$/)
  assert.equal(process.env.DATABASE_URL, isolatedUrl.href)
  assert.ok(accessTokens.length)
  assert.ok(Number.isSafeInteger(referenceTimeMs) && referenceTimeMs <= Date.now())
  const connectionLimit = Number(isolatedUrl.searchParams.get('connection_limit'))
  assert.ok(Number.isInteger(connectionLimit) && connectionLimit >= 1 && connectionLimit <= 24,
    'benchmark requires an explicit isolated Prisma pool of at most 24 connections')
  const workers = Math.min(32, connectionLimit * 2)
  const queue: Array<(admitted: boolean) => void> = []
  let workerCount = 0
  const acquire = async () => {
    if (workerCount < workers) {
      workerCount += 1
      return true
    }
    return new Promise<boolean>(resolve => {
      const waiter = (admitted: boolean) => {
        clearTimeout(timer)
        resolve(admitted)
      }
      const timer = setTimeout(() => {
        const position = queue.indexOf(waiter)
        if (position >= 0) queue.splice(position, 1)
        waiter(false)
      }, 30_000)
      queue.push(waiter)
    })
  }
  function release() {
    const waiter = queue.shift()
    if (waiter) waiter(true)
    else workerCount -= 1
  }
  let active = 0
  let peak = 0
  const server = createServer({ requestTimeout: 35_000, headersTimeout: 35_000 }, async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/api/forum/discover') {
      response.writeHead(404).end()
      return
    }
    let admitted = false
    active += 1
    peak = Math.max(peak, active)
    try {
      const chunks = []
      let size = 0
      for await (const chunk of request) {
        size += chunk.length
        if (size > 16384) {
          response.writeHead(413).end()
          return
        }
        chunks.push(chunk)
      }
      const address = server.address()
      assert.ok(address && typeof address === 'object')
      admitted = await acquire()
      if (!admitted) {
        response.writeHead(503).end()
        return
      }
      if (response.destroyed) return
      const upstream = await route(new Request('http://127.0.0.1:' + address.port + '/api/forum/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: request.headers.authorization ?? '' },
        body: Buffer.concat(chunks).toString('utf8'),
      }))
      response.writeHead(upstream.status, { 'Content-Type': 'application/json' })
      response.end(await upstream.text())
    } catch {
      if (!response.headersSent) response.writeHead(500).end()
      else response.end()
    } finally {
      if (admitted) release()
      active -= 1
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = 'http://127.0.0.1:' + address.port + '/api/forum/discover'

  function summary(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b)
    const get = (percent: number) => sorted.at(Math.max(0, Math.ceil(sorted.length * percent) - 1)) ?? null
    return { p50: get(0.5), p95: get(0.95), p99: get(0.99), max: get(1) }
  }
  function metrics(samples: Sample[]) {
    return {
      requests: samples.length,
      successes: samples.filter(row => row.status === 200).length,
      statuses: Object.fromEntries([...new Set(samples.map(row => row.status))].map(status => [status, samples.filter(row => row.status === status).length])),
      latencyMs: summary(samples.map(row => row.ms)),
      responseBytes: summary(samples.map(row => row.bytes)),
      requestBytes: summary(samples.map(row => row.requestBytes)),
    }
  }

  async function journey(samples: Sample[], idx: number, started: number) {
    const mode: Mode = (['recommend', 'latest', 'friends'] as const)[idx % 3]
    const base: Body = { mode, limit: 12, includeTopics: true,
      ...(mode === 'latest' && fixtureBoard && idx % 2 === 0 ? { board: fixtureBoard } : {}),
      ...(mode === 'recommend' ? { feedSeed: started.toString(36) + '.forum-load-fixed-' + idx, ...(variant === 'after' ? { recommendationPaging: 'keyset-v2' as const } : {}) } : {}) }
    const token = accessTokens[Math.floor(idx / 3) % accessTokens.length]
    async function call(phase: Phase, body: Body): Promise<Page | undefined> {
      const requestText = JSON.stringify(body)
      const now = performance.now()
      let status = 0, bytes = 0
      try {
        const response = await fetch(url, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(35_000),
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: requestText,
        })
        status = response.status
        const payload = await response.text()
        bytes = Buffer.byteLength(payload)
        if (status !== 200) return
        const page = JSON.parse(payload) as Page
        assert.ok(Array.isArray(page.posts))
        assert.equal(new Set(page.posts.map(post => post.id)).size, page.posts.length)
        assert.ok(!page.hasMore || page.nextCursor)
        return page
      } catch {
        status = status === 200 ? -200 : -1
      } finally {
        samples.push({ phase, mode, status, bytes, ms: performance.now() - now, requestBytes: Buffer.byteLength(requestText) })
      }
    }
    const first = await call('first', base)
    if (!first) return
    if (first.hasMore) {
      const next = await call('next', {
        ...base, includeTopics: variant === 'before', cursor: first.nextCursor, feedSeed: first.feedSeed,
        ...(mode === 'recommend' ? {
          seenPostIds: first.posts.map(post => post.id),
          seenAuthorIds: [...new Set(first.posts.map(post => post.author.id))],
        } : {}),
      })
      if (next) {
        const firstIds = new Set(first.posts.map(post => post.id))
        if (next.posts.some(post => firstIds.has(post.id))) {
          throw new Error('duplicate post across first and next pages')
        }
      }
    }
    await call('refresh', base)
  }

  async function runStage(users: number, round: number, started: number) {
    const mysqlBefore = mysqlCounters ? await mysqlCounters() : {}
    const queriesBefore = queryCounter()
    const cpuBefore = process.cpuUsage()
    const start = performance.now()
    const samples: Sample[] = []
    const initialRss = process.memoryUsage().rss
    let peakRss = initialRss
    const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss) }, 125)
    peak = active
    try {
      const journeys = await Promise.allSettled(Array.from({ length: users }, (_, index) => journey(samples, index, started)))
      const deadline = Date.now() + 35_000
      while (active && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50))
      assert.equal(active, 0, 'previous stage must fully drain before next stage')
      const wallMs = performance.now() - start
      const queriesAfter = queryCounter()
      const cpu = process.cpuUsage(cpuBefore)
      const mysqlAfter = mysqlCounters ? await mysqlCounters() : {}
      const mysqlDelta = Object.fromEntries(Object.keys(mysqlAfter).map(key => [key, mysqlAfter[key] - (mysqlBefore[key] ?? 0)]))
      const sqlQueries = queriesAfter.count - queriesBefore.count
      const failedJourneys = journeys.filter(journey => journey.status === 'rejected').length
      const report = {
        label: 'FORUM_ISOLATED_HTTP_LOAD_V2', variant, round, users, fixtureAccounts: accessTokens.length, connectionLimit, maxRouteWorkers: workers,
        elapsedMs: wallMs, peakRouteInFlight: peak, requestsPerSecond: samples.length / (wallMs / 1000),
        ...metrics(samples), failedJourneys,
        requestProfiles: Object.fromEntries((['first', 'next', 'refresh'] as const).flatMap(phase =>
          (['recommend', 'latest', 'friends'] as const).map(mode => [phase + ':' + mode, metrics(samples.filter(row => row.phase === phase && row.mode === mode))]))),
        sqlQueries, sqlQueriesPerRequest: sqlQueries / Math.max(1, samples.length),
        sqlAggregateDurationMs: queriesAfter.durationMs - queriesBefore.durationMs,
        nodeCpuMs: (cpu.user + cpu.system) / 1000, initialRssBytes: initialRss, peakRssBytes: Math.max(peakRss, process.memoryUsage().rss),
        mysqlCounterDelta: mysqlDelta,
        scope: 'local HTTP bridge to real POST handler; no browser, reverse proxy or production infrastructure',
      }
      console.log(JSON.stringify(report))
      return failedJourneys + samples.filter(sample => sample.status !== 200).length
    } finally {
      clearInterval(sampler)
    }
  }

  try {
    const started = referenceTimeMs
    const warm: Sample[] = []
    await Promise.all(Array.from({ length: Math.min(6, accessTokens.length * 3) }, (_, index) => journey(warm, index, started)))
    assert.ok(warm.every(sample => sample.status === 200), 'warmup must complete successfully')
    let errors = 0
    for (const [round, stages] of [[1, [50, 100, 200]], [2, [200, 100, 50]]] as const) {
      for (const users of stages) errors += await runStage(users, round, started)
    }
    assert.equal(errors, 0, 'isolated concurrent requests and page-order checks must all pass')
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
      server.closeIdleConnections()
    })
  }
}
