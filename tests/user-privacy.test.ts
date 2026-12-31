import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DEFAULT_USER_PRIVACY_SETTINGS,
  PUBLIC_PROFILE_MODULE_KEYS,
  getVisibleProfileModules,
  isProfileModuleVisible,
  type UserPrivacySettings,
} from '../lib/user-privacy-types'

function source(path: string) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
}

test('隐私默认值全部公开，历史用户无需批量创建设置记录', () => {
  assert.deepEqual(DEFAULT_USER_PRIVACY_SETTINGS, {
    showCheckInHistory: true,
    showCheckInMessages: true,
    profileCheckInMessageWindow: 'ALL',
    showPosts: true,
    profilePostWindow: 'ALL',
    showComments: true,
    showConcertHistory: true,
    showActivityHistory: true,
    showBadgeHistory: true,
    showRatings: true,
    showSalon: true,
    hideSocialConnections: false,
  })
  assert.deepEqual(getVisibleProfileModules(DEFAULT_USER_PRIVACY_SETTINGS, false), PUBLIC_PROFILE_MODULE_KEYS)
  assert.deepEqual(getVisibleProfileModules({ ...DEFAULT_USER_PRIVACY_SETTINGS, showPosts: false }, true), PUBLIC_PROFILE_MODULE_KEYS)
  assert.match(source('lib/user-privacy.ts'), /normalizeUserPrivacySettings\(row\)/)
  assert.doesNotMatch(source('prisma/migrations/20260828090000_add_user_privacy_settings/migration.sql'), /INSERT INTO|UPDATE `?User|UPDATE `?Post|DELETE FROM/i)
})

test('关闭个人主页模块只影响对应服务端模块，好友和管理员不会绕过', () => {
  const hidden: UserPrivacySettings = {
    ...DEFAULT_USER_PRIVACY_SETTINGS,
    showCheckInMessages: false,
    showPosts: false,
    showComments: false,
    showBadgeHistory: false,
    showConcertHistory: false,
  }
  assert.equal(isProfileModuleVisible(hidden, 'posts', false), false)
  assert.equal(isProfileModuleVisible(hidden, 'replies', false), false)
  assert.equal(isProfileModuleVisible(hidden, 'recent-messages', false), false)
  assert.equal(isProfileModuleVisible({ ...hidden, profileCheckInMessageWindow: 'ALL' }, 'recent-messages', false), false)
  assert.equal(isProfileModuleVisible({ ...DEFAULT_USER_PRIVACY_SETTINGS, profileCheckInMessageWindow: 'ONLY_ME' }, 'recent-messages', false), false)
  assert.equal(isProfileModuleVisible({ ...DEFAULT_USER_PRIVACY_SETTINGS, profileCheckInMessageWindow: 'ONLY_ME' }, 'recent-messages', true), true)
  assert.equal(isProfileModuleVisible(hidden, 'badges', false), false)
  assert.equal(isProfileModuleVisible(hidden, 'posts', true), true)
  assert.match(source('app/api/users/[userId]/public-modules/route.ts'), /getProfileVisibility\(target\.id, viewer\?\.id\)/)
  assert.match(source('app/api/users/[userId]/public-modules/route.ts'), /isProfileModuleVisible\(visibility\.settings, typedModuleKey, visibility\.isSelf\)/)
  assert.match(source('app/api/users/[userId]/badges/route.ts'), /!visibility\.isSelf && !visibility\.settings\.showBadgeHistory/)
  assert.match(source('app/api/music/live/users/[uid]/route.ts'), /!visibility\.isSelf && !visibility\.settings\.showConcertHistory/)
})

test('头像菜单将隐私设置放在账号安全后、后台管理前并保留管理员判断', () => {
  const menu = source('components/UserNotificationMenu.tsx')
  const securityIndex = menu.indexOf('href="/settings/security"')
  const privacyIndex = menu.indexOf('href="/settings/privacy"')
  const adminIndex = menu.indexOf('href="/admin"')
  assert.ok(securityIndex >= 0 && securityIndex < privacyIndex)
  assert.ok(privacyIndex < adminIndex)
  assert.match(menu, /isAdmin \? <Link href="\/admin"/)
  assert.match(menu, /隐私设置/)

  for (const path of ['components/layout/Topbar.tsx', 'components/layout/Sidebar.tsx']) {
    const shellMenu = source(path)
    const shellSecurityIndex = shellMenu.indexOf('href="/settings/security"')
    const shellPrivacyIndex = shellMenu.indexOf('href="/settings/privacy"')
    const shellAdminIndex = shellMenu.indexOf('href="/admin"')
    assert.ok(shellSecurityIndex >= 0 && shellSecurityIndex < shellPrivacyIndex)
    assert.ok(shellAdminIndex < 0 || shellPrivacyIndex < shellAdminIndex)
  }
})

