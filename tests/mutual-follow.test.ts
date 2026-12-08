import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')
const core = read('lib/friends.ts')
const schema = read('prisma/schema.prisma')
const deleteRoute = read('app/api/friends/[userId]/route.ts')
const requestRoute = read('app/api/friends/request/route.ts')
const acceptRoute = read('app/api/friends/requests/[requestId]/accept/route.ts')
const migration = read('scripts/migrate-mutual-follow.ts')
const experience = read('components/profile/ProfileExperience.tsx')
const grid = experience.slice(experience.indexOf('function PostsGrid'))
const likeApi = read('app/api/users/[userId]/profile-background-like/likers/route.ts')
const likeControl = read('components/ProfileBackgroundLikeControl.tsx')
const css = read('app/globals.css')

test('关系模型：FriendFollow 是唯一主动关系（唯一约束），Friendship 是互关派生物', () => {
  assert.match(schema, /model FriendFollow\s*\{[\s\S]*?@@unique\(\[followerId, followedId\]\)/)
  assert.match(schema, /model Friendship\s*\{[\s\S]*?@@unique\(\[userAId, userBId\]\)/)
  // 核心层明确写明派生关系，followUser/unfollowUser 是唯一写入口。
  assert.match(core, /Friendship 变成「互相关注」[\s\S]*?派生物/)
  assert.match(core, /export async function followUser\(/)
  assert.match(core, /export async function unfollowUser\(/)
})

test('关注：无需审核；自关注与屏蔽拒绝；互关时在事务内建好友并发一次系统消息', () => {
  assert.match(core, /不能关注自己/)
  assert.match(core, /无法关注该用户/)
  // 只在 friendship 真正 create 成功的事务里写消息（并发/重试不重复）。
  assert.match(core, /let created = false/)
  assert.match(core, /if \(created\) \{[\s\S]*ensureFriendConversation[\s\S]*writeMutualFollowSystemMessage/)
  assert.match(core, /我们已是好友，让我们开始聊天吧！/)
  // 系统消息幂等：clientMessageId 只由用户对决定，重复回关不会重复发。
  assert.match(core, /mutualFollowMessageClientMessageId/)
  assert.match(core, /return \`\$\{MUTUAL_FOLLOW_MESSAGE_PREFIX\}\$\{userAId\}:\$\{userBId\}\`/)
  assert.match(core, /type: 'SYSTEM'/)
  // 首好友任务留在创建好友的事务内；关注通知只在关系写入提交后尝试。
  assert.match(core, /if \(created\) \{[\s\S]*?completeTask\([\s\S]*?return \{ relation: 'MUTUAL'/)
  assert.match(core, /const becameMutual = outcome\.friendshipCreated[\s\S]*?if \(becameMutual \|\|[\s\S]*?outcome\.followCreated[\s\S]*?safeNotificationWrite/)
})

test('取关：删除自己关注 + 派生好友 + 双方通讯录成员；保留对方单向关注与历史消息', () => {
  assert.match(core, /tx\.friendFollow\.deleteMany\(\{ where: \{ followerId: viewerId, followedId: targetId \} \}\)/)
  assert.match(core, /tx\.friendship\.deleteMany\(\{ where: \{ userAId, userBId \} \}\)/)
  assert.match(core, /getCanonicalPairRelation\(viewerId, targetId\)/, '关系判定统一走 canonical 层')
  assert.doesNotMatch(core, /directMessage\.delete|conversation\.delete/)
})

test('旧接口兼容层：申请=关注、同意=回关、拒绝=仅标记；旧 App 不绕过新规则', () => {
  assert.match(core, /export async function createFriendRequest\(/)
  assert.match(core, /await followUser\(currentUser, receiver\.id\)/, '申请接口转为关注')
  assert.match(core, /result\.body\.relation === 'MUTUAL' \? 'FRIEND' : 'FOLLOWED'/)
  // accept = 回关；reject 不改关系。
  assert.match(requestRoute, /export \{ POST \} from '\.\.\/requests\/route'/)
  assert.match(core, /await followUser\(\{ id: userId, nickname: '' \}, request\.senderId, requestId\)/)
  assert.match(core, /action !== 'accept'/)
  assert.match(acceptRoute, /decideFriendRequest\(user\.id, requestId, 'accept'\)/)
  // 旧「删除好友」接口复用 unfollowUser。
  assert.match(deleteRoute, /unfollowUser\(viewer\.id, userId\)/)
})

test('关注/粉丝数量只统计有效用户，互相关注好友同时计入双方', () => {
  const connections = read('lib/profile-connections.ts')
  assert.match(connections, /User_FriendFollow_followedIdToUser: activeUserWhere/)
  assert.match(connections, /User_FriendFollow_followerIdToUser: activeUserWhere/)
  // 列表附带 viewer 关系（关注/已关注/回关/互相关注）。
  assert.match(connections, /relation = out && back \? 'MUTUAL' : out \? 'FOLLOWING' : back \? 'FOLLOW_BACK' : 'NONE'/)
})

test('主页社交按钮：去聊天与备注同排，右侧关注/取消关注，关系语义保持不变', () => {
  const actions = read('components/FriendProfileActions.tsx')
  assert.match(actions, /relation === 'FOLLOW_BACK' \? '回关' : '关注'/)
  assert.match(actions, /<ChatIcon \/>去聊天/)
  assert.match(actions, /profile-v2-social-row/)
  assert.match(actions, /profile-v2-social-left/)
  assert.match(actions, /profile-v2-social-right/)
  assert.match(actions, /profile-v2-remark-inline/)
  assert.match(actions, /取消关注/)
  assert.match(actions, /title="确定取消关注吗？"/)
  assert.doesNotMatch(actions, /删除好友|AddFriendButton|申请好友|去留言/)
  assert.doesNotMatch(actions, /'互相关注'|'私聊'|'发消息'/)
  // V3 权限入口仍由互关或单向关注决定，只改文案与排布。
  assert.match(actions, /isMutual \|\| relation === 'FOLLOWING'/)
  assert.match(actions, /!initialIsBlocked \? \(/)
  assert.match(actions, /onClick=\{openChat\}/)
})

test('迁移脚本：幂等、可预演、对账，且不动奖励与历史数据', () => {
  assert.match(migration, /--execute/)
  assert.match(migration, /DRY-RUN/)
  assert.match(migration, /createMany\(\{ data: missing, skipDuplicates: true \}\)/, '好友→双向关注幂等')
  assert.match(migration, /status: 'PENDING'/, '仅待处理申请转换')
  assert.match(migration, /blockPairs/, '屏蔽配对跳过')
  assert.match(migration, /friendCountPreserved/)
  assert.match(migration, /after\.friendships < before\.friendships/, '好友数量减少即中止')
  assert.doesNotMatch(migration, /friendRequest\.deleteMany|directMessage\.deleteMany|notification\.deleteMany/, '不删除历史数据')
  // 奖励相关 API 一律不出现在迁移脚本中（注释提及不算）。
  assert.doesNotMatch(migration, /completeTask\(|createNotification\(|badgeEvaluation/)
})

test('作品网格：无限滚动替代手动分页，首批 18 条，失败局部重试', () => {
  assert.match(grid, /已经到底啦/)
  assert.doesNotMatch(grid, /上一页|下一页|总页数/)
  assert.doesNotMatch(grid, /state\.pagination\.page[^}]*totalPages/)
  assert.match(grid, /IntersectionObserver/)
  assert.match(grid, /rootMargin: '600px 0px'/)
  assert.match(grid, /loadPage\(page, groupId, false\)/, '失败局部重试')
  assert.match(grid, /isSelf \? readProfilePosition\(uid, groupId\)/)
  assert.match(grid, /existing\.id === item\.id/, '追加去重')
  const pageSize = read('lib/profile-page.ts')
  assert.match(pageSize, /PROFILE_POST_PAGE_SIZE = 18/)
})

test('点赞名单仅主页所属用户可读（服务端 403）；他人点击数字=点赞', () => {
  assert.match(likeApi, /viewer\.id !== owner\.id/)
  assert.match(likeApi, /status: 403/)
  assert.match(likeControl, /if \(isSelf\) \{ setListOpen\(true\)/)
  assert.match(likeControl, /else if \(canToggle\) void updateLike\(!liked\)/, '他人点击数字=点赞')
})

test('经验条：约 50% 宽、PC 上限 280px；点赞按钮紧凑且独立', () => {
  assert.match(css, /\.profile-v2-growth\{width:50%;max-width:280px/)
  assert.match(css, /\.profile-background-like-heart \{[\s\S]*min-width: 40px;[\s\S]*font-size: 17px/)
  assert.match(css, /\.profile-v2-cover:has\(\.profile-v2-cover-like\) \.profile-v2-identity > :not\(\.profile-v2-name-row\)\{margin-inline-end:112px\}/, '窄屏保留点赞空间但不挤压昵称')
  assert.match(css, /\.profile-v2-name \.user-display-name-text\{[^}]*overflow-wrap:anywhere;[^}]*white-space:normal/)
})
