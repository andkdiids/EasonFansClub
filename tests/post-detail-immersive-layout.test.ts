import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import {
  DEFAULT_MEDIA_ASPECT,
  mediaAspectRatio,
  mediaAspectStyle,
  mediaPlaceholderHeight,
  resolveMediaAspect,
  sameMediaAspect,
  shouldLetterboxVideo,
} from '../lib/media-aspect.ts'

const root = process.cwd()
const read = (file: string) => readFileSync(join(root, file), 'utf8')

const detailPage = read('app/posts/[postId]/page.tsx')
const carousel = read('components/PostMediaCarousel.tsx')
const surface = read('components/live-photo/LivePhotoSurface.tsx')
const badge = read('components/live-photo/LivePhotoBadge.tsx')
const topbar = read('components/ForumDiscoveryDetailTopbar.tsx')
const postActions = read('components/PostActions.tsx')
const replies = read('components/PostRepliesSection.tsx')
const css = read('app/globals.css')

function ruleFor(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`(?:^|\\n)\\s*${escaped}[^{]*\\{([^}]*)\\}`))
  return match ? match[1] : ''
}

test('媒体容器比例来自封面自身像素，而不是写死的 4/3', () => {
  // 9:16 竖版、16:9 横版、1:1 方图、1:8 超长图都必须得到自身比例。
  assert.equal(mediaAspectRatio(1080, 1920), '1080 / 1920')
  assert.equal(mediaAspectRatio(1920, 1080), '1920 / 1080')
  assert.equal(mediaAspectRatio(1080, 1080), '1080 / 1080')
  assert.equal(mediaAspectRatio(500, 4000), '500 / 4000')
  // 字符串尺寸（部分上传链路以字符串落库）同样可用。
  assert.equal(mediaAspectRatio('1170', '2532'), '1170 / 2532')
})

test('尺寸缺失或离谱时不写死比例，只用同宽占位高度兜住布局', () => {
  assert.equal(mediaAspectRatio(undefined, 1080), null)
  assert.equal(mediaAspectRatio(0, 1080), null)
  assert.equal(mediaAspectRatio('abc', 'def'), null)
  assert.equal(mediaAspectRatio(1, 1000), null, '1:1000 视为坏元数据')
  assert.equal(mediaAspectRatio(4000, 100), null, '40:1 视为坏元数据')
  // 没有可信比例时不再把 4/3 当成盒子：图片按自身比例铺满宽度，
  // 只预留一个同高占位（容器宽度 × 4/3），所以永远不会压成 0 高。
  assert.deepEqual(mediaAspectStyle(null), {})
  assert.deepEqual(mediaAspectStyle('1080 / 1920'), { '--post-media-aspect': '1080 / 1920' })
  assert.equal(mediaPlaceholderHeight(null), null, '缺少元数据时由 CSS 的 75cqw 兜底')
  assert.equal(mediaPlaceholderHeight('1080 / 1920'), 'calc(100cqw * 1920 / 1080)')
  assert.match(css, /data-media-sizing='natural'\][^{]*\{[^}]*min-height:var\(--post-media-placeholder,75cqw\)/)
})

test('实测尺寸优先于元数据，两者都不可用时返回 null', () => {
  assert.equal(resolveMediaAspect({ width: 1080, height: 1920 }, { width: 1920, height: 1080 }), '1080 / 1920')
  assert.equal(resolveMediaAspect(null, { width: 1600, height: 900 }), '1600 / 900')
  assert.equal(resolveMediaAspect(undefined, undefined), null)
})

test('实况静态与视频同比例时不加黑边，比例不同时必须保留完整画面', () => {
  assert.ok(sameMediaAspect({ width: 1080, height: 1920 }, { width: 1080, height: 1920 }))
  assert.ok(sameMediaAspect({ width: 1080, height: 1920 }, { width: 540, height: 960 }), '缩放不改变形状')
  assert.equal(sameMediaAspect({ width: 1080, height: 1920 }, { width: 1920, height: 1080 }), false)
  assert.equal(sameMediaAspect(null, { width: 1080, height: 1920 }), false)

  assert.equal(shouldLetterboxVideo({ width: 1080, height: 1920 }, { width: 1080, height: 1920 }), false)
  assert.equal(shouldLetterboxVideo({ width: 1080, height: 1920 }, { width: 1920, height: 1080 }), true)
  // 尺寸未知时不能武断裁切；CSS 的 contain 已能兜底。
  assert.equal(shouldLetterboxVideo(null, { width: 1920, height: 1080 }), false)
})

