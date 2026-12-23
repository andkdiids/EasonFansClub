import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { closeDialogSafely, isDialogOpen, openDialogSafely, supportsNativeDialog, type DialogLike } from '../lib/utils/dialog'
import {
  clearSettledResult, formatShunTime, normalizeShunRecords, normalizeShunResult,
  readSettledResult, saveSettledResult,
} from '../lib/shun-result'
import { detectCryptoPath, recordShunDiag, readShunDiagBuffer } from '../lib/shun-diagnostics'

const read = (path: string) => readFileSync(path, 'utf8')
const client = read('app/shun-master/ShunMasterClient.tsx')
const itemBox = read('app/shun-master/ShunItemBox.tsx')
const css = read('app/shun-master/shun.module.css')
const errorBoundary = read('app/error.tsx')

/** 模拟旧 iOS WKWebView 里的 <dialog>：未知元素，没有 showModal/close。 */
function legacyDialog(): DialogLike {
  const attrs = new Set<string>()
  return {
    open: undefined,
    hasAttribute: (name: string) => attrs.has(name),
    setAttribute: (name: string) => { attrs.add(name) },
    removeAttribute: (name: string) => { attrs.delete(name) },
  } as unknown as DialogLike
}

function modernDialog(shouldThrow = false): DialogLike {
  const attrs = new Set<string>()
  let opened = 0
  let closed = 0
  const element = {
    open: false,
    hasAttribute: (name: string) => attrs.has(name),
    setAttribute: (name: string) => { attrs.add(name) },
    removeAttribute: (name: string) => { attrs.delete(name) },
    showModal: () => { opened += 1; if (shouldThrow) throw new TypeError('showModal is not a function'); element.open = true },
    close: () => { closed += 1; element.open = false },
    counts: () => ({ opened, closed }),
  }
  return element as unknown as DialogLike
}

function installSessionStorage(): void {
  const store = new Map<string, string>()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value) },
      removeItem: (key: string) => { store.delete(key) },
      clear: () => store.clear(),
    },
  })
}

// ---------------------------------------------------------------- 根因证据

test('app/error.tsx 使用页内重试并记录 digest', () => {
  assert.match(errorBoundary, /<DocumentRouteRecovery/)
  assert.match(errorBoundary, /\[root-error-boundary\]/)
  assert.match(errorBoundary, /digest: safeDocumentErrorDigest\(error\.digest\)/)
  assert.doesNotMatch(errorBoundary, /error\.stack|error\.message/)
})

test('崩溃根因：成功结果 useEffect 曾无条件调用旧 WebKit 不存在的 showModal/close', () => {
  // 修复后：所有 dialog 操作必须经安全工具，源码中不得再有直接调用。
  for (const source of [client, itemBox]) {
    assert.doesNotMatch(source, /\.showModal\(\)/)
    assert.doesNotMatch(source, /\.close\(\)/)
    assert.match(source, /from '@\/lib\/utils\/dialog'/)
  }
  assert.match(client, /openDialogSafely\(modal\)/)
  assert.match(itemBox, /openDialogSafely\(dialog\.current\)/)
})

// ---------------------------------------------------------------- 安全 dialog 行为

test('旧版 WebKit 无 showModal：安全打开写入 open + 降级标记且不抛异常', () => {
  const dialog = legacyDialog()
  assert.equal(supportsNativeDialog(dialog), false)
  assert.doesNotThrow(() => {
    assert.equal(openDialogSafely(dialog), false)
  })
  assert.equal(isDialogOpen(dialog), true)
  assert.equal(dialog.hasAttribute?.('data-dialog-fallback'), true)
})

test('现代浏览器：安全打开走原生 showModal 且不写降级标记', () => {
  const dialog = modernDialog()
  assert.equal(openDialogSafely(dialog), true)
  assert.equal((dialog as unknown as { counts: () => { opened: number } }).counts().opened, 1)
  assert.equal(dialog.hasAttribute?.('data-dialog-fallback'), false)
})

test('showModal 运行时抛错（含被 polyfill 破坏的环境）也安全降级', () => {
  const dialog = modernDialog(true)
  assert.doesNotThrow(() => assert.equal(openDialogSafely(dialog), false))
  assert.equal(dialog.hasAttribute?.('data-dialog-fallback'), true)
})

