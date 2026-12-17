import { setTimeout as sleep } from 'node:timers/promises'
import { launchProbeSlots, matchedProbeSlots, matchedWaveCount } from './packet-qa-matched-window.mjs'
import { qaJsonResponse } from './packet-qa-json-response.mjs'

process.on('message', async ({ port, tokens, cookies, at, board, post, dense, expectedNoticeCounts, timing }) => {
  try {
    if (![8080, 8081].includes(port) || tokens.length !== 10 || cookies.length !== 10) throw new Error('invalid QA probe input')
    if (expectedNoticeCounts && (expectedNoticeCounts.length !== 10 || expectedNoticeCounts.some(n => !Number.isInteger(n) || n <= 0))) throw new Error('invalid QA expected notification count')
    if (!Number.isSafeInteger(at)) throw new Error('invalid QA probe schedule')
      if (timing !== undefined && (!dense || !Number.isInteger(timing?.wave) || timing.wave < 1 || timing.wave > matchedWaveCount || !['idle','mixed'].includes(timing.phase))) throw new Error('invalid QA timing metadata')
    const wall = Date.now(), mono = performance.now()
    const phase = mono + (at - wall)
    const rows = await launchProbeSlots({ count: 120, gapMs: dense ? 20 : 50, phase, sleep, request: async (i, due) => {
      const kind = i % 2 ? 'forum' : 'notifications'
      const path = kind === 'forum' ? '/api/forum/feed?page=1&pageSize=5&board=' + encodeURIComponent(board) : '/api/notifications/unread-count'
      let dispatched = NaN
      const url = 'http://127.0.0.1:' + port + path
      const requestHeaders = kind === 'forum' ? { Cookie: cookies[Math.floor(i / 2) % 10] } : { Authorization: 'Bearer ' + tokens[Math.floor(i / 2) % 10] }
      if (timing && matchedProbeSlots.includes(i)) requestHeaders['X-QA-Route-Wait'] = [timing.wave,timing.phase,i].join(':')
      const options = {
        headers: requestHeaders,
        redirect: 'manual', signal: AbortSignal.timeout(2000),
      }
      const { status, issue, ms, json } = await qaJsonResponse(() => {
        dispatched = performance.now()
        return fetch(url, options)
      })
      const authSlot = Math.floor(i / 2) % 10
      const valid = !issue && (kind === 'forum'
        ? Array.isArray(json.posts) && json.page === 1 && json.posts.some(item => item.id === post)
        : expectedNoticeCounts ? json.count === expectedNoticeCounts[authSlot] : Number.isInteger(json.count))
      return { slot: i, kind, startedAt: dispatched - phase, lagMs: dispatched - due, ms, status, json: { code: json.code }, valid }
    } })
    process.send({ rows })
  } catch (error) {
    process.send({ failure: String(error.message).slice(0, 80) })
  }
})

process.send('ready')
