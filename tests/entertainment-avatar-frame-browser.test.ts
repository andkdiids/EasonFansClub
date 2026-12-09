import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const avatar = '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#375ac7"/><circle cx="40" cy="36" r="21" fill="#ffd0c0"/><path d="M10 80q30-47 60 0" fill="#9ab8fe"/></svg>'
const art = '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="100" viewBox="0 0 144 100"><path d="M1 14h12l5-13 7 13h13L27 24l4 13-13-8-13 8 5-13zM109 72l16-3 5-12 5 12 8 3-8 9 3 18-13-9-13 9 4-18z" fill="#ffb93d"/><ellipse cx="72" cy="50" rx="55" ry="38" fill="none" stroke="#36dfb7" stroke-width="7"/></svg>'
const maxFrame = { frameId: 'oversized', name: 'Fixture', imageUrl: '/fixture-frame.svg', avatarScale: 0.3, avatarOffsetX: -35, avatarOffsetY: 40, frameScale: 2 }
const frames = {
  3101: maxFrame,
  3102: { ...maxFrame, frameId: 'normal', avatarScale: 0.9, avatarOffsetX: 0, avatarOffsetY: 0, frameScale: 1 },
  3103: { ...maxFrame, frameId: 'offset', avatarScale: 0.76, avatarOffsetX: 26, avatarOffsetY: -33, frameScale: 1.6 },
}
const users = Array.from({ length: 4 }, (_, i) => ({
  id: 'fixture-user-' + i, uid: 3101 + i, nickname: '虚构院友' + i, displayName: '虚构院友' + i,
  avatarUrl: i === 2 ? null : '/fixture-avatar.svg',
}))
const overview = { status: 'ready', rangeLabel: '本周', rows: users.map((user, i) => ({
  user, rank: i + 1, primaryValue: 546 - 10 * i, primaryLabel: '分', secondary: [{ value: 12 - i, label: '答对' }],
  achievedAt: '2026-12-09',
})) }
const guessRows = users.map((user, i) => ({ ...user, userId: user.id, rank: i + 1,
  score: 546 - i, correctCount: 12 - i, maxStreak: 7, totalPlayCount: 2, achievedAt: '2026-12-09' }))
const guess = { mode: 'EASY', algorithm: 'fixture', periodType: 'WEEK', periodKey: 'fixture',
  rangeKey: 'this-week', rangeDate: null, rangeLabel: '本周', cacheKey: 'fixture',
  rows: guessRows, currentUser: { ...guessRows[0], rank: 12 } }