test('详情页媒体容器按可变比例布局，取消固定高度与覆盖裁剪', () => {
  const base = ruleFor('.post-media-carousel')
  assert.match(base, /max-width:\s*none/)
  assert.doesNotMatch(base, /height:\s*\d/, '容器不得写死高度')

  const sized = ruleFor('.post-media-carousel-multiple')
  assert.match(css, /\.post-media-carousel-multiple,\s*\.post-media-carousel-single\s*\{\s*aspect-ratio:\s*var\(--post-media-aspect/)
  assert.doesNotMatch(sized, /height:/, '比例容器不得叠加固定高度')

  assert.match(css, /\.live-photo-video-layer video\{[^}]*object-fit:contain[^}]*\}/)
  assert.doesNotMatch(css, /\.live-photo-video-layer video\{[^}]*object-fit:cover/)
  assert.match(css, /\.live-photo-video-layer\.is-visible\{background:transparent/)
  // 静态封面同样 contain，不使用 cover 放大。
  assert.match(css, /\.post-media-carousel-image \{[^}]*object-fit:contain/)
})

test('轮播只在拿到实测比例后钉住盒子，静态与视频共用同一容器', () => {
  assert.match(carousel, /import \{[^}]*mediaAspectStyle[^}]*\} from '@\/lib\/media-aspect'/)
  assert.match(carousel, /const activeAspect = mediaAspectRatio\(measuredSizes\[activeItem\.id\]\?\.width, measuredSizes\[activeItem\.id\]\?\.height\)/)
  assert.match(carousel, /style=\{frameStyle\}/)
  assert.match(carousel, /data-media-sizing=\{sizing\}/)
  // 未测量时用自然比例排布，绝不让盒子先按 4/3 把图片缩小。
  assert.match(carousel, /const sizing = activeAspect \? 'ratio' : 'natural'/)
  // 图片与实况走同一个 ImageViewer 实例：同一 slide、同一盒子，没有第二套几何。
  assert.match(carousel, /<ImageViewer[\s\S]*?videoUrl=\{item\.videoUrl\}/)
  assert.match(carousel, /onMediaLoad=\{\(size\) => handleMediaLoad\(item\.id, size\)\}/)
  assert.match(read('components/ImageViewer.tsx'), /<LivePhotoSurface/)
  // 视频层是容器内的绝对定位层，不与封面并列成第二个盒子。
  assert.match(css, /\.live-photo-video-layer\{position:absolute;inset:0/)
  // 播放不得改动容器尺寸：视频层不声明 height 变量或 aspect-ratio。
  const layer = ruleFor('.live-photo-video-layer')
  assert.doesNotMatch(layer, /aspect-ratio/)
})

test('实况封面常驻底层，点开只加视频层，播放结束回封面不跳动', () => {
  // 封面图始终渲染，并在 onLoad 上报自然尺寸，比例差异被显式记录。
  assert.match(surface, /naturalWidth/)
  assert.match(surface, /onMediaLoad\?\.\(next\)/)
  assert.match(surface, /data-live-photo-aspect=/)
  assert.match(surface, /LIVE_PHOTO_REVEAL_TIMEOUT_MS/)
})

test('LIVE 徽标保持同心圆环 + LIVE 文案，不使用播放三角或摄像机图标', () => {
  assert.match(badge, /<circle[^>]*r="10"[^>]*strokeDasharray="1\.4 2\.2"/)
  assert.match(badge, /r="5\.8"/)
  assert.match(badge, /r="2\.6"/)
  assert.match(badge, /\{label\}/)
  assert.doesNotMatch(badge, /<path[^>]*M\s*8/, '不得出现播放三角形路径')
  assert.doesNotMatch(badge, /实况/)
})

