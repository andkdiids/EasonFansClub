import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Page } from 'playwright'
import { applyEcenterShortcutPreferences, mergeEcenterFeatureSettings, validateEcenterShortcutPreferences, type EcenterShortcutPreference } from '../lib/ecenter-features'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const beforeRef = process.env.ECENTER_QA_BEFORE_REF
const evidenceDir = process.env.ECENTER_QA_EVIDENCE
const route = '**/api/users/me/e-center-preferences'
const base = mergeEcenterFeatureSettings().filter((item) =>
  ['HOME', 'FORUM', 'MUSIC', 'PROFILE', 'TODAY', 'ACTIVITY_CENTER', 'STUDIO', 'NOTIFICATIONS', 'STICKERS', 'FRIEND_ACTIVITY', 'FEEDBACK'].includes(item.featureKey))
const fixture = base.map((item) => beforeRef && item.featureKey === 'STICKERS'
  ? { ...item, sidebarSection: 'quick' as const }
  : item)
const marketName = '跳蚤市场'

const entry = [
  "import { createRoot } from 'react-dom/client'",
  "import { MobileNavigation } from './components/layout/MobileNavigation'",
  "import { Sidebar } from './components/layout/Sidebar'",
  "const shared = { unreadCount: 5, canAccessAdmin: false, ecenterFeatures: window.__fixtureFeatures }",
  "createRoot(document.getElementById('root')).render(window.innerWidth < 768",
  "  ? <MobileNavigation {...shared} />",
  "  : <Sidebar {...shared} user={{ id: 'fixture-account' }} growth={{}} logoUrl={null} />)",
].join('\n')

