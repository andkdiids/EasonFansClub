import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Browser, type Page } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

/**
 * 帖子详情页媒体布局：真实浏览器、真实组件、真实生产样式表。
 *
 * 重点不是「源码里写了 width:100%」，而是首次渲染那一帧图片元素的实际宽度就和
 * 容器一样宽，并且加载完成后宽度一个像素都不变——这正是用户报的
 * 「先左右留白、过一会儿突然放大」。
 */

const QA = process.env.POST_DETAIL_QA === '1'
const OUT = process.env.POST_DETAIL_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/post-detail')

const SHAPES = {
  portrait: { width: 900, height: 1200 },
  landscape: { width: 1600, height: 900 },
  square: { width: 1000, height: 1000 },
  long: { width: 800, height: 2400 },
  panorama: { width: 2000, height: 600 },
} as const

type ShapeName = keyof typeof SHAPES

let images: Record<string, Buffer> | null = null

async function fixtures() {
  if (images) return images
  const made: Record<string, Buffer> = {}
  for (const [name, size] of Object.entries(SHAPES)) {
    made[name] = await sharp({
      create: { width: size.width, height: size.height, channels: 3, background: { r: 32, g: 96, b: 128 } },
    }).png().toBuffer()
  }
  images = made
  return made
}

const ENTRY = `
  import { createElement } from 'react'
  import { createRoot } from 'react-dom/client'
  import { PostMediaCarousel } from './components/PostMediaCarousel'
  let root = null
  window.__mount = (items) => {
    if (root) root.unmount()
    const host = document.getElementById('media')
    host.innerHTML = ''
    root = createRoot(host)
    root.render(createElement(PostMediaCarousel, { items, autoPlayLivePhoto: true }))
  }
  window.__ready = true
`

const MEASURE = `(() => {
  const carousel = document.querySelector('.post-media-carousel')
  if (!carousel) return null
  const img = carousel.querySelector('.post-media-carousel-image')
  const slide = carousel.querySelector('.post-media-carousel-slide')
  const article = document.querySelector('.post-detail-article')
  const main = document.querySelector('.forum-discovery-detail-shell')
  const box = (node) => { if (!node) return null; const r = node.getBoundingClientRect()
    return { left: +r.left.toFixed(2), right: +r.right.toFixed(2), top: +r.top.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) } }
  const style = img ? getComputedStyle(img) : null
  return {
    viewport: { width: window.innerWidth, height: window.innerHeight },
    carousel: box(carousel), slide: box(slide), image: box(img), article: box(article), main: box(main),
    natural: img ? { width: img.naturalWidth, height: img.naturalHeight } : null,
    complete: img ? img.complete : null,
    objectFit: style ? style.objectFit : null,
    objectPosition: style ? style.objectPosition : null,
    sizing: carousel.dataset.mediaSizing,
    aspectRatio: getComputedStyle(carousel).aspectRatio,
    placeholder: getComputedStyle(carousel).getPropertyValue('--post-media-placeholder').trim(),
    slideMinHeight: slide ? getComputedStyle(slide).minHeight : null,
    imageMaxHeight: style ? style.maxHeight : null,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }
})()`

const SHELL = `<div class="app-shell"><div class="app-page-content">
  <main class="forum-discovery-detail-shell site-page-main flat-page mx-auto max-w-7xl space-y-6 px-5 py-8">
    <article class="post-detail-article border border-sky-100 bg-white/85 p-7">
      <h1 class="post-detail-title text-4xl font-black leading-tight text-brand-950">测试标题</h1>
      <div id="media"></div>
      <div class="post-detail-body">正文内容</div>
    </article>
  </main>
</div></div>`

type Measurement = {
  viewport: { width: number; height: number }
  carousel: { left: number; right: number; width: number; height: number }
  slide: { height: number }
  image: { left: number; right: number; width: number; height: number }
  article: { left: number; right: number; width: number }
  main: { left: number; right: number; width: number }
  natural: { width: number; height: number } | null
  complete: boolean | null
  objectFit: string | null
  objectPosition: string | null
  sizing: string
  aspectRatio: string
  placeholder: string
  slideMinHeight: string | null
  imageMaxHeight: string | null
  overflowX: number
}

