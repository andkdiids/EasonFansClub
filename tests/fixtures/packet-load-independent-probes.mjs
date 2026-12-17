import { setTimeout as sleep } from 'node:timers/promises'
import { qaJsonResponse } from './packet-qa-json-response.mjs'

process.on('message', async ({ port, tokens, cookies, at, board, post, dense, expectedNoticeCounts }) => {
  try {
    if (![8080, 8081].includes(port) || tokens.length !== 10 || cookies.length !== 10) throw new Error('invalid QA probe input')
    if (expectedNoticeCounts && (expectedNoticeCounts.length !== 10 || expectedNoticeCounts.some(n => !Number.isInteger(n) || n <= 0))) throw new Error('invalid QA expected notification count')
    const rows = await Promise.all(Array.from({ length: 120 }, async (_, i) => {
      const kind = i % 2 ? 'forum' : 'notifications'
      const path = kind === 'forum' ? '/api/forum/feed?page=1&pageSize=5&board=' + encodeURIComponent(board) : '/api/notifications/unread-count'
      await sleep(Math.max(0, at + i * (dense ? 20 : 50) - Date.now()))
      const startedAt = Date.now() - at
      const { status, issue, ms, json } = await qaJsonResponse(() => fetch('http://127.0.0.1:' + port + path, {
        headers: kind === 'forum' ? { Cookie: cookies[Math.floor(i / 2) % 10] } : { Authorization: 'Bearer ' + tokens[Math.floor(i / 2) % 10] },
        redirect: 'manual', signal: AbortSignal.timeout(2000),
      }))
      const authSlot = Math.floor(i / 2) % 10
      const valid = !issue && (kind === 'forum'
        ? Array.isArray(json.posts) && json.page === 1 && json.posts.some(item => item.id === post)
        : expectedNoticeCounts ? json.count === expectedNoticeCounts[authSlot] : Number.isInteger(json.count))
      return { slot: i, kind, startedAt, ms, status, json: { code: json.code }, valid }
    }))
    process.send({ rows })
  } catch (error) {
    process.send({ failure: String(error.message).slice(0, 80) })
  }
})

process.send('ready')
