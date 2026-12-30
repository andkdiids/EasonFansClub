import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  MAX_PROFILE_POST_GROUPS,
  MAX_PROFILE_POST_GROUP_BATCH,
  PROFILE_POST_GROUP_UNGROUPED,
  normalizeBatchPostIds,
  normalizeProfilePostGroupName,
} from '../lib/profile-post-groups'

const read = (path: string) => readFileSync(path, 'utf8')
const schema = read('prisma/schema.prisma')
const migration = read('prisma/migrations/20260831090000_add_user_post_groups/migration.sql')
const coverMigration = read('prisma/migrations/20261203120000_add_profile_post_group_cover/migration.sql')
const publicModules = read('app/api/users/[userId]/public-modules/route.ts')
const groupListRoute = read('app/api/users/[userId]/post-groups/route.ts')
const groupCreateRoute = read('app/api/profile/post-groups/route.ts')
const groupMutationRoute = read('app/api/profile/post-groups/[groupId]/route.ts')
const batchRoute = read('app/api/profile/post-groups/[groupId]/posts/route.ts')
const groupViews = read('lib/profile-post-group-views.ts')
const assignmentRoute = read('app/api/posts/[postId]/profile-group/route.ts')
const profileModules = read('components/PublicUserModules.tsx')
const experience = read('components/profile/ProfileExperience.tsx')
const groupComponent = read('components/ProfilePostGroups.tsx')