async function launchChromium(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chrome' })
  } catch {
    // CI 只装了 Playwright 自带的 Chromium。
    return chromium.launch()
  }
}

async function openPage(browser: Browser, width: number, height = 900, delayMs = 0) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  const css = await productionCss()
  const bundle = await buildFixtureBundle(ENTRY)
  await serveShell(context, `${css}\n${bundle.css}`)
  const pics = await fixtures()
  await context.route('**/img/**', async (route) => {
    const url = route.request().url()
    const name = (Object.keys(pics) as ShapeName[]).find((key) => url.includes(`/img/${key}/`))
    if (delayMs) await new Promise((done) => setTimeout(done, delayMs))
    if (!name) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({ status: 200, contentType: 'image/png', body: pics[name] })
  })
  const page = await context.newPage()
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message.slice(0, 240)))
  await page.goto('http://post-qa.test/')
  await page.evaluate((shell) => { document.getElementById('root')!.innerHTML = shell }, SHELL)
  await page.addScriptTag({ content: bundle.js })
  await page.waitForFunction(() => Boolean((window as unknown as { __ready?: boolean }).__ready))
  return { page, context }
}

async function mount(page: Page, items: unknown[]) {
  await page.evaluate(
    (rows) => (window as unknown as { __mount: (rows: unknown[]) => void }).__mount(rows),
    items,
  )
  await page.waitForSelector('.post-media-carousel')
}

const measure = async (page: Page) => page.evaluate(MEASURE) as Promise<Measurement>

const media = (name: ShapeName, shape: { width: number; height: number } | null, extra: Record<string, unknown> = {}) => ({
  id: name,
  url: `/img/${name}/p.png`,
  mediaType: 'IMAGE',
  videoUrl: null,
  width: shape?.width ?? null,
  height: shape?.height ?? null,
  ...extra,
})

async function save(name: string, page: Page) {
  if (!QA) return
  await mkdir(OUT, { recursive: true })
  await page.screenshot({ path: join(OUT, name), fullPage: false })
}

test('首次渲染即铺满：竖图加载前后宽度一致、无左右留白、比例不变形', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 390, 900, 900)
    await mount(page, [media('portrait', SHAPES.portrait)])
    const loading = await measure(page)
    assert.ok(loading, '媒体区域已渲染')
    assert.equal(loading.complete, false, '01 图片仍在加载，测到的是首次渲染布局')
    // 1/2/7：加载前图片元素就已经和容器同宽（自然比例驱动，不依赖 JS 测量）
    assert.ok(Math.abs(loading.image.width - loading.carousel.width) <= 1,
      `02 加载前图片宽度=容器宽度（${loading.image.width} vs ${loading.carousel.width}）`)
    assert.ok(Math.abs(loading.image.left - loading.carousel.left) <= 1,
      `03 加载前图片左边缘贴住容器（${loading.image.left} vs ${loading.carousel.left}）`)
    assert.equal(loading.sizing, 'natural', '04 未测量前按自然比例排布')
    // 8/9：加载前有同宽占位高度，来自可信元数据 900×1200
    const reserved = loading.carousel.width * (SHAPES.portrait.height / SHAPES.portrait.width)
    assert.ok(Math.abs(loading.carousel.height - reserved) <= 2,
      `05 占位高度按元数据 3:4 预留（${loading.carousel.height.toFixed(1)} vs ${reserved.toFixed(1)}）`)
    await save('media-portrait-loading-390.png', page)

    await page.waitForFunction(() => {
      const img = document.querySelector('.post-media-carousel-image') as HTMLImageElement | null
      return Boolean(img && img.complete && img.naturalWidth)
    })
    await page.waitForTimeout(120)
    const loaded = await measure(page)
    assert.deepEqual(loaded.natural, { width: 900, height: 1200 }, '06 真实解码尺寸 900×1200')
    assert.ok(Math.abs(loaded.image.width - loading.image.width) <= 0.5,
      `07 加载完成后图片宽度不变（${loading.image.width} → ${loaded.image.width}）`)
    assert.ok(Math.abs(loaded.image.left - loading.image.left) <= 0.5, '08 加载完成后左边缘不移动')
    assert.ok(Math.abs(loaded.carousel.height - loaded.image.height) <= 1,
      `09 容器高度等于图片高度（${loaded.carousel.height} vs ${loaded.image.height}）`)
    assert.ok(Math.abs(loaded.image.height / loaded.image.width - 1200 / 900) < 0.01, '10 比例为原始 3:4，未拉伸')
    assert.equal(loaded.objectFit, 'contain', '11 object-fit 是 contain，不是 cover')
    assert.ok(loaded.overflowX <= 0, '12 没有横向溢出')
    await save('media-portrait-loaded-390.png', page)
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'media-portrait-geometry.json'), JSON.stringify({ loading, loaded }, null, 2))
    }
    await context.close()
  } finally { await browser.close() }
})

