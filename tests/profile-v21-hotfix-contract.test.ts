import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildProfilePostWhere, buildPublicPostWhere } from '../lib/post-moderation'
import { removePostFromProfileWorksCaches, PROFILE_WORKS_CACHE_PREFIX } from '../lib/profile-works-cache'
import { removePostFromDiscoveryFeedSessions, FORUM_DISCOVERY_SESSION_PREFIX } from '../lib/forum-discovery-session'

const read = (path: string) => readFileSync(path, 'utf8')

test('Post 可见性字段与公共查询强制 PUBLIC', () => {
  const schema = read('prisma/schema.prisma')
  assert.match(schema, /enum PostVisibility \{\s+PUBLIC\s+PRIVATE\s+\}/)
  assert.match(schema, /visibility\s+PostVisibility\s+@default\(PUBLIC\)/)
  const moderation = read('lib/post-moderation.ts')
  assert.match(moderation, /visibility:\s*'PUBLIC' as const/)
  assert.match(moderation, /visibility:\s*'PUBLIC'/)
  assert.match(read('lib/global-search.ts'), /p\.visibility = 'PUBLIC'/)
})

test('正式 migration 只新增可见性列与索引，不删除历史数据', () => {
  const sql = read('prisma/migrations/20261201010000_add_post_visibility/migration.sql')
  assert.match(sql, /ADD COLUMN `visibility` ENUM\('PUBLIC', 'PRIVATE'\) NOT NULL DEFAULT 'PUBLIC'/)
  assert.match(sql, /CREATE INDEX `Post_authorId_visibility_isDeleted_createdAt_idx`/)
  assert.doesNotMatch(sql, /DROP\s+(TABLE|COLUMN)|DELETE\s+FROM/i)
})

test('公共查询排除私密帖子，本人私有列表仍可见', () => {
  assert.equal(buildPublicPostWhere().visibility, 'PUBLIC')
  const publicProfile = buildProfilePostWhere('user-1', false)
  assert.equal((publicProfile as { visibility?: string }).visibility, 'PUBLIC')
  const ownerProfile = buildProfilePostWhere('user-1', true)
  assert.equal((ownerProfile as { visibility?: string }).visibility, undefined)
})

test('个人置顶独立于广场置顶，最多 3 篇', () => {
  const route = read('app/api/posts/[postId]/profile-pin/route.ts')
  assert.match(route, /profilePinnedAt/)
  assert.match(route, /pinnedCount >= 3/)
  assert.doesNotMatch(route, /data:\s*\{[^}]*isPinned/)
  const page = read('app/api/users/[userId]/public-modules/route.ts')
  assert.match(page, /orderBy:\s*\[\{ profilePinnedAt: 'desc' \}, \{ createdAt: 'desc' \}, \{ id: 'desc' \}\]/)
})

test('发布与编辑表单提供公开/仅自己可见入口', () => {
  assert.match(read('components/PostCreateForm.tsx'), /name="visibility"/)
  assert.match(read('components/PostEditForm.tsx'), /name="edit-visibility"/)
  assert.match(read('app/api/posts/route.ts'), /visibility,/)
  assert.match(read('app/api/posts/[postId]/route.ts'), /visibility: nextVisibility/)
})

test('可见性切换仅作者可操作，恢复公开重新审核', () => {
  const route = read('app/api/posts/[postId]/visibility/route.ts')
  assert.match(route, /post\.authorId !== guard\.user\.id/)
  assert.match(route, /moderationStatus: nextModerationStatus/)
  assert.match(route, /revalidatePath\('\/profile'\)/)
  assert.match(route, /revalidateTag\('trending-posts'\)/)
})