test('E院中心 uses saved market order in the actual editor and navigation', {
  skip: process.env.ECENTER_BROWSER_QA !== '1', timeout: 120_000,
}, async () => {
  const overrides = new Map([
    [resolve('lib/prisma.ts'), 'export const prisma = {}'],
    [resolve('components/UserProfileSummary.tsx'), 'export function UserProfileSummary() { return <div>测试用户</div> }'],
  ])
  // Evidence-only: replay the exact previous client components without
  // checking out another worktree or reverting the production fix.
  if (beforeRef) {
    assert.match(beforeRef, /^[a-f0-9]{7,40}$/)
    for (const path of ['components/layout/MobileNavigation.tsx', 'components/layout/Sidebar.tsx', 'components/layout/navigation.ts']) {
      overrides.set(resolve(path), execFileSync('git', ['show', beforeRef + ':' + path], { encoding: 'utf8' }))
    }
  }
  const bundle = await buildFixtureBundle(entry, overrides)
  const css = await productionCss()
  if (evidenceDir) mkdirSync(evidenceDir, { recursive: true })
  for (const [engine, width] of [[chromium, 1280], [chromium, 390], [webkit, 390]] as const) {
    const browser = await engine.launch()
    let saved: EcenterShortcutPreference[] = []
    let patchCalls = 0
    const mobile = width < 768
    const resolved = () => beforeRef && saved.length === 0 ? fixture : applyEcenterShortcutPreferences(fixture, saved)
    const evidence = (page: Page, name: string) => evidenceDir
      ? page.screenshot({ path: resolve(evidenceDir, [beforeRef ? 'before' : 'after', engine.name(), width, name].join('-') + '.png') })
      : Promise.resolve()
    const open = async () => {
      const context = await browser.newContext({ viewport: { width, height: 875 } })
      await serveShell(context, css + '\n' + bundle.css)
      await context.route(route, async (request) => {
        if (request.request().method() === 'PATCH') {
          patchCalls++
          const body = request.request().postDataJSON()
          if (body.reset) saved = []
          else {
            const parsed = validateEcenterShortcutPreferences(body.preferences)
            if ('error' in parsed) return request.fulfill({ status: 400, json: parsed })
            saved = parsed.preferences
          }
        }
        await request.fulfill({ json: { features: resolved() } })
      })
      const page = await context.newPage()
      const hydrate = async () => {
        await page.evaluate((features) => {
          (window as unknown as { __fixtureFeatures: unknown }).__fixtureFeatures = features
        }, resolved().filter((item) => !item.hidden))
        await page.addScriptTag({ content: bundle.js })
        if (mobile) await page.getByRole('button', { exact: true, name: 'E院中心' }).click()
      }
      await page.goto('http://post-qa.test/')
      await hydrate()
      return { context, page, hydrate }
    }
    const navItems = (page: Page) => mobile
      ? page.locator('.mobile-center-sheet > nav > button > span:nth-child(2)')
      : page.locator('.app-sidebar-scroll nav > a > span')
    const readNav = async (page: Page) => {
      const items = navItems(page)
      await items.filter({ hasText: '贝多芬与我' }).waitFor()
      return items.allTextContents()
    }
    const initial = await open()
    try {
      const { page } = initial
      const edit = async () => {
        await page.getByRole('button', { name: '编辑', exact: true }).click()
        await page.waitForFunction(() => !document.querySelector('.ecenter-editor-done:disabled'))
      }
      const marketButton = (direction: '上移' | '下移') => page.getByRole('button', { name: '将跳蚤市场' + direction, exact: true })
      const marketIndex = async () => (await page.locator('.ecenter-editor-label').allTextContents()).indexOf(marketName)
      const done = () => page.getByRole('button', { name: '完成', exact: true }).click()
      const waitNav = async () => {
        await page.locator('.ecenter-shortcut-editor').waitFor({ state: 'detached' })
        return readNav(page)
      }
      const original = await readNav(page)
      assert.equal(original.indexOf(marketName) + 1, original.indexOf('贝多芬与我'))
      assert.equal(original.filter((label) => label === marketName).length, 1)

      await edit()
      const startIndex = await marketIndex()
      await marketButton('下移').click()
      assert.equal(await marketIndex(), startIndex + 1)
      if (!beforeRef) {
        await marketButton('上移').click()
        assert.equal(await marketIndex(), startIndex)
        await marketButton('下移').click()
      }
      await evidence(page, 'editor-down')
      await done()
      const firstSaved = await waitNav()
      await evidence(page, 'navigation-saved')
      assert.equal(patchCalls, 1)
      assert.ok(saved.some((item) => item.itemKey === 'STICKERS'))
      if (beforeRef) {
        assert.deepEqual(firstSaved, original, 'old renderer incorrectly forces the saved market order back to the default')
        continue
      }
      assert.equal(firstSaved.indexOf(marketName), original.indexOf(marketName) + 1)
      assert.equal(firstSaved.filter((label) => label === marketName).length, 1)

      await page.reload()
      await initial.hydrate()
      assert.deepEqual(await readNav(page), firstSaved)
      await evidence(page, 'navigation-reloaded')
      const newSession = await open()
      try {
        assert.deepEqual(await readNav(newSession.page), firstSaved)
      } finally { await newSession.context.close() }

      await edit()
      const row = page.locator('.ecenter-editor-item').filter({ hasText: marketName })
      await row.getByRole('button', { name: '隐藏', exact: true }).click()
      await done()
      assert.equal((await waitNav()).includes(marketName), false)
      await edit()
      const hidden = page.locator('.ecenter-hidden-features')
      await hidden.locator('summary').click()
      await hidden.locator('.ecenter-hidden-feature').filter({ hasText: marketName }).getByRole('button', { name: '恢复显示' }).click()
      await done()
      assert.deepEqual(await waitNav(), firstSaved)

      await edit()
      page.once('dialog', (dialog) => dialog.accept())
      await page.getByRole('button', { name: '恢复默认顺序' }).click()
      await page.waitForFunction(() => !document.querySelector('.ecenter-editor-done:disabled'))
      assert.equal(saved.length, 0)
      await done()
      assert.deepEqual(await waitNav(), original)
    } finally {
      await initial.context.close()
      await browser.close()
    }
  }
})