test('旧帖子缺少宽高：安全降级但绝不出现左右留白', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 390, 900, 900)
    await mount(page, [media('portrait', null)])
    const loading = await measure(page)
    assert.equal(loading.sizing, 'natural', '13 没有元数据时按自然比例排布')
    assert.ok(Math.abs(loading.image.width - loading.carousel.width) <= 1, '14 没有元数据也先铺满宽度')
    assert.ok(Math.abs(loading.carousel.height - loading.carousel.width * 0.75) <= 2,
      `15 无元数据时按 4:3 预留同宽占位（${loading.carousel.height.toFixed(1)}）`)
    await page.waitForFunction(() => {
      const img = document.querySelector('.post-media-carousel-image') as HTMLImageElement | null
      return Boolean(img && img.complete && img.naturalWidth)
    })
    await page.waitForTimeout(120)
    const loaded = await measure(page)
    assert.ok(Math.abs(loaded.image.width - loading.image.width) <= 0.5, '16 降级路径加载后宽度同样不变')
    assert.ok(Math.abs(loaded.image.height / loaded.image.width - 4 / 3) < 0.01, '17 降级路径仍保持原始 3:4')
    assert.ok(loaded.image.left <= loaded.carousel.left + 1, '18 降级路径没有左右留白')
    await save('media-legacy-no-metadata-390.png', page)
    await context.close()
  } finally { await browser.close() }
})

test('横图、方图、长图、全景图：宽度都等于容器，高度由原始比例决定', async () => {
  const browser = await launchChromium()
  try {
    const rows: Record<string, { width: number; height: number; ratio: number }> = {}
    for (const name of ['landscape', 'square', 'long', 'panorama'] as ShapeName[]) {
      const { page, context } = await openPage(browser, 390, 900, 0)
      await mount(page, [media(name, SHAPES[name])])
      await page.waitForFunction(() => {
        const img = document.querySelector('.post-media-carousel-image') as HTMLImageElement | null
        return Boolean(img && img.complete && img.naturalWidth)
      })
      await page.waitForTimeout(80)
      const box = await measure(page)
      const ratio = SHAPES[name].height / SHAPES[name].width
      assert.ok(Math.abs(box.image.width - box.carousel.width) <= 1,
        `19 ${name} 图片宽度等于容器（${box.image.width} vs ${box.carousel.width}）`)
      assert.ok(Math.abs(box.image.height - box.image.width * ratio) <= 2,
        `20 ${name} 高度=宽度×原始比例（${box.image.height} vs ${(box.image.width * ratio).toFixed(1)}）`)
      assert.ok(box.image.height <= box.carousel.height + 1, `21 ${name} 图片没有被容器裁掉`)
      rows[name] = { width: box.image.width, height: box.image.height, ratio: 1 / (ratio || 1) }
      await save(`media-${name}-390.png`, page)
      await context.close()
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'media-shapes.json'), JSON.stringify(rows, null, 2))
    }
  } finally { await browser.close() }
})