test('隐私设置页面和接口只允许当前登录用户更新白名单字段', () => {
  const page = source('app/settings/privacy/page.tsx')
  const form = source('components/UserPrivacySettingsForm.tsx')
  const route = source('app/api/settings/privacy/route.ts')
  assert.match(page, /隐私设置/)
  for (const label of ['显示挂号记录', '显示挂号留言', '显示发帖记录', '显示评论记录', '显示沙龙记录', '显示演唱会记录', '显示活动记录', '显示勋章记录', '显示评分与榜单', '隐藏关注和粉丝']) assert.match(form, new RegExp(label))
  assert.match(route, /rejectInvalidRequestOrigin\(request\)/)
  assert.match(route, /requireRequestUser\(request\)/)
  assert.match(route, /Vary: 'Cookie, Authorization'/)
  assert.match(source('middleware.ts'), /\['GET', 'PATCH'\]\.includes\(request\.method\) && pathname === '\/api\/settings\/privacy'/)
  assert.match(route, /where: \{ userId: guard\.user\.id \}/)
  assert.match(route, /USER_PRIVACY_KEYS/)
  assert.doesNotMatch(route, /body\?\.(userId|targetUserId)/)
  assert.doesNotMatch(route, /data:\s*body\s*[,}]/)
})

test('个人主页服务端先判断隐私再查询记录，当前佩戴勋章仍独立保留', () => {
  const profile = source('app/user/[uid]/page.tsx')
  const surface = source('components/ProfilePageSurface.tsx')
  const modules = source('components/PublicUserModules.tsx')
  const livePage = source('app/user/[uid]/live/page.tsx')
  const wallApi = source('app/api/profile-wall/route.ts')
  assert.match(profile, /getProfileVisibility\(user\.id, viewer\?\.id\)/)
  // V2 后留言墙改为独立板块直接拉取 /api/profile-wall，showCheckInMessages
  // 门控随之下沉到接口层（服务端最终校验，前端只决定是否先渲染关闭态）。
  assert.match(wallApi, /!wallPrivacy\.isSelf && !wallPrivacy\.settings\.showCheckInMessages/)
  const experienceSurface = source('components/profile/ProfileExperience.tsx')
  assert.match(experienceSurface, /profile\.privacy\.showCheckInMessages !== false/)
  assert.match(profile, /visibility\.isSelf \|\| visibility\.settings\.showBadgeHistory/)
  assert.match(profile, /visibility\.isSelf \|\| visibility\.settings\.showConcertHistory/)
  // V2 后记录模块走懒加载接口，勋章历史的隐私由模块接口统一执行。
  const moduleRoute = source('app/api/users/[userId]/public-modules/route.ts')
  assert.match(moduleRoute, /isProfileModuleVisible\(visibility\.settings, typedModuleKey, visibility\.isSelf\)/)
  // 当前佩戴勋章仍由表面直接传给展示组件（独立于历史记录的隐私开关）。
  assert.match(surface, /equippedBadge: profile\.equippedBadge,/)

  assert.match(experienceSurface, /badge=\{profile\.equippedBadge\}/)
  assert.match(modules, /visibleModules\?: readonly ModuleKey\[\]/)
  assert.match(modules, /visibleTabs\.map/)
  assert.match(livePage, /getProfileVisibility\(user\.id, viewer\?\.id\)/)
  assert.match(livePage, /isPublic: true/)
})

test('公开帖子、公开评论、活动报名和本人娱乐数据不因主页隐私开关被删除或改为私密', () => {
  const modules = source('app/api/users/[userId]/public-modules/route.ts')
  const live = source('app/api/music/live/users/[uid]/route.ts')
  assert.match(modules, /scope\.where\(buildProfilePostWhere\(target\.id, canViewPendingPosts, now\)\)/)
  assert.doesNotMatch(modules, /prisma\.(post|reply|dailyMessage|userBadge|userAchievement)\.(update|delete|deleteMany)/)
  assert.match(live, /isPublic: true/)
  assert.doesNotMatch(live, /prisma\.userMusicConcert\.(update|delete|deleteMany)/)
  assert.match(source('app/api/music/live/concerts/[concertId]/attendance/route.ts'), /guard\.user\.id/)
})

test('隐私设置迁移使用安全默认值并建立一对一用户关系', () => {
  const schema = source('prisma/schema.prisma')
  const migration = source('prisma/migrations/20260828090000_add_user_privacy_settings/migration.sql')
  assert.match(schema, /UserPrivacySetting\s+UserPrivacySetting\?/)
  assert.match(schema, /model UserPrivacySetting \{[\s\S]*?userId\s+String\s+@unique[\s\S]*?showRatings\s+Boolean\s+@default\(true\)[\s\S]*?showSalon\s+Boolean\s+@default\(true\)[\s\S]*?User\s+User\s+@relation\(/)
  assert.match(migration, /CREATE TABLE `UserPrivacySetting`/)
  assert.match(migration, /`showCheckInHistory` BOOLEAN NOT NULL DEFAULT true/)
  assert.match(migration, /`showRatings` BOOLEAN NOT NULL DEFAULT true/)
  assert.match(migration, /UNIQUE INDEX `UserPrivacySetting_userId_key`/)
  assert.match(migration, /ON DELETE CASCADE ON UPDATE CASCADE/)
})
