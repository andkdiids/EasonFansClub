import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const source = `
import {createRoot} from 'react-dom/client'
import {UserRewardManager} from './app/admin/user-rewards/UserRewardManager'
createRoot(document.getElementById('root')).render(<UserRewardManager initialHistory={{items:[],page:1,total:0,totalPages:1}} operators={[]} />)
`
const exact = {
  id: 'isolated-target-id', uid: 12345, username: 'recipient-12345', nickname: '正确目标示例', displayName: '正确目标示例',
  email: null, phone: null, avatarUrl: null, experience: 74, points: 27, searchMatch: { field: 'UID', mode: 'EXACT' },
}
const other = {
  ...exact, id: 'fuzzy-earlier', uid: 1, username: 'candidate-012345-later',
  displayName: '模糊结果示例', searchMatch: { field: 'LOGIN', mode: 'CONTAINS' },
}
const stale = { ...other, id: 'stale', displayName: '不应出现的旧请求' }

test('actual reward component displays exact UID, fences superseded results and still requires explicit confirmation', {
  skip: process.env.ADMIN_USER_SEARCH_BROWSER_QA !== '1', timeout: 90_000,
}, async () => {
  const bundle = await buildFixtureBundle(source)
  const stylePath = process.env.ADMIN_USER_SEARCH_BROWSER_CSS
  const css = stylePath ? await readFile(stylePath, 'utf8') : ''
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const queries: string[] = []
    let grantRequests = 0
    let finishFirst!: () => void
    const firstResponse = new Promise<void>((resolve) => { finishFirst = resolve })
    await page.route('https://admin-search-qa.test/**', async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname === '/api/admin/user-rewards/users') {
        const q = url.searchParams.get('q') ?? ''
        queries.push(q)
        if (q === 'stale lookup') { await firstResponse; return route.fulfill({ json: { users: [stale] } }) }
        return route.fulfill({ json: { users: [exact, other] } })
      }
      if (route.request().method() === 'POST') grantRequests++
      if (route.request().isNavigationRequest()) return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><main id="root"></main><script>'+bundle.js+'</script></body></html>',
      })
      return route.fulfill({ status: 404, body: '' })
    })
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto('https://admin-search-qa.test/')
    const search = page.getByPlaceholder('昵称 / 登录账号 / 用户 ID / UID / 手机号 / 邮箱')
    await search.fill('stale lookup')
    const requested = page.waitForRequest((r) => new URL(r.url()).searchParams.get('q') === 'stale lookup')
    await page.getByRole('button', { name: '搜索用户' }).click()
    await requested
    await search.fill('12345')
    await page.getByRole('button', { name: '搜索用户' }).click()
    const results = page.locator('[data-admin-user-match]')
    await results.first().waitFor()
    assert.equal(await results.first().textContent(), '精确匹配：UID')
    assert.equal(await results.nth(1).textContent(), '包含匹配：登录账号')
    assert.equal(await results.first().locator('..').locator('mark').first().textContent(), '12345')
    assert.equal(await results.nth(1).locator('..').locator('mark').first().textContent(), '12345')
    const response = page.waitForResponse((r) => new URL(r.url()).searchParams.get('q') === 'stale lookup')
    finishFirst()
    await response
    assert.equal(await page.getByText('不应出现的旧请求', { exact: true }).count(), 0)
    const evidence = process.env.ADMIN_USER_SEARCH_BROWSER_EVIDENCE
    if (evidence) await page.screenshot({ path: join(evidence, 'exact-uid-before-fuzzy.png') })
    await page.getByRole('button', { name: /正确目标示例/ }).click()
    await page.getByLabel('奖励挂号费').fill('2')
    await page.getByLabel('奖励说明').fill('浏览器隔离测试，不发放')
    await page.getByRole('button', { name: '发放奖励' }).click()
    await page.getByRole('button', { name: '取消', exact: true }).waitFor()
    assert.equal(grantRequests, 0)
    await page.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(grantRequests, 0)
    assert.deepEqual(queries, ['stale lookup', '12345'])
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