test('多图轮播：首图与后续图片宽度一致，切换不改变媒体区域宽度', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 390, 900, 0)
    await mount(page, [media('portrait', SHAPES.portrait), media('landscape', SHAPES.landscape)])
    await page.waitForFunction(() => document.querySelectorAll('.post-media-carousel-image').length === 2)
    const first = await measure(page)
    await page.getByRole('button', { name: '下一张图片' }).click()
    await page.waitForTimeout(700)
    const second = await measure(page)
    assert.ok(Math.abs(first.image.width - second.image.width) <= 1,
      `22 首图与第二张图片宽度一致（${first.image.width} vs ${second.image.width}）`)
    assert.ok(Math.abs(second.image.width - second.carousel.width) <= 1, '23 第二张同样铺满宽度')
    assert.ok(Math.abs(second.carousel.left - first.carousel.left) <= 1, '24 切换图片不会改变媒体区域左边缘')
    await save('media-multi-second-390.png', page)
    await context.close()
  } finally { await browser.close() }
})

test('实况照片：静态封面与视频层几何完全一致，且不裁剪', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 390, 900, 0)
    await mount(page, [{
      id: 'live', url: '/img/portrait/p.png', mediaType: 'LIVE_PHOTO',
      videoUrl: '/media/live.mp4', width: 900, height: 1200,
    }])
    await page.waitForFunction(() => {
      const img = document.querySelector('.post-media-carousel-image') as HTMLImageElement | null
      return Boolean(img && img.complete && img.naturalWidth)
    })
    await page.waitForTimeout(120)
    const geometry = await page.evaluate(`(() => {
      const box = (node) => { if (!node) return null; const r = node.getBoundingClientRect()
        return { left: +r.left.toFixed(2), top: +r.top.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2) } }
      const surface = document.querySelector('.live-photo-surface')
      const layer = document.querySelector('.live-photo-video-layer')
      const video = document.querySelector('.live-photo-video-layer video')
      const img = document.querySelector('.post-media-carousel-image')
      return { surface: box(surface), layer: box(layer), video: box(video), image: box(img),
        videoFit: video ? getComputedStyle(video).objectFit : null,
        coverFit: img ? getComputedStyle(img).objectFit : null }
    })()`) as {
      surface: { left: number; top: number; width: number; height: number }
      layer: { left: number; top: number; width: number; height: number }
      video: { left: number; top: number; width: number; height: number }
      image: { left: number; top: number; width: number; height: number }
      videoFit: string | null
      coverFit: string | null
    }
    assert.deepEqual(geometry.layer, geometry.image, '25 视频层与静态封面几何完全一致')
    assert.deepEqual(geometry.video, geometry.image, '26 video 元素与封面同框')
    assert.equal(geometry.videoFit, 'contain', '27 视频使用 contain，不裁剪')
    assert.notEqual(geometry.coverFit, 'cover', '28 封面没有使用 cover')
    await save('media-live-geometry-390.png', page)
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'media-live-geometry.json'), JSON.stringify(geometry, null, 2))
    }
    await context.close()
  } finally { await browser.close() }
})

test('360 / 390 / 430 / PC：移动端贴边，PC 不突破主列', async () => {
  const browser = await launchChromium()
  try {
    const rows: Array<Record<string, number | string>> = []
    for (const width of [360, 390, 430, 1280, 1440, 1920]) {
      const { page, context } = await openPage(browser, width, 900, 0)
      await mount(page, [media('landscape', SHAPES.landscape)])
      await page.waitForFunction(() => {
        const img = document.querySelector('.post-media-carousel-image') as HTMLImageElement | null
        return Boolean(img && img.complete && img.naturalWidth)
      })
      await page.waitForTimeout(80)
      const box = await measure(page)
      assert.ok(Math.abs(box.image.width - box.carousel.width) <= 1, `29 ${width}px 图片铺满容器`)
      if (width <= 767) {
        assert.ok(Math.abs(box.carousel.width - width) <= 1,
          `30 ${width}px 移动端媒体贴住屏幕两侧（${box.carousel.width}）`)
        assert.ok(box.carousel.left <= 1 && box.carousel.right >= width - 1, `31 ${width}px 左右无留白`)
      } else {
        const contentWidth = box.article.width
        assert.ok(box.carousel.width <= contentWidth + 1,
          `32 ${width}px PC 端不突破正文主列（${box.carousel.width} vs ${contentWidth}）`)
        assert.ok(box.carousel.left >= box.main.left - 1 && box.carousel.right <= box.main.right + 1,
          '33 PC 端不突破页面宽度')
        assert.ok(box.carousel.width <= 801,
          `32b ${width}px 桌面媒体限宽 800（${box.carousel.width}）`)
        assert.ok(box.carousel.height <= 900 * 0.75 + 1,
          `32c ${width}px 桌面媒体限高 75vh（${box.carousel.height}）`)
        assert.ok(box.natural, '32d 桌面图片已有原始尺寸')
        assert.ok(Math.abs((box.image.width / box.image.height) - (box.natural.width / box.natural.height)) < 0.02,
          '32e 桌面图片保持原始比例')
      }
      assert.ok(box.overflowX <= 0, `34 ${width}px 无横向溢出`)
      rows.push({ viewport: width, carousel: box.carousel.width, image: box.image.width, article: box.article.width })
      await save(`media-width-${width}.png`, page)
      await context.close()
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'media-widths.json'), JSON.stringify(rows, null, 2))
    }
  } finally { await browser.close() }
})

