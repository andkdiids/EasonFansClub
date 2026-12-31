import assert from 'node:assert/strict'
import Module from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { before, beforeEach, test } from 'node:test'
import {
  DEFAULT_USER_PRIVACY_SETTINGS,
  canViewSocialConnections,
  normalizeUserPrivacySettings,
} from '../lib/user-privacy-types'

const root = process.cwd()
const read = (relative: string) => readFileSync(join(root, relative), 'utf8')

test('默认值与字段归一化保持历史公开展示', () => {
  assert.equal(DEFAULT_USER_PRIVACY_SETTINGS.hideSocialConnections, false)
  assert.equal(canViewSocialConnections(DEFAULT_USER_PRIVACY_SETTINGS, false), true)
  assert.equal(canViewSocialConnections({ ...DEFAULT_USER_PRIVACY_SETTINGS, hideSocialConnections: true }, false), false)
  // 本人永远可读，与自己是否开启隐私无关。
  assert.equal(canViewSocialConnections({ ...DEFAULT_USER_PRIVACY_SETTINGS, hideSocialConnections: true }, true), true)
  // 旧记录缺少新字段时不得把历史用户全部隐藏。
  assert.equal(normalizeUserPrivacySettings({ showPosts: false }).hideSocialConnections, false)
  assert.equal(normalizeUserPrivacySettings(null).hideSocialConnections, false)
})

test('个人主页头部只保留关注与粉丝，不再展示好友数量', () => {
  const experience = read('components/profile/ProfileExperience.tsx')
  const surface = read('components/ProfilePageSurface.tsx')
  const selfProfile = read('app/profile/page.tsx')
  const publicProfile = read('app/user/[uid]/page.tsx')
  for (const source of [experience, surface, selfProfile, publicProfile]) {
    assert.doesNotMatch(source, /mutualCount/, '好友数量不得注入个人主页头部')
  }
  assert.doesNotMatch(experience, /aria-label="互关好友数"/)
  // V1.1：数量始终是真实数字，不再是 null 占位。
  assert.match(experience, /followingCount: number/)
  assert.match(experience, /followersCount: number/)
  assert.match(experience, /profile-v2-stat-private/)
  // 隐私开启时只去掉 Link，数字仍渲染给所有访问者。
  assert.match(experience, /canViewConnectionLists \? \(/)
  assert.match(experience, /title="该用户已隐藏关注与粉丝名单"/)
})

test('主页三点菜单仅本人显示隐私设置，并与头像菜单共用同一页面', () => {
  const experience = read('components/profile/ProfileExperience.tsx')
  const menu = experience.slice(experience.indexOf('function MoreMenu'))
  assert.match(menu, /\{isSelf \? <Link href="\/settings\/privacy" onClick=\{onClose\}>隐私设置<\/Link> : null\}/)
  const order = ["'分享主页'", '>查看公开主页<', '>编辑资料<', '>最近足迹<', '>我的表情包<', '>我的现场<', '>隐私设置<']
  const positions = order.map((token) => menu.indexOf(token))
  assert.ok(positions.every((position) => position >= 0), '菜单项必须全部存在')
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, '菜单顺序需符合约定')
  // 头像下拉菜单的原有入口保留，两者指向同一页面。
  const avatarMenu = read('components/UserNotificationMenu.tsx')
  assert.match(avatarMenu, /href="\/settings\/privacy"/)
  assert.match(read('app/settings/privacy/page.tsx'), /隐私设置/)
})

