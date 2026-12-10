import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'

/**
 * V4.2.6 源码契约：百宝箱互斥子页面状态机、赠礼确认即时渲染、
 * 结果页返回/关闭、单一关闭入口、横向直角按钮与固定纸面配色。
 */
const box = () => readFile(join('app', 'shun-master', 'ShunItemBox.tsx'), 'utf8')
const client = () => readFile(join('app', 'shun-master', 'ShunMasterClient.tsx'), 'utf8')
const css = () => readFile(join('app', 'shun-master', 'shun.module.css'), 'utf8')

test('百宝箱子页面为互斥状态机，不再使用独立布尔堆叠', async () => {
  const source = await box()
  assert.match(source, /type BoxView =\n  \| \{ kind: 'list' \}\n  \| \{ kind: 'detail'; code: string \}\n  \| \{ kind: 'confirm'; code: string \}\n  \| \{ kind: 'friends'; challenge\?: [^\n]+ \}\n  \| \{ kind: 'challenge'; challenge: [^\n]+; friend: Friend \}/)
  assert.doesNotMatch(source, /useState<(string \| undefined)>\(\)\n  const \[giftConfirm, setGiftConfirm\]/, '不得再保留独立的 giftConfirm 布尔')
  assert.doesNotMatch(source, /const \[detail, setDetail\]/, '不得再保留独立的 detail 字符串状态')
  assert.match(source, /const selecting = view\.kind === 'friends'/)
  // 重新打开默认回到「我的道具」。
  assert.match(source, /if \(open && !wasOpen\.current\) \{\n      setView\(\{ kind: 'list' \}\)\n      setTab\('items'\)/)
})

test('随机赠送立即进入二次确认，不再被详情页遮挡', async () => {
  const source = await box()
  // FRIEND_GIFT 的动作直接切换到 confirm 视图，先清除 detail。
  assert.match(source, /code === 'FRIEND_GIFT'\) \{\n      return <button[^>]*onClick=\{\(\) => setView\(\{ kind: 'confirm', code: item\.code \}\)\}>随机赠送<\/button>/)
  // 渲染优先级：detail → delivery → confirm；delivery（服务端已结算的结果）优先于 confirm。
  const detailIndex = source.indexOf('detailItem ? <section')
  const deliveryIndex = source.indexOf(': delivery ? <section')
  const confirmIndex = source.indexOf(": view.kind === 'confirm' ? <section")
  assert.ok(detailIndex >= 0 && deliveryIndex > detailIndex && confirmIndex > deliveryIndex,
    '渲染顺序必须是 detail → delivery → confirm → list')
})

test('赠礼结果页提供「返回百宝箱」与「关闭」，清除展示态但不发请求', async () => {
  const source = await box()
  assert.match(source, /onClick=\{\(\) => \{ setView\(\{ kind: 'list' \}\); onDeliveryDone\(\) \}\}>返回百宝箱<\/button>/)
  assert.match(source, /onClick=\{\(\) => \{ setView\(\{ kind: 'list' \}\); onDeliveryDone\(\); onClose\(\) \}\}>关闭<\/button>/)
  const clientSource = await client()
  // 返回百宝箱 / 关闭 只清展示态，不触发任何赠礼请求。
  assert.match(clientSource, /onDeliveryDone=\{\(\) => \{ setDelivery\(undefined\); setBoxError\(''\) \}\}/)
  // 关闭百宝箱同时清除已完成赠礼展示状态。
  assert.match(clientSource, /onClose=\{\(\) => \{ setBoxOpen\(false\); setDelivery\(undefined\); setBoxError\(''\) \}\}/)
  // 陈旧异步保护：响应返回时若百宝箱已关闭，不再强切结果页。
  assert.match(clientSource, /if \(boxOpenRef\.current\) setDelivery\(outcome\)/)
  assert.match(clientSource, /const boxOpenRef = useRef\(boxOpen\)/)
})

test('顶部仅保留 × 单一关闭入口，热区不小于 44×44', async () => {
  const source = await box()
  assert.doesNotMatch(source, /onClick=\{onClose\}>关闭<\/button>/, '重复的「关闭」文字按钮必须移除')
  assert.match(source, /className=\{styles\.itemHeaderClose\} aria-label="关闭百宝箱"/)
  const stylesheet = await css()
  assert.match(stylesheet, /\.itemHeaderClose,\.friendClose,\.friendBack\{[^}]*width:44px;height:44px/)
})

test('确认/详情/结果按钮横向等宽直角，固定纸面配色不随系统主题翻转', async () => {
  const stylesheet = await css()
  assert.match(stylesheet, /\.itemDetailActions\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:8px;margin-top:10px\}/)
  assert.match(stylesheet, /\.itemDetailActions button\{[^}]*border-radius:0;/)
  assert.match(stylesheet, /\.itemDetailActions button\{[^}]*min-height:44px;/)
  assert.match(stylesheet, /\.itemDetailActions button:first-child\{background:#171717;color:#f1e7d5;border-color:#171717;/)
  assert.doesNotMatch(stylesheet, /@media \(prefers-color-scheme:dark\)\{\.itemDetailActions/, '不得再用 prefers-color-scheme 覆盖纸面配色')
})

test('请求失败在详情与确认页都有明确原因展示', async () => {
  const source = await box()
  const matches = source.match(/\(errorMessage \|\| error\) && <p role="alert"/g) || []
  assert.ok(matches.length >= 3, `详情/确认/列表三处错误提示，实际 ${matches.length}`)
  // 确认页请求处理中状态。
  assert.match(source, /\{busy && <p role="status" className=\{styles\.itemFootnote\}>正在送出这份惊喜…<\/p>\}/)
})