test('leaderboard frames fit each row while the normal avatar and profile geometry stays fixed', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle(
    "import { createRoot } from 'react-dom/client';"
    + "import { GameCenter } from './components/games/GameCenter';"
    + "import { GuessSongLeaderboard } from './app/entertainment/guess-song/leaderboard/GuessSongLeaderboard';"
    + "import { SafeAvatar } from './components/SafeAvatar';"
    + "createRoot(document.getElementById('root')).render(<><GameCenter todayDate='2026-12-09' />"
    + '<main className="guess-song-page"><GuessSongLeaderboard initialRange="this-week" initialStartDate={null} initialEndDate={null} initialMode="EASY" todayDate="2026-12-09" initialData={'
    + JSON.stringify(guess) + '}/></main>'
    + '<div className="profile-v2-avatar" style={{width:96,height:96}} data-fixture-profile>'
    + '<SafeAvatar uid={3101} name="Reference profile" src="/fixture-avatar.svg"/></div></>)'
  )
  const css = await productionCss()
  const evidence = process.env.ECFC_QA_EVIDENCE
  if (evidence) await mkdir(evidence, { recursive: true })
  const violations: unknown[] = []
  const observed: Array<{ width: number; surface: string; frame: number | null }> = []
  for (const [engine, width, theme] of [[chromium, 1280, 'light'], [chromium, 360, 'midnight'], [webkit, 390, 'midnight']] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 840 }, deviceScaleFactor: 2 })
      await context.addInitScript((value) => {
        document.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.theme = value })
      }, theme)
      await serveShell(context, css + '\n' + bundle.css)
      await context.route('**/api/entertainment/leaderboard?*', route => route.fulfill({json: { ok: true, data: overview }}))
      await context.route('**/api/entertainment/guess-song/sessions', route => route.fulfill({json: {ok: true, data: {weeklyBest: 128}}}))
      await context.route('**/api/avatar-frames/equipped?*', route => route.fulfill({json: { frames }}))
      await context.route('**/fixture-avatar.svg', route => route.fulfill({ contentType:'image/svg+xml', body:avatar }))
      await context.route('**/fixture-frame.svg', route => route.fulfill({ contentType:'image/svg+xml', body:art }))
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const selectors = ['.entertainment-leaderboard-row:not(.is-head)', '.guess-song-leaderboard article', '.guess-song-leaderboard-self']
      for (let i = 0; i < selectors.length; i++) {
        const rows = page.locator(selectors[i])
        await rows.first().locator('[data-avatar-frame-layer="oversized"]').waitFor()
        assert.equal(await rows.count(), i < 2 ? 4 : 1)
        if (i < 2 && evidence) {
          const board = page.locator(i === 0 ? '.entertainment-leaderboard-board' : '.guess-song-leaderboard').first()
          await board.scrollIntoViewIfNeeded()
          await page.waitForFunction((selector) => {
            const images = [...document.querySelectorAll<HTMLImageElement>(selector)]
            return images.length === 3 && images.every(img => img.complete && img.naturalWidth > 0)
          }, selectors[i] + ' [data-avatar-frame-layer] img')
          await board.screenshot({ path: join(evidence, 'rank-' + i + '-' + width + '-' + theme + '.png') })
        }
        const measures = await rows.evaluateAll((nodes) => nodes.map((row) => {
          const layer = row.querySelector<HTMLElement>('.avatar-frame-layer')
          const image = layer?.querySelector('img')
          const host = layer?.parentElement
          const base = row.querySelector<HTMLElement>('.game-ranking-avatar-base')
          const name = row.querySelector<HTMLElement>('.entertainment-leaderboard-user-copy,.guess-song-rank-user')
          const face = host?.querySelector<HTMLElement>(':scope > :not(.avatar-frame-layer)') ?? base?.firstElementChild
          const a = face?.getBoundingClientRect()
          const f = layer?.getBoundingClientRect()
          const b = base?.getBoundingClientRect()
          const r = row.getBoundingClientRect()
          const fit = !f || (f.width > 0 && f.left >= r.left && f.top >= r.top && f.bottom <= r.bottom && f.right <= (name?.getBoundingClientRect().left ?? r.right))
          return { avatar: a && { x: a.x, y: a.y, width: a.width, height: a.height }, base: b && { x: b.x, y: b.y },
            fit, frameWidth: f?.width ?? null, round: image ? getComputedStyle(image).borderRadius : null,
            objectFit: image ? getComputedStyle(image).objectFit : null,
            clipped: host ? [host, host.parentElement].some(node => node && getComputedStyle(node).overflow === 'hidden') : false,
            avatarRound: face ? getComputedStyle(face).borderRadius : null }
        }))
        const baseSize = width > 767 ? 34 : 30
        const frameWidth = measures[0]?.frameWidth ?? null
        observed.push({ width, surface: selectors[i], frame: frameWidth })
        assert.equal(frameWidth, baseSize + 10, 'extreme frame keeps the full slot rather than shrinking inside the face')
        for (const m of measures) {
          if (!m.fit || m.clipped || m.avatar?.width !== baseSize || m.avatar?.height !== baseSize ||
            m.avatar?.x !== m.base?.x || m.avatar?.y !== m.base?.y || m.avatarRound !== '50%' ||
            (m.round !== null && (m.round !== '0px' || m.objectFit !== 'contain'))) {
            violations.push({ width, theme, surface: selectors[i], ...m })
          }
        }
      }
      const boardBounds = await page.locator('.entertainment-leaderboard-board,.guess-song-leaderboard').evaluateAll(boards => boards.map(board => ({ width: board.clientWidth, content: board.scrollWidth })))
      for (const bounds of boardBounds) assert.ok(bounds.content <= bounds.width + 1, 'no horizontal leaderboard overflow')
      const profile = page.locator('[data-fixture-profile] [data-avatar-frame-layer="oversized"]')
      const originalWidth = await profile.evaluate(node => node.getBoundingClientRect().width)
      assert.ok(originalWidth > 500, 'unbounded profile frame placement has not changed')
      await context.close()
    } finally { await browser.close() }
  }
  console.log('first-row frame widths (CSS px): ' + JSON.stringify(observed))
  if (violations.length) console.log(JSON.stringify(violations))
  assert.equal(violations.length, 0)
})