test('服务端在 SSR 与列表页先判隐私，再读取计数与列表', () => {
  const profile = read('app/user/[uid]/page.tsx')
  const connections = read('app/user/[uid]/connections/page.tsx')
  assert.match(profile, /getProfileVisibility\(user\.id, viewer\?\.id\)/)
  assert.match(profile, /canViewSocialConnections\(visibility\.settings, visibility\.isSelf\)/)
  // V1.1：计数始终查询并展示，隐私只控制名单入口与读取权限。
  assert.match(profile, /getProfileConnectionCounts\(user\.id\),/)
  assert.doesNotMatch(profile, /Promise\.resolve\(null\)[\s\S]{0,80}getProfileConnectionCounts/)
  assert.match(profile, /followingCount=\{connectionCounts\.following\}/)
  assert.match(profile, /canViewConnectionLists=\{canViewConnectionLists\}/)
  assert.match(profile, /unstable_noStore as noStore/)
  assert.match(connections, /getProfileVisibility\(owner\.id, viewer\?\.id\)/)
  assert.match(connections, /if \(!canViewSocialConnections\(visibility\.settings, visibility\.isSelf\)\) notFound\(\)/)
  assert.ok(connections.indexOf('const visibility = await getProfileVisibility') < connections.indexOf('const [counts, list]'))
  assert.match(connections, /if \(!canViewSocialConnections[\s\S]*?notFound\(\)[\s\S]*?const \[counts, list\]/)
  assert.match(connections, /export const revalidate = 0/)
  assert.match(connections, /noStore\(\)/)
})

test('关系统计 API 与新增列表 API 都有 no-store 与服务端隐藏逻辑', () => {
  const relationship = read('app/api/users/[userId]/relationship/route.ts')
  const connections = read('app/api/users/[userId]/connections/route.ts')
  for (const source of [relationship, connections]) {
    assert.match(source, /Cache-Control': 'private, no-store, max-age=0'/)
    assert.match(source, /getProfileVisibility\(/)
    assert.match(source, /canViewSocialConnections\(/)
  }
  // 兼容字段保留：mutual 与好友关系不被社交隐私关闭影响。
  assert.match(relationship, /\bfollowers,/)
  assert.match(relationship, /\bfollowing,/)
  assert.match(relationship, /friendFollowers: followers/)
  assert.match(relationship, /friendFollowing: following/)
  assert.match(relationship, /\bmutual: counts\.mutual/)
  // V1.1：计数始终是真实值，隐私只影响名单读取；hidden 仅表示名单是否受限。
  assert.match(relationship, /hidden: !socialVisible/)
  assert.match(relationship, /canViewConnections: socialVisible/)
  assert.match(relationship, /followers,\r?\n\s+following,\r?\n\s+friendFollowers: followers,/)
  assert.doesNotMatch(relationship, /socialVisible \? followers : null/)
  assert.match(connections, /loadProfileConnections\(target\.id, kind, page, auth\.user\?\.id\)/)
})

test('迁移使用最小字段与安全默认值，不批量改写历史用户', () => {
  const schema = read('prisma/schema.prisma')
  const migration = read('prisma/migrations/20261202140000_add_hide_social_connections/migration.sql')
  assert.match(schema, /hideSocialConnections\s+Boolean\s+@default\(false\)/)
  assert.match(migration, /ADD COLUMN `hideSocialConnections` BOOLEAN NOT NULL DEFAULT false/)
  assert.doesNotMatch(migration, /\b(UPDATE|INSERT INTO|DELETE FROM|DROP|TRUNCATE)\b/i)
  const privacyTypes = read('lib/user-privacy-types.ts')
  const privacyLib = read('lib/user-privacy.ts')
  assert.match(privacyTypes, /'hideSocialConnections'/)
  assert.match(privacyTypes, /hideSocialConnections: false/)
  assert.match(privacyLib, /hideSocialConnections: true,/)
})

test('社交隐私不改变关注、互关、私聊与顺大师好友资格', () => {
  const follow = read('app/api/users/[userId]/follow/route.ts')
  const friendList = read('app/api/friends/list/route.ts')
  const shun = read('lib/relation.ts')
  assert.match(follow, /followUser\(/)
  assert.match(follow, /unfollowUser\(/)
  assert.match(friendList, /getPairRelations\(currentUserId, ids\)/)
  assert.match(friendList, /pairRelations\.get\(id\) === 'MUTUAL'/)
  assert.doesNotMatch(friendList, /getProfileVisibility/)
  assert.match(shun, /export async function getMutualFriendIds/)
  assert.match(shun, /export async function getMessagePermission/)
  const form = read('components/UserPrivacySettingsForm.tsx')
  assert.match(form, /隐藏关注和粉丝/)
  assert.match(form, /不影响关注、互关、好友与私聊权限/)
})

const originalLoad = (Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown })._load

type ConnectionsRoute = typeof import('../app/api/users/[userId]/connections/route')
type PrivacyRoute = typeof import('../app/api/settings/privacy/route')

let connectionsRoute: ConnectionsRoute
let privacyRoute: PrivacyRoute
let privacyRow: { hideSocialConnections: boolean } | null = null
let viewerId: string | null = null
const upserts: Array<Record<string, unknown>> = []

const prismaFixture = {
  user: {
    findFirst: async ({ where }: { where: { id: string } }) => where.id === 'target' ? { id: 'target' } : null,
  },
  userPrivacySetting: {
    findUnique: async () => privacyRow,
    upsert: async (args: { update: Record<string, unknown>; create: Record<string, unknown> }) => {
      upserts.push(args.update)
      privacyRow = { hideSocialConnections: Boolean(args.update.hideSocialConnections) }
      return { ...DEFAULT_USER_PRIVACY_SETTINGS, ...privacyRow }
    },
  },
}

const profileConnectionsFixture = {
  getProfileConnectionCounts: async () => ({ following: 12, followers: 34, mutual: 8 }),
  loadProfileConnections: async () => ({
    users: [
      { id: 'u1', uid: 1, nickname: 'one', relation: 'NONE' },
      { id: 'u2', uid: 2, nickname: 'two', relation: 'FOLLOW_BACK' },
    ],
    total: 2,
    page: 1,
    totalPages: 1,
  }),
}

const securityFixture = {
  resolveRequestAuth: async () => ({ user: viewerId ? { id: viewerId } : null }),
  requireUser: async () => ({ user: viewerId ? { id: viewerId } : null }),
  requireRequestUser: async (request: Request) => viewerId && request.headers.has('cookie') ? { user: { id: viewerId }, response: null } : { user: null, response: new Response(null, {status: 401}) },
  rejectInvalidRequestOrigin: () => null,
}

before(async () => {
  (Module as unknown as { _load: typeof originalLoad })._load = function (request, parent, isMain) {
    if (request === '@/lib/prisma') return { prisma: prismaFixture }
    if (request === '@/lib/profile-connections') return profileConnectionsFixture
    if (request === '@/lib/security') return securityFixture
    return originalLoad.call(this, request, parent, isMain)
  }
  try {
    connectionsRoute = await import('../app/api/users/[userId]/connections/route')
    privacyRoute = await import('../app/api/settings/privacy/route')
  } finally {
    (Module as unknown as { _load: typeof originalLoad })._load = originalLoad
  }
})

beforeEach(() => {
  privacyRow = null
  viewerId = null
  upserts.length = 0
})

function connectionRequest(tab = 'following') {
  return new Request(`https://ecfc.fans/api/users/target/connections?tab=${tab}`, { headers: { cookie: 'eason_session=fixture' } })
}
function connectionContext() { return { params: Promise.resolve({ userId: 'target' }) } }

test('隐私开启：他人访问关注/粉丝列表接口被服务端拒绝且不返回数据', async () => {
  privacyRow = { hideSocialConnections: true }
  viewerId = 'other'
  for (const tab of ['following', 'followers']) {
    const response = await connectionsRoute.GET(connectionRequest(tab), connectionContext())
    assert.equal(response.status, 404)
    assert.match(response.headers.get('cache-control') || '', /private, no-store/)
    const body = await response.json() as Record<string, unknown>
    assert.match(String(body.message), /未公开关注与粉丝列表/)
    assert.equal(body.users, undefined)
    assert.equal(body.counts, undefined)
  }
})

test('未登录用户不能绕过隐私；隐私关闭时公开列表仍可访问', async () => {
  privacyRow = { hideSocialConnections: true }
  assert.equal((await connectionsRoute.GET(connectionRequest(), connectionContext())).status, 404)

  privacyRow = { hideSocialConnections: false }
  const response = await connectionsRoute.GET(connectionRequest('followers'), connectionContext())
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control') || '', /private, no-store/)
  assert.match(response.headers.get('vary') || '', /Cookie/i)
  const body = await response.json() as { kind: string; users: unknown[]; counts: Record<string, number> }
  assert.equal(body.kind, 'followers')
  assert.equal(body.users.length, 2)
  assert.deepEqual(body.counts, { following: 12, followers: 34 })
})

test('本人开启隐私后仍能读取自己的关注与粉丝列表', async () => {
  privacyRow = { hideSocialConnections: true }
  viewerId = 'target'
  const response = await connectionsRoute.GET(connectionRequest(), connectionContext())
  assert.equal(response.status, 200)
  const body = await response.json() as { users: unknown[] }
  assert.equal(body.users.length, 2)
})

test('隐私开关可持久化，关闭后恢复公开展示', async () => {
  viewerId = 'target'
  privacyRow = { hideSocialConnections: true }
  const readResponse = await privacyRoute.GET(new Request('https://ecfc.fans/api/settings/privacy', { headers: { cookie: 'eason_session=fixture' } }))
  const readBody = await readResponse.json() as { privacy: Record<string, boolean> }
  assert.equal(readBody.privacy.hideSocialConnections, true)

  const requestBody = (value: boolean) => new Request('https://ecfc.fans/api/settings/privacy', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', origin: 'https://ecfc.fans', cookie: 'eason_session=fixture' },
    body: JSON.stringify({ hideSocialConnections: value }),
  })
  const patched = await privacyRoute.PATCH(requestBody(false))
  assert.equal(patched.status, 200)
  assert.deepEqual(upserts, [{ hideSocialConnections: false }])
  const afterOff = await connectionsRoute.GET(connectionRequest(), connectionContext())
  assert.equal(afterOff.status, 200)

  await privacyRoute.PATCH(requestBody(true))
  assert.deepEqual(upserts[1], { hideSocialConnections: true })
  const afterOn = await connectionsRoute.GET(connectionRequest(), connectionContext())
  assert.equal(afterOn.status, 200, '本人开关切换后始终能读取自己的列表')
})