test('personal post groups are per-user, ordered, unique, and nullable on Post', () => {
  assert.match(schema, /model UserPostGroup \{/u)
  assert.match(schema, /userPostGroupId\s+String\?/u)
  assert.match(schema, /UserPostGroup\s+UserPostGroup\?/u)
  assert.match(schema, /@@unique\(\[userId, name\]\)/u)
  assert.match(schema, /@@index\(\[userId, sortOrder, createdAt\]\)/u)
  assert.match(schema, /@@index\(\[authorId, userPostGroupId, createdAt\]\)/u)
  assert.match(schema, /coverPostId\s+String\?/u)
  assert.match(schema, /UserPostGroupCover/u)
  assert.match(schema, /UserPostGroupPosts/u)
  assert.doesNotMatch(schema, /model ProfilePostCollection/u)
  assert.match(migration, /CREATE TABLE `UserPostGroup`/u)
  assert.match(migration, /Post_userPostGroupId_fkey[\s\S]*ON DELETE SET NULL/u)
  assert.match(coverMigration, /ADD COLUMN `coverPostId` VARCHAR\(191\) NULL/u)
  assert.match(coverMigration, /UserPostGroup_coverPostId_fkey[\s\S]*ON DELETE SET NULL/u)
})

test('group names enforce trimming and the 20-group product limit', () => {
  assert.equal(MAX_PROFILE_POST_GROUPS, 20)
  assert.equal(PROFILE_POST_GROUP_UNGROUPED, '__ungrouped__')
  assert.equal(normalizeProfilePostGroupName('  经典讨论  '), '经典讨论')
  assert.equal(normalizeProfilePostGroupName(''), null)
  assert.equal(normalizeProfilePostGroupName('x'.repeat(21)), null)
  assert.match(groupCreateRoute, /MAX_PROFILE_POST_GROUPS/u)
  assert.match(groupCreateRoute, /FOR UPDATE/u)
  assert.equal(MAX_PROFILE_POST_GROUP_BATCH, 100)
  assert.deepEqual(normalizeBatchPostIds(['p1', 'p2']), ['p1', 'p2'])
  assert.equal(normalizeBatchPostIds([]), null)
  assert.equal(normalizeBatchPostIds(['p1', 'p1']), null)
  assert.equal(normalizeBatchPostIds(['p1', 2]), null)
})

test('public profile group filtering remains server-side and preserves pagination and visibility rules', () => {
  assert.match(publicModules, /PROFILE_POST_GROUP_UNGROUPED/u)
  assert.match(publicModules, /userPostGroupId: null/u)
  assert.match(publicModules, /userPostGroupId: requestedGroupId/u)
  assert.match(publicModules, /scope\.where\(buildProfilePostWhere\(target\.id, canViewPendingPosts, now\)\)/u)
  assert.match(publicModules, /skip: \(pagination\.page - 1\) \* pagination\.pageSize/u)
  assert.match(publicModules, /take: pagination\.pageSize/u)
  assert.match(groupListRoute, /isProfileModuleVisible\(visibility\.settings, 'posts'/u)
  assert.match(groupListRoute, /loadProfilePostGroupViews\(\{ ownerId: target\.id/u)
})

test('collection counts and covers are derived only from posts visible to the viewer', () => {
  assert.match(groupViews, /buildProfilePostWhere\(ownerId, canViewPendingPosts\)/u)
  assert.match(groupViews, /userPostGroupId: \{ in: groupIds \}/u)
  assert.match(groupViews, /if \(!isSelf && postCount === 0\) return \[\]/u)
  assert.match(groupViews, /explicitCover\?\.groupId === group\.id/u)
  assert.match(groupViews, /firstCoverByGroup/u)
  assert.doesNotMatch(groupViews, /coverUrl:\s*group\.coverPostId/u)
})

test('batch moves validate ownership, serialize writes and keep a single group assignment', () => {
  assert.match(batchRoute, /prisma\.\$transaction/u)
  assert.match(batchRoute, /SELECT .* FOR UPDATE/u)
  assert.match(batchRoute, /normalizeBatchPostIds\(body\?\.postIds\)/u)
  assert.match(batchRoute, /posts\.some\(\(post\) => post\.authorId !== guard\.user\.id\)/u)
  assert.match(batchRoute, /userPostGroupId: null/u)
  assert.match(batchRoute, /data: \{ userPostGroupId: groupId \}/u)
})

test('default grid is ungrouped, cards expose real counts, and no second collection model exists', () => {
  assert.match(publicModules, /userPostGroupId: null/u)
  assert.match(experience, /const UNGROUPED = '__ungrouped__'/u)
  assert.match(experience, /defaultGroupId = initialGroupId \|\| UNGROUPED/u)
  assert.match(experience, /<ProfilePostCollectionCards/u)
  assert.match(experience, /<ProfilePostBatchBar/u)
  assert.match(experience, /profile-v2-cell-info/u)
  assert.match(experience, /post\.likeCount \?\? 0/u)
  assert.match(experience, /post\.replyCount \?\? 0/u)
  assert.match(experience, /profile-v2-cell-info-title/u)
  assert.match(groupComponent, />未分组</u)
  assert.doesNotMatch(groupComponent, />全部</u)
  assert.doesNotMatch(experience, />全部</u)
  assert.doesNotMatch(experience, /🔒 仅自己/u)
})

test('profile content regions share one max-width and gutter', () => {
  const css = read('app/globals.css')
  assert.match(css, /\.profile-v2\{[^}]*--profile-content-max:1120px[^}]*--profile-content-gutter:16px/u)
  assert.match(css, /\.profile-v2-content\{[^}]*max-width:var\(--profile-content-max\)[^}]*padding-inline:var\(--profile-content-gutter\)/u)
  for (const selector of ['profile-v2-tabs', 'profile-v2-works-header', 'profile-v2-works']) {
    assert.match(css, new RegExp(`\\.${selector}\\{[^}]*max-width:var\\(--profile-content-max\\)`, 'u'))
  }
  assert.match(css, /\.profile-v2-grid\{[^}]*padding:0 var\(--profile-content-gutter\)/u)
  assert.match(css, /@media \(min-width:768px\)\{[\s\S]*?--profile-content-gutter:24px/u)
})

test('create, rename, reorder, delete and assignment APIs enforce owner boundaries', () => {
  assert.match(groupMutationRoute, /requireUser\(\)/u)
  assert.match(groupMutationRoute, /where: \{ userId: guard\.user\.id \}/u)
  assert.match(groupMutationRoute, /direction === 'up'/u)
  assert.match(groupMutationRoute, /deleteMany\(\{ where: \{ id: groupId, userId: guard\.user\.id \} \}\)/u)
  assert.match(groupCreateRoute, /requireRequestUser\(request\)/u)
  assert.match(assignmentRoute, /requireRequestUser\(request\)/u)
  assert.match(assignmentRoute, /post\.authorId !== guard\.user\.id/u)
  assert.match(assignmentRoute, /where: \{ id: groupId, userId: guard\.user\.id \}/u)
  assert.match(assignmentRoute, /userPostGroupId: groupId/u)
  assert.match(profileModules, /<PersonalPostGroupMenu/u)
  assert.match(profileModules, /<ProfilePostGroupBar/u)
  assert.match(groupComponent, /\/api\/profile\/post-groups/u)
  assert.match(groupComponent, /\/profile-group/u)
  assert.match(groupMutationRoute, /coverPostId/u)
  assert.match(groupMutationRoute, /invalid-cover/u)
})

test('deleting a group leaves posts and turns the nullable relation into ungrouped', () => {
  assert.match(migration, /ON DELETE SET NULL/u)
  assert.doesNotMatch(migration, /DROP TABLE `Post`|DELETE FROM `Post`/u)
  assert.match(groupComponent, /帖子不会被删除，并会变为未分组/u)
  assert.match(groupComponent, /if \(activeGroupId === group\.id\) onSelect\(PROFILE_POST_GROUP_UNGROUPED\)\s*else onChanged\(\)/u)
})
