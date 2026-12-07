import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { planFriendCheckInMessagePage } from '../lib/checkin-message-order'

const read = (path: string) => readFileSync(path, 'utf8')

test('好友关注使用独立单向模型和唯一约束，不修改 Friendship', () => {
  const schema = read('prisma/schema.prisma')
  const migration = read('prisma/migrations/20260814160000_add_friend_follows/migration.sql')

  assert.match(schema, /model FriendFollow\s*\{[\s\S]*?followerId\s+String[\s\S]*?followedId\s+String[\s\S]*?@@unique\(\[followerId, followedId\]\)/)
  assert.match(migration, /CREATE TABLE `FriendFollow`/)
  assert.match(migration, /FriendFollow_followerId_followedId_key/)
  assert.doesNotMatch(schema, /model Friendship \{[\s\S]*?isFollowed/)
})

test('关注 API：无需好友资格即可关注，好友关系由核心层在事务内派生', () => {
  const route = read('app/api/friends/[userId]/follow/route.ts')

  assert.match(route, /requireUser\(\)/)
  assert.match(route, /followUser\(\{ id: viewer\.id, nickname: viewer\.nickname \}, userId\)/)
  assert.match(route, /unfollowUser\(viewer\.id, userId\)/)
  assert.doesNotMatch(route, /只有已经是好友的用户才能关注/)

  // 核心层：自关注拒绝、屏蔽拒绝、upsert 幂等、互关时派生 Friendship。
  const core = read('lib/friends.ts')
  assert.match(core, /export async function followUser\(/)
  assert.match(core, /不能关注自己/)
  assert.match(core, /无法关注该用户/)
  assert.match(core, /tx\.friendFollow\.upsert\(/)
  assert.match(core, /tx\.friendship\.create\(\{ data: \{ userAId, userBId \}/)
  assert.match(core, /error\.code !== 'P2002'/)
})

test('删除好友兼容层统一为取消关注：解除派生关系与双方通讯录，保留对方单向关注与历史消息', () => {
  const route = read('app/api/friends/[userId]/route.ts')
  const core = read('lib/friends.ts')

  // 旧接口复用 unfollowUser，旧版 App 不会绕过新规则。
  assert.match(route, /unfollowUser\(viewer\.id, userId\)/)
  assert.doesNotMatch(route, /prisma\.\$transaction/)
  // 核心层：删除自己的关注 → 派生好友关系与双方通讯录成员同步解除。
  assert.match(core, /tx\.friendFollow\.deleteMany\(\{ where: \{ followerId: viewerId, followedId: targetId \} \}\)/)
  assert.match(core, /tx\.friendship\.deleteMany\(\{ where: \{ userAId, userBId \} \}\)/)
  assert.match(core, /tx\.friendGroupMember\.deleteMany\(/)
  assert.match(core, /getCanonicalPairRelation\(viewerId, targetId\)/, '关系判定统一走 canonical 层，不残留反向删除')
  // 历史内容一律保留。
  assert.doesNotMatch(core, /directMessage\.delete|dailyMessage\.delete|conversation\.delete/)
})

test('好友主页紧凑社交按钮：去聊天/备注同排，右侧关注态，TA 的现场保留', () => {
  const surface = read('components/ProfilePageSurface.tsx')
  const actions = read('components/FriendProfileActions.tsx')
  const profile = read('app/user/[uid]/page.tsx')

  // 双向关注：旧「删除好友」文案移除，统一为「取消关注」。
  assert.doesNotMatch(actions, /删除好友|添加好友|申请好友|等待通过|去留言/)
  assert.match(actions, /取消关注/)
  assert.match(actions, /title="确定取消关注吗？"/)
  assert.match(actions, /去聊天/)
  assert.match(actions, /profile-v2-remark-inline/)
  assert.match(actions, /relation === 'FOLLOW_BACK' \? '回关' : '关注'/)
  assert.doesNotMatch(surface, />已好友</)
  // V2 后 FriendProfileActions 渲染在 ProfileExperience 的资料区。
  const experience = read('components/profile/ProfileExperience.tsx')
  assert.match(experience, /<FriendProfileActions/)
  // 关注/取关走统一接口，聊天入口只改文案不改权限。
  assert.match(actions, /requestQuickRelationship\(viewerId, targetUserId, true, relation\)/)
  assert.match(read('lib/quick-relationship.ts'), /fetch\('\/api\/friends\/' \+ encodeURIComponent\(targetId\) \+ '\/follow'/)
  assert.match(actions, /openChat\(\)/)
  assert.ok(actions.indexOf('去聊天') < actions.indexOf('TA的现场'))
  assert.match(profile, /getConversationRelation\(/)
  assert.match(profile, /isFollowed/)
  assert.match(profile, /followsViewer/)
  assert.match(read('app/globals.css'), /\.profile-v2-actions \.profile-actions-groups\.profile-v2-social-row\{[\s\S]*?flex-wrap:nowrap/)
})

test('挂号留言快速关注按钮在用户名右侧，成功后隐藏并重新请求当前留言列表', () => {
  const panel = read('components/CheckInMessagesPanel.tsx')
  const button = read('components/FriendFollowButton.tsx')

  assert.match(panel, /fullIdentity \? <a[\s\S]*\{scope === 'friends'/)
  assert.match(panel, /<FriendFollowButton[\s\S]*compact[\s\S]*hideWhenFollowed/)
  assert.match(panel, /if \(nextFollowed\) void loadMessages\(date, sort, false, false, page\)/)
  assert.match(button, /if \(hideWhenFollowed && followed\) return null/)
})

test('服务端分组分页实现自己优先、关注次之、普通最后，且保持每页 7 或 5 条', () => {
  const service = read('lib/checkin-messages.ts')
  const api = read('app/api/checkin/messages/route.ts')

  assert.match(service, /ownCount: stickyMessage \? 1 : 0/)
  assert.match(service, /followedCount: followedTotal/)
  assert.match(service, /ordinaryCount: ordinaryTotal/)
  assert.match(service, /skip: offset/)
  assert.match(service, /take,/)
  assert.match(api, /CHECK_IN_DESKTOP_MESSAGE_PAGE_SIZE/)
  assert.match(api, /CHECK_IN_MESSAGE_PAGE_SIZE/)

  const page = planFriendCheckInMessagePage({ ownCount: 1, followedCount: 2, ordinaryCount: 2, page: 1, pageSize: 7 })
  assert.deepEqual(page.own, { offset: 0, take: 1 })
  assert.deepEqual(page.followed, { offset: 0, take: 2 })
  assert.deepEqual(page.ordinary, { offset: 0, take: 2 })
})

test('好友留言读取以统一互关关系为权限范围，关注只影响排序', () => {
  const friends = read('lib/friends.ts')
  const route = read('app/api/checkin/messages/route.ts')
  const block = read('app/api/users/[userId]/block/route.ts')

  assert.match(friends, /getMutualFriendIds\(userId\)/)
  assert.match(route, /getFriendIds\(user\.id\)/)
  assert.match(block, /tx\.friendFollow\.deleteMany/)
})