test('桌面 1280/1440/1920：横竖方超长图都不超过 800×75vh 且保持比例', async () => {
  const browser = await launchChromium()
  try {
    for (const width of [1280, 1440, 1920]) {
      for (const name of ['portrait', 'landscape', 'square', 'long', 'panorama'] as ShapeName[]) {
        const { page, context } = await openPage(browser, width, 900, 0)
        await mount(page, [media(name, SHAPES[name])])
        await page.waitForFunction(() => {
          const img = document.querySelector('.post-media-carousel-image') as HTMLImageElement | null
          return Boolean(img && img.complete && img.naturalWidth)
        })
        await page.waitForTimeout(60)
        const box = await measure(page)
        assert.ok(box.carousel.width <= 801, `${width}/${name} 媒体宽度不超过 800（${box.carousel.width}）`)
        assert.ok(box.carousel.height <= 676, `${width}/${name} 媒体高度不超过 75vh（${box.carousel.height}）`)
        assert.equal(box.objectFit, 'contain', `${width}/${name} 使用 contain 不裁切`)
        assert.ok(box.natural, `${width}/${name} 有自然尺寸`)
        assert.equal(box.natural.width, SHAPES[name].width, `${width}/${name} 原图宽度未被改写`)
        assert.equal(box.natural.height, SHAPES[name].height, `${width}/${name} 原图高度未被改写`)
        assert.ok(box.image.width <= box.carousel.width + 1 && box.image.height <= box.carousel.height + 1,
          `${width}/${name} 图片被 contain 在媒体盒内`)
        assert.ok(box.overflowX <= 0, `${width}/${name} 无横向溢出`)
        await context.close()
      }
    }
  } finally { await browser.close() }
})

test('WebKit：同样的首次渲染铺满与加载后不变形', async (t) => {
  let browser: Browser
  try {
    browser = await webkit.launch()
  } catch {
    // 本机 / macOS runner 才有 WebKit；CI 镜像未安装时如实跳过，不用 UA 冒充。
    t.skip('当前环境未安装 Playwright WebKit')
    return
  }
  try {
    const { page, context } = await openPage(browser, 390, 900, 700)
    await mount(page, [media('portrait', SHAPES.portrait)])
    const loading = await measure(page)
    assert.equal(loading.complete, false, '35 WebKit 图片仍在加载')
    assert.ok(Math.abs(loading.image.width - loading.carousel.width) <= 1, '36 WebKit 加载前即铺满宽度')
    assert.ok(Math.abs(loading.image.left - loading.carousel.left) <= 1, '37 WebKit 加载前无左右留白')
    await page.waitForFunction(() => {
      const img = document.querySelector('.post-media-carousel-image') as HTMLImageElement | null
      return Boolean(img && img.complete && img.naturalWidth)
    })
    await page.waitForTimeout(160)
    const loaded = await measure(page)
    assert.ok(Math.abs(loaded.image.width - loading.image.width) <= 0.5, '38 WebKit 加载前后宽度不变')
    assert.ok(Math.abs(loaded.image.height / loaded.image.width - 4 / 3) < 0.01, '39 WebKit 比例正确')
    await save('media-webkit-390.png', page)
    await context.close()
  } finally { await browser.close() }
})
