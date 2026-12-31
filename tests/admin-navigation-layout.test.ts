import assert from 'node:assert/strict'
import test from 'node:test'
import { adminPermissionCategories, allAdminPermissionKeys } from '../lib/admin-permission-config'
import { adminNavigationGroups, visibleAdminNavigation, adminNavigationPermissionKeys } from '../lib/admin-navigation'
import type { AdminPermissionKey } from '../lib/admin-permission-config'

const links = (groups: ReturnType<typeof visibleAdminNavigation>) => groups.flatMap(group=>group.items.map(item=>item.href))
test('every existing permission is grouped exactly once without new keys',()=>{
  const keys=adminPermissionCategories.flatMap(category=>category.items.map(item=>item.key))
  assert.equal(keys.length,allAdminPermissionKeys.length)
  assert.equal(new Set(keys).size,keys.length)
  assert.deepEqual([...keys].sort(),[...allAdminPermissionKeys].sort())
  assert.deepEqual(adminPermissionCategories.find(category=>category.title==='审核管理')?.items.filter(item=>item.key.startsWith('voice_')).map(item=>item.key),['voice_review','voice_manage'])
})
test('all navigation entries are preserved and review modules are not grouped under account management',()=>{
  assert.equal(adminNavigationGroups.flatMap(group=>group.items).length,69)
  const review=adminNavigationGroups.find(group=>group.title==='审核管理')!
  for(const href of ['/admin/review','/admin/voice-comments/reports','/admin/voice-comments','/admin/avatar-frames']) assert.ok(review.items.some(item=>item.href===href))
  const account=adminNavigationGroups.find(group=>group.title==='账户与挂号')!
  assert.deepEqual(account.items.map(item=>item.href),['/admin/users','/admin/user-operations','/admin/checkin-makeup'])
})
test('menu filters by original grants and review source availability not user management',()=>{
  const reviewOnly=links(visibleAdminNavigation(new Set<AdminPermissionKey>(['voice_review','avatar_frame_manage']),false,true))
  assert.ok(reviewOnly.includes('/admin/review'))
  assert.ok(reviewOnly.includes('/admin/voice-comments/reports'))
  assert.ok(reviewOnly.includes('/admin/avatar-frames'))
  for(const path of ['/admin/users','/admin/user-operations','/admin/checkin-makeup','/admin/user-rewards','/admin/global-points-grants','/admin/voice-comments']) assert.ok(!reviewOnly.includes(path),path)
  const old=links(visibleAdminNavigation(new Set<AdminPermissionKey>(['user_manage','checkin_manage','user_reward_manage']),false,true))
  for(const path of ['/admin/users','/admin/user-operations','/admin/checkin-makeup','/admin/user-rewards','/admin/global-points-grants']) assert.ok(old.includes(path),path)
  assert.ok(!old.includes('/admin/voice-comments/reports'))
  assert.ok(!old.includes('/admin/review'))
  assert.ok(!links(visibleAdminNavigation(new Set<AdminPermissionKey>(['voice_review']),false,false)).includes('/admin/voice-comments/reports'))
  assert.equal(links(visibleAdminNavigation(new Set(),true,true)).length,69)
  for(const permission of ['post_manage','site_config_manage'] as const) assert.ok(links(visibleAdminNavigation(new Set<AdminPermissionKey>([permission]),false,true)).includes('/admin/review/videos'))
  assert.ok(!reviewOnly.includes('/admin/review/videos'))
  assert.deepEqual(adminNavigationPermissionKeys('/admin/review/videos'),['post_manage','site_config_manage'])
  assert.deepEqual(adminNavigationPermissionKeys('/admin/voice-comments/reports'),['voice_review'])
})
