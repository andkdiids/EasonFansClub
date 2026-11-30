import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { DEFAULT_MEDIA_ASPECT, mediaAspectStyle, mediaPlaceholderHeight, mediaPlaceholderStyle } from '@/lib/media-aspect'

const page = () => readFile('app/posts/[postId]/page.tsx', 'utf8')

test('帖子详情页顺序：标题 → 图片 → 正文 → 话题 → 时间/IP → 点赞 → 评论', async () => {
  const source = await page()
  const at = (needle: string) => {
    const index = source.indexOf(needle)
    assert.ok(index >= 0, `页面里必须有 ${needle}`)
    return index
  }
  const title = at('className="post-detail-title')
  const media = at('<PostMediaCarousel')
  const content = at('<RichPostContent')
  const topics = at('aria-label="帖子话题"')
  const meta = at('className="post-detail-meta"')
  assert.ok(title < media, '标题在图片之前')
  assert.ok(media < content, '图片在正文之前')
  assert.ok(content < topics, '话题在正文之后')
  assert.ok(topics < meta, '话题在发布时间与 IP 属地之前')
})

test('话题只渲染一次，且为空时不渲染容器', async () => {
  const source = await page()
  const matches = source.match(/aria-label="帖子话题"/g) ?? []
  assert.equal(matches.length, 1, '整页只有一个话题容器')
  const nav = source.slice(source.indexOf('aria-label="帖子话题"') - 220, source.indexOf('aria-label="帖子话题"') + 40)
  assert.match(nav, /post\.PostTopic\.length \? <nav/, '没有话题时不渲染空容器')
  // 标题与图片之间不再保留任何话题区（含空白占位）
  const between = source.slice(source.indexOf('className="post-detail-title'), source.indexOf('<PostMediaCarousel'))
  assert.doesNotMatch(between, /PostTopic/, '标题与图片之间没有话题区域')
})

test('标题不使用 balance，也不为旧分享按钮预留宽度', async () => {
  const css = await readFile('app/globals.css', 'utf8')
  assert.match(css, /\.post-detail-title\{margin:0;width:auto;max-width:none;text-wrap:wrap;overflow-wrap:break-word;word-break:normal\}/)
  assert.doesNotMatch(css, /\.post-detail-title\{[^}]*text-wrap:balance/)
  assert.doesNotMatch(css, /\.post-detail-title\{[^}]*(padding-right|margin-right|width:fit-content|max-width:[0-9])/)
})

test('作者栏勋章上限 7，窄屏按容器宽度递减', async () => {
  const source = await page()
  assert.match(source, /maxDisplay=\{7\}/, '详情页作者栏最多 7 枚')
  const css = await readFile('app/globals.css', 'utf8')
  assert.ok(css.includes('@container (max-width:420px){.post-detail-author-name .user-display-badge-list>:nth-child(n+7){display:none}}'),
    '容器宽 ≤420px 时最多 6 枚')
  assert.ok(css.includes('@container (max-width:380px){.post-detail-author-name .user-display-badge-list>:nth-child(n+6){display:none}}'),
    '容器宽 ≤380px 时最多 5 枚')
  assert.ok(css.includes('@container (max-width:350px){.post-detail-author-name .user-display-badge-list>:nth-child(n+5){display:none}}'),
    '容器宽 ≤350px 时最多 4 枚')
  assert.ok(css.includes('.post-detail-author-bar{container-type:inline-size}'), '作者栏是容器查询的宿主')
})

test('媒体占位高度按同宽容器计算，缺少元数据时回到 4:3', () => {
  assert.equal(mediaPlaceholderHeight('900 / 1200'), 'calc(100cqw * 1200 / 900)')
  assert.equal(mediaPlaceholderHeight(null), null)
  assert.deepEqual(mediaPlaceholderStyle(null), {})
  assert.deepEqual(mediaPlaceholderStyle('3 / 4'), { '--post-media-placeholder': 'calc(100cqw * 4 / 3)' })
  // 未测量时不再写死一个比例：只有真实测量值才能钉住盒子。
  assert.deepEqual(mediaAspectStyle(null), {})
  assert.deepEqual(mediaAspectStyle('3 / 4'), { '--post-media-aspect': '3 / 4' })
  assert.equal(DEFAULT_MEDIA_ASPECT, '4 / 3')
})

test('轮播只对帖子详情使用 10 秒，其他组件仍用各自节奏', async () => {
  const carousel = await readFile('components/PostMediaCarousel.tsx', 'utf8')
  assert.match(carousel, /export const POST_DETAIL_CAROUSEL_INTERVAL_MS = 10_000/)
  assert.match(carousel, /\}, POST_DETAIL_CAROUSEL_INTERVAL_MS\)/)
  assert.doesNotMatch(carousel, /IMAGE_VIEWER_AUTO_PLAY_INTERVAL_MS/)
  const viewer = await readFile('components/ImageViewer.tsx', 'utf8')
  assert.match(viewer, /export const IMAGE_VIEWER_AUTO_PLAY_INTERVAL_MS = 3_000/, '大图查看器保持原间隔')
})
