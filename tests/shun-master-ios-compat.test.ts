import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')
const client = read('app/shun-master/ShunMasterClient.tsx')
const globals = read('app/globals.css')
const shunCss = read('app/shun-master/shun.module.css')
const uuidTool = read('lib/utils/uuid.ts')

// ---------- P0：UUID 兼容（顺一手报 crypto.randomUUID is not a function） ----------

test('顺大师客户端不再直接调用 crypto.randomUUID（旧 iOS WKWebView 无此 API）', () => {
  assert.doesNotMatch(client, /(?:crypto|window\.crypto|globalThis\.crypto)\.randomUUID\s*\(/)
  assert.match(client, /createUUID\(\)/)
  assert.match(client, /import \{ createUUID \} from '@\/lib\/utils\/uuid'/)
})

test('顺一手与百宝箱请求 ID 生成失败时在发送请求前转为中文友好提示', () => {
  // 顺一手（attempt）与道具使用（submitBoxItem）都必须先拿到请求 ID 再发请求；
  // UUIDGenerationError 转成统一的友好提示，由 perform 的 finally 恢复按钮。
  assert.match(client, /try \{ requestId\.current = createUUID\(\) \} catch \{ throw new RequestError\('暂时无法完成操作，请稍后重试。'\) \}/)
  assert.match(client, /try \{ itemRequestId = createUUID\(\) \} catch \{ throw new RequestError\('暂时无法完成操作，请稍后重试。'\) \}/)
  // 请求 ID 在 savePending 之前生成，重试沿用同一 ID（网络重试不换新 ID）。
  assert.match(client, /savePending\('attempt', \{ id: requestId\.current, friendId, items: attemptItems\.current \}\)/)
  assert.match(client, /boxRequests\.current\.set\(key, itemRequestId\)/)
  assert.match(client, /savePending\(key, itemRequestId\)/)
})

test('顺大师重复点击防护与幂等机制保持不变', () => {
  assert.match(client, /if \(lock\.current\) return/)
  assert.match(client, /lock\.current = true/)
  assert.match(client, /finally \{\s*\n\s*lock\.current = false\s*\n\s*setBusy\(''\)/)
})

test('统一工具：randomUUID → getRandomValues RFC 9562 v4 → 无安全随机时抛错，禁止弱随机兜底', () => {
  assert.match(uuidTool, /export class UUIDGenerationError extends Error/)
  assert.match(uuidTool, /typeof cryptoApi\?\.randomUUID === 'function'/)
  assert.match(uuidTool, /getRandomValues/)
  assert.match(uuidTool, /bytes\[6\] = \(bytes\[6\] & 0x0f\) \| 0x40/)
  assert.match(uuidTool, /bytes\[8\] = \(bytes\[8\] & 0x3f\) \| 0x80/)
  assert.match(uuidTool, /throw new UUIDGenerationError\(\)/)
  assert.doesNotMatch(uuidTool, /Math\.random|Date\.now/)
})

test('其他客户端模块的同类直接调用已迁移到统一工具（服务端 Node 环境除外）', () => {
  const clientFiles = [
    'components/AngelGiftClient.tsx',
    'components/FriendDock.tsx',
    'components/concerts/ConcertDiscussion.tsx',
    'components/activities/TopicActivityV2Interactive.tsx',
    'components/activities/TopicActivityFormDesigner.tsx',
    'components/activities/TopicActivityV2Editor.tsx',
    'components/activities/TopicActivityV2LotteryAdmin.tsx',
    'components/activities/TopicActivityWizardIds.ts',
    'app/feedback/FeedbackCenter.tsx',
    'app/register/RegisterForm.tsx',
    'app/material-redemptions/[materialId]/MaterialRedemptionDetailClient.tsx',
    'components/salon/SalonUploadForm.tsx',
    'components/salon/SalonBadgeGrant.tsx',
    'components/FeedbackImageUploader.tsx',
    'components/ContentImageUploader.tsx',
    'components/NotificationProvider.tsx',
    'components/share/PostShareSheet.tsx',
    'lib/image-editor.ts',
    'lib/music-browser-playback.ts',
    'lib/studio/storage.ts',
    'app/profile/ProfileSettingsForm.tsx',
    'app/admin/shun-master/ShunItemGrantAdmin.tsx',
    'app/admin/user-rewards/UserRewardManager.tsx',
    'app/admin/global-points-grants/GlobalPointsGrantManager.tsx',
    'app/admin/activities/ActivityTargetedNotificationPanel.tsx',
    'app/admin/anywhere-door/ManualPostForm.tsx',
  ]
  for (const file of clientFiles) {
    const source = read(file)
    assert.doesNotMatch(source, /(?:crypto|window\.crypto|globalThis\.crypto)\.randomUUID\s*\(/, `${file} 仍直接调用 crypto.randomUUID`)
    assert.match(source, /createUUID\(/, `${file} 未使用统一工具 createUUID`)
  }
  // 天使的礼物（涉扣费）与顺大师一致：生成失败时在扣费前友好终止。
  const angel = read('components/AngelGiftClient.tsx')
  assert.match(angel, /setError\('暂时无法完成操作，请稍后重试。'\)/)
})

// ---------- P1：iOS 顶部导航重叠 ----------

test('全局顶栏有不透明背景兜底：不支持 color-mix 的 iOS 内核不再透明穿透', () => {
  const topbar = globals.match(/^\.app-topbar \{[^}]*\}/m)?.[0] ?? ''
  assert.match(topbar, /position:sticky/)
  // 先声明不透明兜底，再用 color-mix 覆盖（CSS 级联，Android 计算值不变）。
  const backgroundIndex = topbar.indexOf('background:var(--surface);')
  const colorMixIndex = topbar.indexOf('background:color-mix(in srgb,var(--surface),transparent 3%)')
  assert.ok(backgroundIndex >= 0, '顶栏缺少 background:var(--surface) 不透明兜底')
  assert.ok(colorMixIndex > backgroundIndex, 'color-mix 声明必须在不透明兜底之后')
})

test('移动端底部导航同样有不透明背景兜底', () => {
  const nav = globals.match(/\.app-mobile-nav \{ position:fixed;[^}]*\}/)?.[0] ?? ''
  const fallbackIndex = nav.indexOf('background:var(--surface-elevated);')
  const colorMixIndex = nav.indexOf('background:color-mix(in srgb,var(--surface-elevated),transparent 2%)')
  assert.ok(fallbackIndex >= 0, '底部导航缺少不透明兜底背景')
  assert.ok(colorMixIndex > fallbackIndex, 'color-mix 声明必须在不透明兜底之后')
})

test('修复不走临时 hack：不给顺大师加固定 margin-top / z-index 掩盖', () => {
  assert.doesNotMatch(shunCss, /\.page\{[^}]*margin-top/)
  assert.doesNotMatch(shunCss, /padding-top:\s*\d+px\s*;\s*\/\*\s*topbar/)
  // 顺大师标题区自身布局保持原样（Android 基准不动）。
  assert.match(shunCss, /^\.page\{box-sizing:border-box;width:100%;max-width:1120px;margin-inline:auto/m)
  assert.match(shunCss, /^\.heading\{display:flex;align-items:center/m)
})

test('帖子详情页沉浸式布局契约不受本轮影响（回归保护）', () => {
  // #208 的契约：详情页隐藏全局导航用高特异性选择器，不用 !important。
  assert.match(globals, /body:has\(\.forum-discovery-detail-shell\) \.app-topbar,\s*\nbody:has\(\.forum-discovery-detail-shell\) \.app-mobile-nav \{ display:none; \}/)
  assert.doesNotMatch(globals.slice(globals.indexOf('.immersive-game-layout')), /display:\s*none\s*!important/)
})
