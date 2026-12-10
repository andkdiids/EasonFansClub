import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { chromium, webkit } from 'playwright'

const req = createRequire(process.cwd() + '/package.json')
const run = process.env.SHUN_PACK_BROWSER_QA === '1' ? test : test.skip

run('pack confirmation/cancel/retry/result in Chromium and WebKit with mocked settlement', async () => {
  const esbuild = createRequire(req.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { path: string; text: string }[] }>
  }
  const { outputFiles } = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import { ShunPackCard } from './app/shun-master/ShunPackCard';
        function App() {
          const [balance,setBalance] = React.useState(148);
          return <><div id="shell" style={{height:270,overflow:'auto'}}>
            <div style={{height:220}} />
            <ShunPackCard iconPaths={{FRIEND_GIFT:'M2 2h20v20H2z'}} offer={{name:'顺手随机道具包',price:74,total:11,revision:'a'.repeat(64)}}
              onReceipt={(result)=>setBalance(result.balance)} />
            <div style={{height:600}} />
          </div><span>余额：{balance}</span></>;
        }
        createRoot(document.getElementById('root')).render(<App />);
      `,
      resolveDir: process.cwd(), loader: 'tsx',
    },
    write: false, bundle: true, outdir: 'capture', jsx: 'automatic', format: 'iife',
    external: ['/decorations/*'], loader: { '.css': 'local-css' }, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const js = outputFiles.find((file) => file.path.endsWith('.js'))!.text
  const css = outputFiles.find((file) => file.path.endsWith('.css'))!.text
  for (const [type, width] of [[chromium, 1280], [chromium, 360], [webkit, 375]] as const) {
    const browser = await type.launch({ headless: true })
    try {
      const page = await browser.newPage({ viewport: { width, height: 720 }, hasTouch: width < 600 })
      const writes: string[] = []
      await page.route('http://127.0.0.1:18442/**', async (route) => {
        if (route.request().method() === 'GET') {
          return route.fulfill({ contentType: 'text/html;charset=UTF-8',
            body: '<div id="root"></div><style>' + css + '</style>' })
        }
        const payload = route.request().postDataJSON() as { requestKey: string }
        writes.push(payload.requestKey)
        if (writes.length === 1) return route.fulfill({ status: 503, json: { message: '暂时无法确认购买结果，请重试。' } })
        return route.fulfill({ json: { purchase: { id: 'fixture', balance: 74, total: 11, inventory: [],
          awards: [{ code: 'TRUST', name: '信任', rarity: '专属', quantity: 11 }] } } })
      })
      await page.goto('http://127.0.0.1:18442/')
      await page.addScriptTag({ content: js })
      await page.getByRole('button', { name: '74挂号费' }).waitFor()
      await page.locator('#shell').evaluate((element) => { element.scrollTop = 180 })
      await page.getByRole('button', { name: '74挂号费' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByText('共11个随机道具，是否确定购买？').waitFor()
      const box = await dialog.boundingBox()
      assert.ok(box && Math.abs(box.x + box.width / 2 - width / 2) < 3)
      await dialog.getByRole('button', { name: '再想想' }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(writes, [])
      await page.getByRole('button', { name: '74挂号费' }).click()
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await dialog.getByRole('alert').waitFor()
      await page.getByText('余额：148').waitFor()
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await dialog.getByRole('heading', { name: '本次获得' }).waitFor()
      await dialog.getByText('×11').waitFor()
      await page.getByText('余额：74').waitFor()
      assert.equal(writes.length, 2)
      assert.equal(writes[0], writes[1])
      await dialog.getByRole('button', { name: '返回百宝箱' }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(await page.locator('#shell').evaluate((element) => element.scrollTop), 180)
    } finally {
      await browser.close()
    }
  }
})
