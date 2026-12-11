import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'

const market = (s: string) => readFileSync('app/market/' + s, 'utf8')

test('market uses content-sized shared grid rows and retains row stretches', () => {
  for (const source of [market('page.tsx'), market('OfficialFrameOffers.tsx')]) {
    assert.match(source, /gridStyles\.catalogGrid/)
    assert.match(source, /grid-cols-2 md:grid-cols-4 lg:grid-cols-5/)
    assert.doesNotMatch(source, /auto-rows-fr/)
  }
  assert.doesNotMatch(market('MarketEmojiPackCard.module.css'), /align-self:start/)
})

test('mixed market rows pack naturally, while each row keeps equal height', {
  skip: process.env.MARKET_GRID_BROWSER_QA !== '1', timeout: 100_000,
}, async () => {
  const responsive = market('page.tsx').match(/grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 min-\[1440px\]:grid-cols-7/)?.[0]
  assert.ok(responsive, 'fixture uses the source grid breakpoints')
  const tailwind = execFileSync(process.execPath, [resolve('node_modules/tailwindcss/lib/cli.js'),
    '-i', 'app/globals.css', '--content',
    'app/market/page.tsx,app/market/OfficialFrameOffers.tsx,tests/market-grid-spacing-browser.test.ts',
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  const css = [tailwind, market('MarketProductGrid.module.css'), market('MarketEmojiPackCard.module.css')].join('\n')
  const picture = (wide: boolean) => 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + (wide ? 400 : 100) + '" height="' + (wide ? 100 : 400) +
    '"><rect width="100%" height="100%" fill="#66a263"/></svg>',
  )
  const frame = '<article class="flex min-w-0 flex-col gap-1.5 border border-current/15 p-2">' +
    '<div class="aspect-square">Frame cover</div><h2 class="min-h-9">Frame title</h2>' +
    '<p>Frame creator</p><p>74 credits</p><p>26 redemptions</p><a class="mt-auto">Preview</a></article>'
  const emoji = (i: number, loaded: boolean) => '<article class="card" data-market-emoji-card>' +
    '<a class="cover" href="/market/stickers/' + i + '">' +
    (loaded ? '<img class="art" src="' + picture(i % 2 === 0) + '">' : '<span>Sticker</span>') +
    '<span class="downloads">' + i + '</span><div class="titleOverlay"><h2 class="title">' +
    (i % 2 ? 'Long title '.repeat(6) : 'Short title') + '</h2></div></a>' +
    '<div class="authorLine"><p class="author">Author</p></div><a class="action" href="/market/stickers/' + i + '">View and add</a></article>'
  const evidence = process.env.MARKET_GRID_QA_EVIDENCE
  if (evidence) mkdirSync(evidence, { recursive: true })
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const [width, columns, gap] of [[360, 2, 8], [390, 2, 8], [430, 2, 8], [1024, 5, 12], [1440, 7, 12]]) {
        const page = await browser.newPage({ viewport: { width, height: 820 } })
        const draw = (count: number, mixed: boolean, loaded: boolean) => page.setContent(
          '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css +
          '</style><main style="padding:12px"><section id="market-grid" class="catalogGrid ' + responsive + '">' +
          Array.from({ length: count }, (_,i) => mixed && i === 0 ? frame : emoji(i,loaded)).join('') + '</section></main>',
        )
        const grid = page.locator('#market-grid')
        const layout = () => grid.evaluate(el => {
          const rect = el.getBoundingClientRect()
          return { height: rect.height, columns: getComputedStyle(el).gridTemplateColumns.split(' ').length,
            rowGap: parseFloat(getComputedStyle(el).rowGap), columnGap: parseFloat(getComputedStyle(el).columnGap),
            overflow: document.documentElement.scrollWidth > innerWidth,
            cards: Array.from(el.children, item => {
              const box = item.getBoundingClientRect(), cover = item.querySelector('img')?.getBoundingClientRect()
              return { y: box.y, width: box.width, bottom: box.bottom, height: box.height,
                coverWidth: cover?.width, coverHeight: cover?.height }
            }),
          }
        })
        await draw(1, false, false)
        const single = await layout()
        assert.equal(single.columns, columns)
        assert.equal(single.cards[0].height, single.height)
        assert.equal(single.rowGap, gap)
        assert.equal(single.columnGap, gap)
        await draw(2, false, false)
        const pair = await layout()
        assert.equal(pair.cards[0].height, pair.cards[1].height)
        assert.equal(pair.cards[0].width, single.cards[0].width)
        const size = columns * 2 + 1
        await draw(size, true, false)
        const beforeImage = await layout()
        await draw(size, true, true)
        const fixed = await layout()
        assert.equal(fixed.overflow, false)
        assert.equal(beforeImage.height, fixed.height)
        const [first, second] = fixed.cards
        assert.equal(first.height, second.height)
        assert.equal(fixed.cards.at(-1)?.width, first.width)
        assert.ok(first.height > fixed.cards[columns].height)
        for (const index of [columns, columns * 2]) {
          assert.equal(fixed.cards[index].y - fixed.cards[index - 1].bottom, gap)
        }
        assert.equal(second.coverWidth, second.coverHeight)
        assert.equal(await grid.locator('article').nth(1).getByRole('link').last().getAttribute('href'), '/market/stickers/1')
        assert.equal(await grid.locator('article').nth(1).locator('img').evaluate(el => getComputedStyle(el).objectFit), 'contain')
        if (evidence && [390,1024].includes(width)) await page.screenshot({path:resolve(evidence, engine.name() + '-' + width + '-fixed.png')})
        await page.addStyleTag({content:'#market-grid{grid-auto-rows:minmax(0,1fr)}[data-market-emoji-card]{align-self:start}'})
        const broken = await layout()
        const emptyGap = broken.cards[columns].y - broken.cards[columns - 1].bottom
        assert.ok(emptyGap > gap + 20, 'expected old computed gap, got ' + emptyGap)
        assert.ok(broken.height > fixed.height + 30)
        if (evidence && [390,1024].includes(width)) await page.screenshot({path:resolve(evidence, engine.name() + '-' + width + '-before.png')})
        console.log('MARKET_GRID', engine.name(), width, 'gap', emptyGap, '->', gap, 'height', broken.height, '->', fixed.height)
        await page.close()
      }
    } finally {
      await browser.close()
    }
  }
})
