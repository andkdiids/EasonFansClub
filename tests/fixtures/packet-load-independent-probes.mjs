import { setTimeout as sleep } from 'node:timers/promises'

process.on('message', async ({ port, tokens, at, board, post }) => {
  try {
    if (![8080, 8081].includes(port) || tokens.length !== 10) throw new Error('invalid QA probe input')
    const rows = await Promise.all(Array.from({ length: 120 }, async (_, i) => {
      const kind = i % 2 ? 'forum' : 'notifications'
      const path = kind === 'forum' ? '/api/forum/feed?page=1&pageSize=5&board=' + encodeURIComponent(board) : '/api/notifications/unread-count'
      await sleep(Math.max(0, at + i * 50 - Date.now()))
      const startedAt = Date.now() - at
      const start = performance.now()
      try {
        const r = await fetch('http://127.0.0.1:' + port + path, {
          headers: { Authorization: 'Bearer ' + tokens[Math.floor(i / 2) % 10] },
          redirect: 'manual', signal: AbortSignal.timeout(2000),
        })
        const json = await r.json()
        const valid = !r.headers.has('location') && r.headers.get('content-type')?.startsWith('application/json')
          && (kind === 'forum' ? Array.isArray(json.posts) && json.page === 1 && json.posts.some(item => item.id === post) : Number.isInteger(json.count))
        return { kind, startedAt, ms: performance.now() - start, status: r.status, json: { code: json.code }, valid }
      } catch (error) {
        return { kind, startedAt, ms: performance.now() - start, status: 0, json: { code: error?.cause?.code ?? error?.name }, valid: false }
      }
    }))
    process.send({ rows })
  } catch (error) {
    process.send({ failure: String(error.message) })
  }
})

process.send('ready')
