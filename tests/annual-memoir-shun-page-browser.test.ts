import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium } from 'playwright'

/**
 * 「顺顺利利」篇章的真实渲染证据：有数据 / 无数据两种状态。
 * 用与阅读器一致的 1080×1920 画布渲染，截图并存到 artifacts 供人工核对。
 */
const OUT = process.env.MEMOIR_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/annual-report-2026')

const base = {
  nickname: '阿晴', uid: 747272, registered: '2026-01-01', title: '故事记录者', message: '年度寄语',
  firstPost: { excerpt: '这是合成验收账号写下的第一篇帖子。', date: '2026-08-18' },
  topPeer: { nickname: '合成验收 EF', wall: 2, comments: 3 },
  communityMemory: { kind: 'POST' as const, excerpt: '散场后我们一路哼着歌。', date: '2026-10-18' },
  bestGame: { score: 128, mode: '粤语残片' }, monthlyFirsts: 1, weeklyFirsts: 3,
  activeDays: 40, checkIns: 8, checkInExperience: 20, posts: 3, replies: 6, likesGiven: 20, likesReceived: 9,
  friends: 2, followers: 3, games: 2, bestScore: 8, badges: 1, topics: 2, offlineMeetups: 1,
}

const withData = {
  ...base,
  shunMaster: {
    taken: 23, received: 11,
    mostStolenFrom: { key: 'peer-a', nickname: '范范Vanessa', avatarUrl: null, count: 5, anonymous: false },
    mostStolenBy: { key: 'peer-b', nickname: '院友二号', avatarUrl: null, count: 3, anonymous: false },
  },
}

const quiet = {
  ...base,
  shunMaster: { taken: 0, received: 0, mostStolenFrom: null, mostStolenBy: null },
}

test('顺顺利利 page renders the four metrics for a member with data and a calm page without', {
  skip: !process.env.MEMOIR_BROWSER_PATH && process.env.MEMOIR_QA !== '1', timeout: 300000,
}, async () => {
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
  }
  const build = (report: unknown) => esbuild.build({
    stdin: {
      loader: 'tsx', resolveDir: process.cwd(), contents: `
        import { createRoot } from 'react-dom/client'
        import { MemoirReader } from './app/activities/[activityId]/annual-memoir/MemoirReader'
        createRoot(document.getElementById('root')).render(<MemoirReader activityId="fixture-activity" year={2026}
          preview initialReport={${JSON.stringify(report)}} />)
      `,
    },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    alias: { '@': process.cwd(), 'next/link': './tests/fixtures/memoir-browser-link.tsx' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const browser = await chromium.launch({ executablePath: process.env.MEMOIR_BROWSER_PATH })
  try {
    await mkdir(OUT, { recursive: true })
    for (const [name, report] of [['with-data', withData], ['no-data', quiet]] as const) {
      const bundle = await build(report)
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
      await page.route('http://memoir-fixture.test/', (route) => route.fulfill({
        contentType: 'text/html', body: '<meta charset="utf-8"><meta name="viewport" content="width=device-width"><div id="root"></div>',
      }))
      await page.goto('http://memoir-fixture.test/')
      await page.addScriptTag({ content: bundle.outputFiles[0].text })
      await page.getByRole('dialog', { name: '葡萄成熟时年度回忆录' }).waitFor()
      const stage = page.getByRole('region', { name: '年度报告画册' })
      // 第 9 章 = 顺顺利利（0 基索引 8）
      for (let index = 0; index < 8; index++) await page.getByRole('button', { name: '下一页' }).click()
      await stage.getByRole('heading', { name: '顺顺利利' }).waitFor()
      assert.equal(await page.locator('.memoir-reader-bar [role="status"]').textContent(), '9 / 11')

      const description = await stage.locator('p.sr-only').innerText()
      if (name === 'with-data') {
        assert.match(description, /你一共顺走了 23 挂号费/)
        assert.match(description, /你一共被顺走了 11 挂号费/)
        assert.match(description, /被你顺得最多的院友 范范Vanessa · 5 次/)
        assert.match(description, /顺你最多次的院友 院友二号 · 3 次/)
      } else {
        assert.match(description, /你一共顺走了 0 挂号费/)
        assert.match(description, /你一共被顺走了 0 挂号费/)
        assert.doesNotMatch(description, /被你顺得最多的院友/)
      }

      // 画布必须真的画了东西：抽样像素不能是空的。
      const painted = await stage.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
        const context = canvas.getContext('2d')!
        const data = context.getImageData(0, 0, canvas.width, canvas.height).data
        let nonEmpty = 0
        for (let index = 3; index < data.length; index += 4000) if (data[index] > 0) nonEmpty += 1
        return nonEmpty
      })
      assert.ok(painted > 100, `画布已绘制（采样不透明像素 ${painted}）`)
      await stage.locator('canvas').screenshot({ path: join(OUT, `shun-page-${name}.png`) })
      await page.screenshot({ path: join(OUT, `shun-page-${name}-full.png`) })
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
