import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const dock = readFileSync('components/FriendDock.tsx', 'utf8')
const css = readFileSync('app/globals.css', 'utf8')

test('移动 FriendDock 锁定并恢复背景滚动，桌面非模态面板不锁页面', () => {
  assert.match(dock, /data-scroll-boundary=\{isMobileDrawer \|\| hasCoarsePrimaryPointer \? "modal" : "panel"\}/)
  assert.doesNotMatch(dock, /(?:root|body|documentElement)\.style\.(?:overflow|position)\s*=\s*['"](?:hidden|fixed)['"]/)
  const shared = readFileSync('components/layout/OverlayScrollBoundaries.tsx', 'utf8')
  assert.match(shared, /:is\(\[role="dialog"\],\s*\[role="alertdialog"\]\)\[aria-modal="true"\]/)
  assert.match(shared, /scrollOrigin = \[window\.scrollX, window\.scrollY\]/)
  assert.match(shared, /if \(sameLocation && \(window\.scrollX !== scrollOrigin\[0\] \|\| window\.scrollY !== scrollOrigin\[1\]\)\)/)
  assert.match(shared, /window\.scrollTo\(\{ left: scrollOrigin\[0\], top: scrollOrigin\[1\], behavior: 'instant' \}\)/)
  assert.match(shared, /root\.removeAttribute\(mark\)/)
  assert.match(dock, /\{isMobileDrawer \? \(\s*<div\s+className="friend-dock-backdrop"/)
  assert.match(shared, /node\.getAttribute\('data-scroll-boundary'\) === 'panel'\) return 'panel'/)
  assert.match(shared, /available\.filter\(node => modeOf\(node\) === 'modal'\)/)
  assert.match(shared, /if \(next\) \{[\s\S]*?root\.setAttribute\(mark,[\s\S]*?else unlock\(\)/)
  assert.match(css, /:root\[data-app-scroll-lock\] \{ overflow:hidden; overscroll-behavior:none; \}/)
  assert.match(readFileSync('app/layout.tsx', 'utf8'), /<OverlayScrollBoundaries\s*\/>/)
})
test('今天只做一件事和新生活使用可滚动、隐藏滚动条的独立内容区', () => {
  assert.match(css, /\.friend-dock-modal-root \{[\s\S]*?position: fixed;[\s\S]*?inset: 0;[\s\S]*?overflow: hidden;[\s\S]*?overscroll-behavior: none;/u)
  assert.match(css, /\.friend-dock-panel \.growth-panel \{[\s\S]*?overflow-y:auto;[\s\S]*?overscroll-behavior:contain;[\s\S]*?touch-action:pan-y;[\s\S]*?-webkit-overflow-scrolling:touch;\s*\}/u)
  assert.match(css, /\.friend-dock-panel \.growth-panel \{[\s\S]*?overflow-x:hidden;[\s\S]*?overscroll-behavior-y:contain;/u)
  const dockRails = css.match(/\.friend-dock-panel :is\(\.friend-dock-list,\.friend-chat-messages,\.growth-panel,[^)]+\),[\s\S]*?\{([^}]+)\}/u)?.[1] ?? ''
  assert.match(dockRails, /scrollbar-width:none; scrollbar-gutter:auto; -ms-overflow-style:none;/u)
  assert.doesNotMatch(dockRails, /(?:^|;)\s*overflow(?:-[xy])?\s*:/u)
  assert.match(css, /\.friend-dock-panel :is\(\.friend-dock-list,\.friend-chat-messages,\.growth-panel,[^)]+\)::-webkit-scrollbar,[\s\S]*?\{ display:none; width:0; height:0; \}/u)
  assert.match(css, /\.friend-dock-panel \.growth-panel \{[\s\S]*?min-height:0;[\s\S]*?flex:1 1 0;/u)
})

test('奖励规则把周奖励压成三等分一行，并让金额固定在右侧列', () => {
  const panel = readFileSync('components/GrowthPanel.tsx', 'utf8')
  assert.match(panel, /className="growth-rule-main"[\s\S]*className="growth-rule-reward"/u)
  assert.match(css, /\.growth-reward-rule-group\[data-reward-group='weekly'\] \.growth-rule-list \{[\s\S]*?grid-template-columns:repeat\(3,minmax\(0,1fr\)\);/u)
  assert.match(css, /\.growth-reward-rule-group \.growth-rule-row \{[\s\S]*?grid-template-columns: minmax\(0,1fr\) auto;/u)
  assert.match(css, /\.growth-rule-reward \{[\s\S]*?justify-self: end;[\s\S]*?text-align: right;[\s\S]*?white-space: nowrap;/u)
  assert.match(panel, /growth-core-title-note/)
})