test('关闭 dialog 对没有 close 方法的旧 WebKit 安全，并清理降级标记', () => {
  const legacy = legacyDialog()
  openDialogSafely(legacy)
  assert.doesNotThrow(() => closeDialogSafely(legacy))
  assert.equal(isDialogOpen(legacy), false)
  assert.equal(legacy.hasAttribute?.('data-dialog-fallback'), false)

  const modern = modernDialog()
  openDialogSafely(modern)
  assert.doesNotThrow(() => closeDialogSafely(modern))
  assert.equal((modern as unknown as { counts: () => { closed: number } }).counts().closed, 1)
})

// ---------------------------------------------------------------- 数据归一化

test('成功响应字段缺失时归一化为渲染安全结构（不出现 undefined 数组）', () => {
  const round = normalizeShunResult({ id: 'r1', amount: 5 })
  assert.ok(round)
  assert.equal(round.amount, 5)
  assert.deepEqual(round.usedItems, [])
  assert.deepEqual(round.itemOutcomes, [])
  assert.equal(round.person, null)
  assert.equal(round.createdAt, '')
  assert.equal(round.result, null)
})

test('道具奖励为空 / 头像缺失 / 非法金额不会导致 .map 或 format 抛错', () => {
  const round = normalizeShunResult({
    id: 'r2', amount: 'oops', usedItems: [null, { code: 'A' }, { code: 'B', name: '道具 B' }],
    itemOutcomes: [null, { code: 'REVENGE', amount: '3' }], person: { uid: '1001', avatarUrl: '' },
    createdAt: 'not-a-date',
  })
  assert.ok(round)
  assert.equal(round.amount, 0)
  assert.deepEqual(round.usedItems, [{ code: 'A', name: 'A' }, { code: 'B', name: '道具 B' }])
  assert.deepEqual(round.itemOutcomes, [{ code: 'REVENGE', amount: 3 }])
  assert.equal(round.person?.nickname, '神秘 EF')
  assert.equal(round.person?.avatarUrl, null)
  const formatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Shanghai' })
  assert.equal(formatShunTime(formatter, round.createdAt), '时间未知')
  assert.equal(formatShunTime(formatter, '2026-11-29T08:00:00.000Z') !== '时间未知', true)
})

test('非对象响应返回 null；记录数组整体归一化过滤坏条目', () => {
  assert.equal(normalizeShunResult('<html>500</html>'), null)
  assert.deepEqual(normalizeShunRecords(null), [])
  assert.deepEqual(normalizeShunRecords([null, 'x', { id: 'ok', amount: 2 }]).map((r) => r.id), ['ok'])
})

// ---------------------------------------------------------------- 权威结果与恢复

test('权威结算结果在展示前持久化，刷新后只恢复一次且绝不重新发起顺取', () => {
  installSessionStorage()
  const round = normalizeShunResult({ id: 'settled-1', amount: 7 })!
  saveSettledResult(round, 'session-1')
  const restored = readSettledResult('session-1')
  assert.equal(restored?.id, 'settled-1')
  assert.equal(restored?.amount, 7)
  clearSettledResult('session-1')
  assert.equal(readSettledResult('session-1'), null)
})

test('不同会话的结算快照不会被错误恢复', () => {
  installSessionStorage()
  saveSettledResult(normalizeShunResult({ id: 'settled-2', amount: 1 })!, 'session-a')
  assert.equal(readSettledResult('session-b'), null)
  saveSettledResult(normalizeShunResult({id:'settled-3',amount:7})!,'session-b')
  assert.equal(readSettledResult('session-a')?.id,'settled-2')
  assert.equal(readSettledResult('session-b')?.id,'settled-3')
  assert.equal(readSettledResult(),null)
  clearSettledResult('session-a')
  assert.equal(readSettledResult('session-a'),null)
  assert.equal(readSettledResult('session-b')?.id,'settled-3')
})