test('删除后回到来源并清理个人主页与广场快照', () => {
  const page = read('app/posts/[postId]/page.tsx')
  assert.match(page, /redirectTo: postBackHref\(returnTo, post\.Board\?\.slug\)/)
  assert.match(page, /DeletePostButton postId=\{post\.id\} redirectTo=\{postBackHref\(returnTo, post\.Board\?\.slug\)\}/)
  assert.doesNotMatch(page, /redirectTo="\/forum"/)
  const actions = read('components/PostActions.tsx')
  assert.match(actions, /markPostDeleted\(postId\)/)
  assert.match(actions, /removePostFromProfileWorksCaches\(postId\)/)
  assert.match(actions, /notifyForumDiscoveryPostDeleted\(postId\)/)
  const profile = read('components/profile/ProfileExperience.tsx')
  assert.match(profile, /const previouslyDeleted = consumeDeletedPostId\(\)\s+if \(previouslyDeleted\) deletedPosts\.current\.add\(previouslyDeleted\)/)
  assert.match(profile, /const deletedPosts = useRef\(new Set<string>\(\)\)/)
  assert.match(profile, /confirmed\.forEach\(\(id\) => \{\s*deletedPosts\.current\.add\(id\)/)
  assert.match(profile, /filter\(\(item\) => !deletedPosts\.current\.has\(item\.id\)\)/)
  assert.match(profile, /items: previous\.items\.filter\(\(post\) => !confirmed\.has\(post\.id\)\)/)
  assert.match(profile, /removePostFromProfileWorksCaches\(id\)/)
  assert.match(profile, /notifyForumDiscoveryPostDeleted\(id\)/)
})

test('桌面媒体限宽 800、限高 75dvh，移动端贴边规则保留', () => {
  const css = read('app/globals.css')
  assert.match(css, /@media \(min-width:768px\)\{[\s\S]*?\.post-detail-article \.post-media-carousel\{[\s\S]*?max-width:min\(100%,800px\)[\s\S]*?max-height:min\(75dvh,900px\)/)
  assert.match(css, /width:calc\(100% \+ 32px\); max-width:none; margin-left:-16px/)
})

test('个人主页吸顶导航不透明并让开标题栏', () => {
  const css = read('app/globals.css')
  assert.match(css, /\.profile-v2-tabs\{position:sticky;z-index:54;top:calc\(var\(--profile-topbar-h\) \+ env\(safe-area-inset-top,0px\)\)/)
  assert.match(css, /\.profile-v2-tabs\{[^}]*background:var\(--surface\)[^}]*\}/)
  assert.match(css, /\.profile-v2\[data-header-stuck='true'\] \.profile-v2-topbar\{[^}]*background:var\(--surface\)/)
  assert.doesNotMatch(css, /\.profile-v2-tabs\{[^}]*background:transparent/)
  const profile = read('components/profile/ProfileExperience.tsx')
  assert.match(profile, /data-header-stuck=\{headerStuck \? 'true' : 'false'\}/)
})

test('贝多芬与我使用 Studio 作品数据源，与我的现场完全隔离', () => {
  const profile = read('components/profile/ProfileExperience.tsx')
  const studioRoute = read('app/api/users/[userId]/studio-works/route.ts')
  assert.match(profile, /<ProfilePanelBoundary label="贝多芬与我">/)
  assert.match(profile, /<StudioWorks uid=\{formatUid\(profile\.uid\)\} \/>/)
  assert.match(profile, /fetch\(`\/api\/users\/\$\{uid\}\/studio-works\?page=\$\{targetPage\}`/)
  assert.match(profile, /href=\{`\/studio\/project\/\$\{row\.id\}`\}/)
  assert.match(profile, /还没有发布贝多芬与我作品/)
  assert.doesNotMatch(profile, /normalizeProfileMusicRecords|ProfileMusicCard|row\.concert\.id|\/api\/music\/live\/users\//)
  assert.match(studioRoute, /PUBLIC_STUDIO_PROJECT_WHERE/)
  assert.match(studioRoute, /prisma\.studioProject\.findMany/)
  const studioCode = studioRoute.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(studioCode, /UserMusicConcert|music\/live\/users/)
})

test('关系口径使用严格有效用户，并输出 mutual 计数', () => {
  const connections = read('lib/profile-connections.ts')
  assert.match(connections, /User_FriendFollow_followedIdToUser: activeUserWhere/)
  assert.match(connections, /User_FriendFollow_followerIdToUser: activeUserWhere/)
  assert.match(connections, /mutual: number/)
  assert.match(connections, /getConnectionCounts\(userId\)/)
  const relationship = read('app/api/users/[userId]/relationship/route.ts')
  assert.match(relationship, /friendFollowers/)
  assert.match(relationship, /friendFollowing/)
  assert.match(relationship, /mutual/)
})

test('个人主页快照删除与广场快照删除是幂等的纯函数', () => {
  const store = new Map<string, string>()
  const storage = {
    get length() { return store.size },
    key(index: number) { return [...store.keys()][index] ?? null },
    getItem(key: string) { return store.get(key) ?? null },
    setItem(key: string, value: string) { store.set(key, value) },
    removeItem(key: string) { store.delete(key) },
  }
  store.set(`${PROFILE_WORKS_CACHE_PREFIX}00001`, JSON.stringify({
    items: [{ id: 'p1' }, { id: 'p2' }],
    pagination: { page: 1, total: 2, totalPages: 1 },
  }))
  store.set(`${FORUM_DISCOVERY_SESSION_PREFIX}/forum?board=all`, JSON.stringify({ posts: [{ id: 'p1' }, { id: 'p2' }] }))
  assert.equal(removePostFromProfileWorksCaches('p1', storage), 1)
  assert.equal(removePostFromDiscoveryFeedSessions('p1', storage), 1)
  assert.deepEqual(JSON.parse(store.get(`${PROFILE_WORKS_CACHE_PREFIX}00001`) || '{}').items, [{ id: 'p2' }])
  assert.deepEqual(JSON.parse(store.get(`${FORUM_DISCOVERY_SESSION_PREFIX}/forum?board=all`) || '{}').posts, [{ id: 'p2' }])
  assert.equal(removePostFromProfileWorksCaches('missing', storage), 0)
})
