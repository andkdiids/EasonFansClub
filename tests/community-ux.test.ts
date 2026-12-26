import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')

test('推荐页桌面刷新按钮复用现有 loadPage，移动端隐藏且避免重复请求', () => {
  const home = read('components/ForumHome.tsx')
  const discovery = read('components/ForumDiscoveryHome.tsx')
  const css = read('app/globals.css')

  assert.match(home, /<ForumDiscoveryHome\b[^>]*\bshowDesktopRefresh\b/)
  assert.match(discovery, /showDesktopRefresh && mode === 'recommend'/)
  assert.match(discovery, /onClick=\{\(\) => void refresh\(true\)\}/)
  assert.match(discovery, /disabled=\{isRefreshing\}/)
  assert.match(discovery, /if \(refreshingRef\.current\) return/)
  assert.match(discovery, /await loadPage\(true, true\)/)
  assert.doesNotMatch(discovery, /window\.location\.reload|router\.refresh\(\)/)
  assert.match(css, /@media \(max-width:767px\)[\s\S]*\.forum-discovery-refresh-button \{ display:none; \}/)
  assert.match(css, /\.forum-discovery-refresh-button\.is-refreshing span \{ animation:forum-discovery-refresh-spin/)
})

test('帖子详情外层轮播10秒，大图默认手动，显式共享自动播放仍为3秒', () => {
  const viewer = read('components/ImageViewer.tsx')
  const carousel = read('components/PostMediaCarousel.tsx')
  const postPage = read('app/posts/[postId]/page.tsx')
  const detailController = read('components/ForumDiscoveryDetailController.tsx')

  assert.match(viewer, /IMAGE_VIEWER_AUTO_PLAY_INTERVAL_MS = 3_000/)
  assert.match(viewer, /autoPlay && viewerItems\.length > 1/)
  assert.match(viewer, /window\.setTimeout\(/)
  assert.match(viewer, /\}, IMAGE_VIEWER_AUTO_PLAY_INTERVAL_MS\)/)
  assert.match(viewer, /\(safeCurrentIndex \+ 1\) % viewerItems\.length/)
  assert.match(viewer, /clearAutoPlayTimeout\(\)/)
  assert.match(viewer, /useEffect\(\(\) => \(\) => clearAutoPlayTimeout\(\)/)
  assert.match(viewer, /const beginInteraction = useCallback/)
  assert.match(viewer, /const endInteraction = useCallback/)
  assert.match(viewer, /onPointerDown[\s\S]*beginInteraction\(\)/)
  assert.match(viewer, /onPointerMove[\s\S]*beginInteraction\(\)/)
  assert.match(viewer, /onWheel[\s\S]*beginInteraction\(\)[\s\S]*endInteraction\(\)/)
  assert.doesNotMatch(viewer, /hasUserInteracted|pauseAutoPlay|open && zoom !== 1/)
  assert.match(viewer, /document\.visibilityState === 'visible'/)
  assert.match(viewer, /onOpenChange\?\.\(true\)/)
  assert.match(viewer, /onOpenChange\?\.\(false\)/)
  assert.match(viewer, /onIndexChange\?\.\(nextIndex, (?:viewerItems|openedItems)\[nextIndex\]\?\.id\)/)
  assert.match(viewer, /goTo\(safeCurrentIndex - 1\)/)
  assert.match(carousel, /gallery=\{viewerGallery\}/)
  assert.match(carousel, /autoPlay=\{false\}/)
  assert.match(carousel, /viewerGallery = items[\s\S]*filter\(\(item\) => !item\.broken && !postVideoSourcesFromCover\(item\.url\)\)/)
  assert.match(carousel, /pageAutoPlayTimeoutRef/)
  // 帖子全屏默认手动，显式调用自动播放的共享查看器保留3秒节奏。
  assert.match(carousel, /export const POST_DETAIL_CAROUSEL_INTERVAL_MS = 10_000/)
  assert.match(carousel, /\}, POST_DETAIL_CAROUSEL_INTERVAL_MS\)/)
  assert.doesNotMatch(carousel, /IMAGE_VIEWER_AUTO_PLAY_INTERVAL_MS/)
  assert.match(carousel, /isViewerOpen/)
  assert.match(carousel, /onOpenChange=\{\(open\) => handleViewerOpenChange\(open, item\.id\)\}/)
  assert.match(carousel, /onIndexChange=\{handleViewerIndexChange\}/)
  assert.match(postPage, /where: \{ type: \{ in: \[\.\.\.POST_MEDIA_VISIBLE_TYPES\] \} \}/)
  assert.match(postPage, /hasReplyTarget=\{Boolean\(focusId\)\}/)
  assert.match(detailController, /if \(hasReplyTarget \|\| window\.location\.hash\) return/)
  assert.match(detailController, /window\.scrollTo\(\{ left: 0, top: 0, behavior: 'auto' \}\)/)
})

test('帖子详情顶栏把分享收进纸飞机菜单，窄屏下不挤压返回与昵称', () => {
  const topbar = read('components/ForumDiscoveryDetailTopbar.tsx')
  const css = read('app/globals.css')
  // 分享不再是独立图标按钮，而是纸飞机菜单的第一项；面板由 ShareButton 传送门渲染。
  assert.match(topbar, /label: '分享帖子'/)
  assert.match(topbar, /hideTrigger/)
  assert.doesNotMatch(topbar, /forum-discovery-detail-share/)
  assert.match(css, /\.post-detail-author-actions\{display:flex;flex:none;/)
  assert.match(css, /\.post-detail-author-name \.user-display-name-text\{[^}]*text-overflow:ellipsis/)
  assert.match(css, /\.post-detail-author-bar \.post-management-menu-trigger\{[^}]*width:38px/)
  // 昵称与勋章可压缩，返回与纸飞机不可压缩。
  assert.match(css, /\.post-detail-author-identity\{display:flex;min-width:0;flex:1 1 auto/)
})

test('帖子详情只有纸飞机一处分享入口，不再渲染卡片头与额外顶部工具栏', () => {
  const detail = read('app/posts/[postId]/page.tsx')
  const topbar = read('components/ForumDiscoveryDetailTopbar.tsx')
  const css = read('app/globals.css')

  assert.doesNotMatch(detail, /<ShareButton/)
  assert.doesNotMatch(detail, /post-detail-card-header|post-detail-desktop-share/)
  assert.equal((topbar.match(/<ShareButton/g) || []).length, 1)
  assert.match(topbar, /hideTrigger/)
  assert.match(css, /body:has\(\.forum-discovery-detail-shell\) \.app-topbar,\s*\nbody:has\(\.forum-discovery-detail-shell\) \.app-mobile-nav \{ display:none; \}/)
})