test('详情页只隐藏全局顶部导航，其他页面不受影响', () => {
  // 不使用 !important：游戏沉浸 CSS 在其分节之后禁止该写法，靠更高特异性实现。
  assert.match(css, /body:has\(\.forum-discovery-detail-shell\) \.app-topbar,\s*\nbody:has\(\.forum-discovery-detail-shell\) \.app-mobile-nav \{ display:none; \}/)
  assert.doesNotMatch(css.slice(css.indexOf('.immersive-game-layout')), /display:\s*none\s*!important/)
  // 选择器必须锚定详情页容器，不能写成全局 .app-topbar。
  assert.doesNotMatch(css, /(?:^|\n)\.app-topbar\s*\{[^}]*display:\s*none/)
  assert.match(css, /\.forum-discovery-detail-topbar\.post-detail-author-bar\{[^}]*position:sticky/)
  assert.match(css, /\.forum-discovery-detail-topbar\.post-detail-author-bar\{[^}]*env\(safe-area-inset-top/)
})

test('作者顶栏由返回、头像昵称勋章、纸飞机组成，不再有独立分享与点点点', () => {
  assert.match(topbar, /post-detail-author-bar/)
  assert.match(topbar, /aria-label="返回上一页"/)
  assert.match(topbar, /post-detail-author-identity/)
  assert.match(topbar, /trigger="paper-plane"/)
  assert.doesNotMatch(topbar, /forum-discovery-detail-share/)
  assert.doesNotMatch(topbar, /⋯|\.\.\./)
  // 长昵称不得挤压两侧按钮。
  assert.match(css, /\.post-detail-author-name \.user-display-name-text\{[^}]*text-overflow:ellipsis/)
  assert.match(css, /\.post-detail-author-actions\{[^}]*flex:none/)
})

test('纸飞机菜单第一项固定为分享帖子，其后才是原有操作', () => {
  assert.match(postActions, /leadingItem/)
  assert.match(postActions, /post-management-menu-divider/)
  const leadingIndex = postActions.indexOf('leadingItem ? (')
  const dividerIndex = postActions.indexOf('post-management-menu-divider')
  const manageIndex = postActions.indexOf('管理帖子')
  assert.ok(leadingIndex > 0, '菜单必须渲染置顶项')
  assert.ok(leadingIndex < dividerIndex, '置顶项在分隔线之前')
  if (manageIndex > 0) assert.ok(dividerIndex < manageIndex, '分隔线在原操作之前')
  assert.match(topbar, /label: '分享帖子'/)
})

test('详情页信息顺序：作者栏 → 标题 → 全宽媒体 → 正文 → 发布时间/IP → 点赞用户 → 评论区', () => {
  const order = [
    '<ForumDiscoveryDetailTopbar',
    'post-detail-title',
    '<PostMediaCarousel',
    'post-detail-body',
    'post-detail-meta',
    '<LikeAvatars',
    '<PostRepliesSection',
  ].map((needle) => {
    const index = detailPage.indexOf(needle)
    assert.ok(index > 0, `缺少 ${needle}`)
    return index
  })
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(order[i - 1] < order[i], `顺序错误：第 ${i} 段位置不对`)
  }
})

test('详情页移除分区、等级、顶部浏览量、顶部回复量与旧返回栏', () => {
  assert.doesNotMatch(detailPage, /Lv\.\{?/)
  assert.doesNotMatch(detailPage, /forum-discovery-detail-legacy-back/)
  assert.doesNotMatch(detailPage, /post-detail-board-label|post-detail-section-badge/)
  // 浏览量仍在统计，只是不展示顶部数字。
  assert.match(detailPage, /<PostViewCounter[^>]*showCount=\{false\}/)
  // 顶部作者行里的“回复 N”已随卡片头移除，评论区计数保留。
  assert.equal((detailPage.match(/<IpRegionLabel/g) || []).length, 1, 'IP 属地只出现一次')
  assert.match(replies, /回复 \{replyCount\}/)
})

test('正文下方重复评论输入区已移除，底部“说点什么”承接', () => {
  assert.match(detailPage, /hideMobileComposer/)
  // 该触发入口在详情页不再渲染，其文案不得出现在详情页产物里。
  const triggerIndex = replies.indexOf('post-replies-mobile-composer-trigger')
  const guardIndex = replies.indexOf('hideMobileComposer ? null : (')
  assert.ok(guardIndex > 0 && guardIndex < triggerIndex, '触发入口必须被 hideMobileComposer 包裹')
  assert.match(css, /body:has\(\.forum-discovery-detail-shell\) \.post-replies-desktop-composer \{ display:none; \}/)
})

test('纯文字帖子不渲染空媒体容器，无标题不渲染空占位', () => {
  assert.match(detailPage, /\{displayMedia\.length \? \(\s*<PostMediaCarousel/)
  assert.match(detailPage, /\{publicPostTitle \? <h1 className="post-detail-title/)
  assert.match(detailPage, /\{post\.sticker\?\.url \? \(/)
})

test('移动端媒体区贴齐内容边缘，标题与正文保留内边距', () => {
  const article = css.match(/body:has\(\.forum-discovery-detail-shell\) \.post-detail-article \{ border:0;([^}]*)\}/)
  assert.ok(article, '缺少详情页文章容器规则')
  assert.match(article[1], /padding:0 16px 18px/)
  assert.match(css, /body:has\(\.forum-discovery-detail-shell\) \.post-detail-article \.post-media-carousel \{ width:calc\(100% \+ 32px\); max-width:none; margin-left:-16px; border-radius:0; \}/)
  assert.match(css, /body:has\(\.forum-discovery-detail-shell\) \.post-replies-section \{ padding:0 16px 20px; \}/)
})

test('多图切换保留数量指示，且切换只改变高度不改变实况比例', () => {
  assert.match(carousel, /post-media-carousel-counter/)
  assert.match(carousel, /post-media-carousel-multiple/)
  assert.match(css, /\.post-media-carousel-counter\.is-visible \{ opacity:1; \}/)
  // 轮播视图不锁定高度，切换更高比例的图时容器自然变高。
  const viewport = ruleFor('.post-media-carousel-viewport')
  assert.match(viewport, /overflow-x:auto/)
  assert.doesNotMatch(viewport, /height:\s*\d+px/)
})
