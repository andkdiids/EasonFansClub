import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')

test('好友中心 V2：直接查询关注/粉丝与好友关系，不嵌用户搜索', () => {
  const page = read('app/friends/page.tsx')
  // V2 页面自读 Friendship/FriendFollow（互相关注=好友），不走列表接口与搜索。
  assert.match(page, /prisma\.friendship\.findMany/)
  assert.match(page, /loadProfileConnections/)
  assert.doesNotMatch(page, /搜索 UID、昵称、手机号或邮箱/)
  assert.doesNotMatch(page, /api\/friends\/list/)
})

test('FriendDock 继续独立使用原好友列表和搜索接口', () => {
  const dock = read('components/FriendDock.tsx')
  const listRoute = read('app/api/friends/list/route.ts')
  assert.match(dock, /fetch\(`\/api\/friends\/list\?\$\{params\}`/)
  assert.match(listRoute, /export async function GET/)
})

test('好友中心合并为好友、关注、粉丝三个分类', () => {
  const page = read('app/friends/page.tsx')
  assert.match(page, />好友 \{friendCountRows\}</)
  assert.match(page, />关注 \{counts\.following\}</)
  assert.match(page, />粉丝 \{counts\.followers\}/)
  // Preserve the real relationship labels and ensure row actions are outside links.
  const action = read('components/QuickConnectionAction.tsx')
  assert.match(page, /<\/Link>\s*\{relation !== 'SELF' \? <QuickConnectionAction/)
  assert.match(action, /MUTUAL: '已互关'/)
  assert.match(action, /FOLLOWING: '已关注'/)
  assert.match(action, /FOLLOW_BACK: '回关'/)
  assert.doesNotMatch(page, /FriendRequestDecision|FriendRequestCancel/)
})


test('好友动态 API 只允许挂号和发帖并执行服务端分页', () => {
  const route = read('app/api/friends/activity/route.ts')
  assert.match(route, /export async function GET\(request: Request\)[\s\S]*?requireRequestUser\(request\)/)
  assert.doesNotMatch(route, /requireUser\(/)
  assert.match(route, /ALLOWED_TYPES = \['CHECKIN', 'POST', 'BADGE'\]/)
  assert.match(route, /page = positiveInteger/)
  assert.match(route, /limit = positiveInteger/)
  assert.match(route, /skip: \(page - 1\) \* limit/)
  assert.match(route, /take: limit/)
  assert.match(route, /friendActivity\.count/)
  assert.doesNotMatch(route, /'LIKE'|'COMMENT'|'REPLY'/)
})

test('好友动态默认最近七天并支持日期、类型和分页筛选', () => {
  const panel = read('components/FriendActivityPanel.tsx')
  assert.match(read('lib/friend-activity-return.ts'), /timeFilter: '7days'/)
  assert.match(panel, /<option value="today">今天/)
  assert.match(panel, /<option value="yesterday">昨天/)
  assert.match(panel, /<option value="custom">自定义日期/)
  assert.match(panel, /<option value="CHECKIN">今日挂号/)
  assert.match(panel, /<option value="POST">最近发帖/)
  assert.match(panel, /const limit = compact \? 10 : 20/)
  assert.match(panel, /<Pagination/)
})

test('好友中心保留动态面板且首页只显示十条最新动态', () => {
  const page = read('app/friends/page.tsx')
  const panel = read('components/FriendActivityPanel.tsx')
  const detail = read('app/friends/activity/page.tsx')
  assert.match(page, /关注与好友/)
  assert.match(page, /<FriendActivityPanel compact/)
  assert.match(panel, /最近 7 天 · 最多 10 条/)
  assert.match(panel, /查看更多动态/)
  assert.match(detail, /<FriendActivityPanel viewerScope=\{user\.id\} \/>/)
  assert.doesNotMatch(panel, /点赞按钮|评论按钮|回复按钮/)
})
