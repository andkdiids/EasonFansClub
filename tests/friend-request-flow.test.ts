import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  FRIEND_REQUEST_REASON_MAX_LENGTH,
  validateFriendRequestReason,
} from '../lib/friend-request-validation'

const read = (file: string) => readFileSync(file, 'utf8')

const friendDock = read('components/FriendDock.tsx')
const profileCard = read('components/FriendProfileCard.tsx')
const requestActions = read('components/FriendRequestActions.tsx')
const reasonDialog = read('components/FriendRequestReasonDialog.tsx')
const requestRoute = read('app/api/friends/requests/route.ts')
const friendService = read('lib/friends.ts')
const friendsPage = read('app/friends/page.tsx')
const friendListRoute = read('app/api/friends/list/route.ts')
const schema = read('prisma/schema.prisma')

test('申请理由服务端/客户端共用 2 至 100 字 trim 校验', () => {
  assert.deepEqual(validateFriendRequestReason(undefined), {
    ok: false,
    code: 'FRIEND_REQUEST_REASON_REQUIRED',
    message: '请输入申请理由',
  })
  assert.equal(validateFriendRequestReason('  ').ok, false)
  const shortReason = validateFriendRequestReason('你')
  assert.equal(shortReason.ok, false)
  if (!shortReason.ok) assert.equal(shortReason.code, 'FRIEND_REQUEST_REASON_TOO_SHORT')
  assert.deepEqual(validateFriendRequestReason('  同担  '), { ok: true, reason: '同担' })
  assert.equal(validateFriendRequestReason('a'.repeat(FRIEND_REQUEST_REASON_MAX_LENGTH)).ok, true)
  const longReason = validateFriendRequestReason('a'.repeat(FRIEND_REQUEST_REASON_MAX_LENGTH + 1))
  assert.equal(longReason.ok, false)
  if (!longReason.ok) assert.equal(longReason.code, 'FRIEND_REQUEST_REASON_TOO_LONG')
})

test('好友搜索的真实用户头像和昵称都打开公共资料卡', () => {
  assert.match(friendDock, /onClick={onProfile}/)
  assert.match(friendDock, /aria-label={`查看\$\{name\}的资料卡`}/)
  assert.match(friendDock, /<FriendProfileCard/)
  assert.doesNotMatch(friendDock, /canOpenProfile = status === 'FRIEND'/)
})

test('资料卡按本人、好友、申请中和非好友状态提供相应操作', () => {
  assert.match(profileCard, /relation === 'MUTUAL'\) onMessage/)
  assert.match(profileCard, /status !== 'SELF'/)
  assert.match(profileCard, /status === 'INCOMING_PENDING'/)
  assert.match(profileCard, /NONE: '\+ 关注'/)
  assert.match(profileCard, /FOLLOW_BACK: '回关'/)
  assert.match(profileCard, /查看主页/)
  assert.doesNotMatch(profileCard, /非好友|friend-profile-card-status/)
})

test('资料卡处理收到的申请只调用共享决策组件一次', () => {
  assert.match(profileCard, /<FriendRequestDecision requestId={friend\.requestId}/)
  assert.match(profileCard, /onRelationshipChange\?\.\(action === 'accept' \? 'FRIEND' : 'NONE'\)/)
  assert.doesNotMatch(profileCard, /onRequestDecision/)
  assert.doesNotMatch(friendDock, /onRequestDecision=/)
})

test('双向关注 V2：添加好友按钮直接关注，不再弹申请理由框', () => {
  assert.doesNotMatch(requestActions, /<FriendRequestReasonDialog/)
  assert.doesNotMatch(requestActions, /setReasonDialogOpen\(true\)/)
  // 兼容层仍 POST /api/friends/request（内部执行 followUser）。
  assert.match(requestActions, /body: JSON\.stringify\(\{ uid, message: '' \}\)/)
  assert.match(requestActions, /data\.status === 'FRIEND' \? 'FRIEND' : 'FOLLOWED'/)
  // 服务端：申请接口 = 关注，无需审核。
  assert.match(friendService, /await followUser\(currentUser, receiver\.id\)/)
})

test('申请理由弹窗与输入样式仅保留历史能力，兼容路由不再强制理由', () => {
  // 弹窗组件仍存在（历史展示/未来复用），但主流程不再打开。
  assert.match(reasonDialog, /createPortal\(content, document\.body\)/)
  assert.doesNotMatch(requestRoute, /validateFriendRequestReason/)
  assert.match(requestRoute, /legacyReason/)
  assert.doesNotMatch(friendService, /validateFriendRequestReason\(message\)/)
})

test('关注通知只发一次且使用 FOLLOW 类型；重复关注幂等', () => {
  assert.match(friendService, /type: 'FOLLOW'/)
  assert.match(friendService, /关注了你/)
  assert.match(friendService, /const existingFollow = await prisma\.friendFollow\.findUnique\(/)
  assert.match(friendService, /status: 'FOLLOWED', request: null \}/)
})

test('申请表唯一约束与 P2002 保护保留（历史数据与旧 App 兼容）', () => {
  assert.match(schema, /model FriendRequest\s*\{[\s\S]*?@@unique\(\[senderId, receiverId, status\]\)/)
  assert.match(friendService, /error\.code !== 'P2002'/)
})

test('好友申请发送继续尊重双方拉黑关系，搜索结果批量返回关系状态', () => {
  assert.match(friendService, /prisma\.block\.findFirst/)
  assert.match(friendService, /FRIEND_REQUEST_BLOCKED/)
  for (const status of ['FRIEND', 'OUTGOING_PENDING', 'INCOMING_PENDING', 'NONE', 'SELF', 'BLOCKED']) {
    assert.match(friendListRoute, new RegExp(`'${status}'`))
  }
  assert.match(friendListRoute, /Promise\.all\(\[/)
  assert.doesNotMatch(friendListRoute, /users\.map\(async/)
})

test('好友中心改为关注/粉丝/好友列表，不再渲染申请卡', () => {
  assert.match(friendsPage, /关注与好友/)
  assert.match(friendsPage, /loadProfileConnections/)
  assert.doesNotMatch(friendsPage, /FriendRequestDecision|申请理由/)
})

test('好友备注与旧申请数据保持分离，申请卡不会把 message 写入备注', () => {
  assert.doesNotMatch(profileCard + friendsPage + friendService, /friendRemark.*message|message.*friendRemark/)
})

test('关注成功后立即切换为已关注，重复提交被禁用', () => {
  assert.match(requestActions, /applyStatus\(data\.status === 'FRIEND' \? 'FRIEND' : 'FOLLOWED'\)/)
  assert.match(requestActions, /onStatusChange\?\./)
  assert.match(requestActions, /disabled=\{followed \|\| isSubmitting\}/)
  assert.match(friendDock, /updateFriendRelationship/)
  assert.match(profileCard, /onRelationshipChange\?\.\(next === 'MUTUAL'/)
  assert.match(profileCard, /disabled=\{pending\} aria-busy=\{pending\}/)
})