test('成功链路先保存权威结果再渲染，并保留幂等 ID 与失败不重试语义', () => {
  const successStart = client.indexOf('const raw = await api<unknown>(\'attempt\'')
  const success = client.slice(successStart, client.indexOf('if (isRejectedRequest(error)', successStart))
  const renderedAt = success.indexOf('setResult(round)')
  const savedAt = success.indexOf('saveSettledResult(round, sessionUserId)')
  const confirmedAt = success.indexOf('transaction-confirmed')
  assert.ok(confirmedAt < savedAt && savedAt < renderedAt, '事务确认 → 保存结果 → 渲染')
  assert.match(success, /requestId\.current = null/)
  assert.match(success, /savePending\('attempt'\)/)
  assert.doesNotMatch(success, /retry|重试顺取|new RequestError\('重试/)
})

// ---------------------------------------------------------------- 分层降级与诊断

test('结果弹窗与记录列表各自有局部错误边界，异常不会冒泡到全局页面', () => {
  assert.match(client, /<ShunLocalBoundary label="result" resetKey=\{result\?\.id\}/)
  assert.match(client, /<ShunLocalBoundary label="records"/)
  assert.match(read('components/shun-master/ShunLocalBoundary.tsx'), /static getDerivedStateFromError/)
  assert.match(read('components/shun-master/ShunLocalBoundary.tsx'), /ecfc-shun-boundary-error/)
  assert.match(client, /window\.addEventListener\('unhandledrejection'/)
})

test('诊断记录阶段与浏览器能力，剔除查询串且不写入用户身份字段', () => {
  installSessionStorage()
  const entry = recordShunDiag('dialog-error', {
    requestId: 'req-1',
    errorName: 'TypeError',
    errorStack: 'at https://ecfc.fans/chunk.js?token=secret:1:2',
    cryptoPath: 'getRandomValues',
  })
  assert.equal(entry.detail.cryptoPath, 'getRandomValues')
  assert.equal(entry.detail.errorStack?.includes('token=secret'), false)
  const stored = readShunDiagBuffer()
  assert.equal(stored.at(-1)?.stage, 'dialog-error')
  assert.doesNotMatch(JSON.stringify(stored), /nickname|avatarUrl|uid|Cookie|Authorization/)
})

test('无安全随机能力时诊断路径标记为 unavailable，不误报 native', () => {
  const original = globalThis.crypto
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined })
  try {
    assert.equal(detectCryptoPath(), 'unavailable')
  } finally {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: original })
  }
})

// ---------------------------------------------------------------- 样式与回归

test('旧 WebKit dialog 降级样式存在；桌面原生布局不受影响', () => {
  assert.match(css, /\.modal:not\(\[open\]\)\{display:none\}/)
  assert.match(css, /\.modal\[data-dialog-fallback='true'\]\{position:fixed;inset:0/)
  assert.match(css, /\.itemBox\[data-dialog-fallback='true'\]\{position:fixed/)
  assert.match(css, /max-height:calc\(100vh[^\n]*max-height:calc\(100dvh/)
})

test('iOS 移动端保持单列布局：不设固定最小宽度、不强制双列', () => {
  const pageRule = css.slice(0, css.indexOf('\n'))
  assert.match(pageRule, /^\.page\{box-sizing:border-box;width:100%;max-width:1120px/)
  assert.doesNotMatch(pageRule, /min-width|grid-template-columns/)
  assert.doesNotMatch(css, /\.page\[[^}]*grid-template-columns:\s*repeat\(2/)
})

test('PR #209 的 UUID 与导航背景兼容性回归保护仍在', () => {
  assert.match(client, /import \{ createUUID \} from '@\/lib\/utils\/uuid'/)
  assert.match(itemBox, /from '@\/lib\/utils\/dialog'/)
  const globals = read('app/globals.css')
  assert.match(globals, /\.app-topbar \{[^}]*background:var\(--surface\);\s*background:color-mix/)
  assert.match(globals, /\.app-mobile-nav \{[^}]*background-color:var\(--surface-elevated\)/)
  const detail = read('app/posts/[postId]/page.tsx')
  assert.match(globals, /body:has\(\.forum-discovery-detail-shell\) \.app-topbar/)
  assert.match(detail, /backHref=\{returnTo \|\| undefined\}/)
  assert.match(read('components/ForumDiscoveryDetailTopbar.tsx'), /post-detail-author-bar/)
})
