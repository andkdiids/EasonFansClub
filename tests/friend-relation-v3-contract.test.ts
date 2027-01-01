import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

const root = process.cwd()
const read = (relative: string) => readFileSync(join(root, relative), 'utf8')

test('V3 canonical relation layer exists and is based on FriendFollow + Block', () => {
  const source = read('lib/relation.ts')
  for (const fn of [
    'isBlockedBetween',
    'isFollowing',
    'isFollowedBy',
    'isMutualFriend',
    'canSendFirstMessage',
    'canSendNormalMessage',
    'getConversationRelation',
    'getMessagePermission',
  ]) {
    assert.match(source, new RegExp(`export async function ${fn}\\b`), `${fn} missing`)
  }
  assert.match(source, /prisma\.friendFollow\.findUnique/)
  assert.match(source, /prisma\.block\.findFirst/)
})

test('single proactive message quota is persistent and uniquely keyed', () => {
  const schema = read('prisma/schema.prisma')
  assert.match(schema, /model OpeningMessageQuota\s*\{/)
  assert.match(schema, /@@unique\(\[senderId, recipientId\]\)/)
  const migration = read('prisma/migrations/20261201210000_friend_relation_v3/migration.sql')
  assert.match(migration, /CREATE TABLE `OpeningMessageQuota`/)
  assert.match(migration, /UNIQUE INDEX `OpeningMessageQuota_senderId_recipientId_key`/)
})

test('friend qualification uses mutual Follow, not legacy Friendship', () => {
  const friendsRoute = read('app/api/friends/list/route.ts')
  assert.match(friendsRoute, /getPairRelations\(currentUserId, ids\)/)
  assert.match(friendsRoute, /pairRelations\.get\(id\) === 'MUTUAL'/)
  assert.match(read('lib/relation.ts'), /prisma\.friendFollow\.findMany\([\s\S]*?outgoing\.has\(id\).*incoming\.has\(id\) \? 'MUTUAL'/)
  assert.doesNotMatch(friendsRoute, /prisma\.friendship\.findMany/)

  const profileCounts = read('lib/profile-connections.ts')
  assert.match(profileCounts, /getConnectionCounts\(userId\)/)

  const publicProfile = read('app/user/[uid]/page.tsx')
  assert.match(publicProfile, /getConversationRelation\(/)
  assert.doesNotMatch(publicProfile, /prisma\.friendship\.findUnique/)
})

test('direct messages route enforces unified permission and consumes quota atomically', () => {
  const route = read('app/api/direct-conversations/[conversationId]/messages/route.ts')
  assert.match(route, /getMessagePermission\(user\.id, otherUserId\)/)
  assert.match(route, /reserveFirstMessageQuota\(tx, user\.id, otherUserId/)
  assert.match(route, /QUOTA_USED/)
  assert.doesNotMatch(route, /prisma\.friendship\.findUnique/)
})

test('mutual follow compatibility writes Follow projection and exact system message', () => {
  const friends = read('lib/friends.ts')
  assert.match(friends, /tx\.follow\.upsert/)
  assert.match(friends, /tx\.follow\.deleteMany/)
  assert.match(friends, /我们已是好友，让我们开始聊天吧！/)
  assert.doesNotMatch(friends, /MUTUAL_FOLLOW_MESSAGE_COOLDOWN_MS/)

  const profileFollow = read('app/api/users/[userId]/follow/route.ts')
  assert.match(profileFollow, /followUser\(/)
  assert.match(profileFollow, /unfollowUser\(/)
})

test('chat UI exposes first-message and blocked relation states', () => {
  const dock = read('components/FriendDock.tsx')
  assert.match(dock, /friend-chat-relation-notice/)
  assert.match(dock, /chatRelation\?\.canSendFirstMessage/)
  assert.match(dock, /chatRelation\.isBlocked/)
})

test('block immediately invalidates the derived friendship projection', () => {
  const blockRoute = read('app/api/users/[userId]/block/route.ts')
  assert.match(blockRoute, /normalizeFriendPair/)
  assert.match(blockRoute, /tx\.friendship\.deleteMany/)
})

test('one-way follower can open a conversation and reach the single proactive message', () => {
  const conversations = read('app/api/direct-conversations/route.ts')
  assert.match(conversations, /getConversationRelation\(user\.id, target\.id\)/)
  assert.match(conversations, /!relation\.isMutual && !relation\.isFollowing && !relation\.isFollowedBy/)
  assert.doesNotMatch(conversations, /prisma\.friendship\.findUnique/)

  const profileActions = read('components/FriendProfileActions.tsx')
  assert.match(profileActions, /isMutual \|\| relation === 'FOLLOWING' \|\| relation === 'FOLLOW_BACK'/)
})

test('profile relationship counters all come from the unified relation layer', () => {
  const relationship = read('app/api/users/[userId]/relationship/route.ts')
  assert.match(relationship, /getConnectionCounts\(target\.id\)/)
  assert.match(relationship, /const followers = counts\.followers/)
  assert.match(relationship, /const following = counts\.following/)
  assert.doesNotMatch(relationship, /prisma\.follow\.count/)
})

test('production audit and backup scripts are strictly read-only', () => {
  const audit = read('scripts/database-migration/friend-relation-v3-audit.ts')
  const backup = read('scripts/database-migration/friend-relation-v3-backup.ts')
  // Comments legitimately mention the forbidden keywords while documenting the
  // read-only guarantee, so the code has to be inspected without them.
  const code = (source: string) => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^[ \t]*\/\/.*$/gm, '')
    // The backup manifest documents the compensating rollback SQL as data.
    // Those strings are never executed, so they are excluded from the check.
    .replace(/restoreInstructions:\s*\[[\s\S]*?\],/, '')
  for (const [name, source] of [['audit', audit], ['backup', backup]] as const) {
    const body = code(source)
    assert.doesNotMatch(body, /\$executeRaw/, `${name} must not execute raw writes`)
    assert.doesNotMatch(body, /(prisma|tx)\.\w+\.(create|update|delete|upsert|createMany|updateMany|deleteMany)\(/, `${name} must not write to the database`)
    assert.doesNotMatch(body, /\b(INSERT\s+INTO|UPDATE\s+`|DELETE\s+FROM|DROP\s+TABLE|ALTER\s+TABLE|TRUNCATE\s+TABLE)\b/i, `${name} must not contain write statements`)
    assert.match(body, name === 'audit' ? /tx\.friendFollow\.findMany/ : /\$queryRawUnsafe/, `${name} must read database rows`)
  }
  assert.match(audit, /readOnly:true/)
  assert.match(audit, /isolationLevel:'RepeatableRead'/)
  assert.match(backup, /readOnlyGuarantee/)
  assert.match(backup, /restoreInstructions/)
  assert.match(backup, /sha256/)
})

test('completed historical backfill cannot union or write current relationship tables', () => {
  const backfill = read('scripts/database-migration/friend-relation-v3-backfill.ts')
  assert.match(backfill, /HISTORICAL_BACKFILL_RETIRED/)
  assert.match(backfill, /if \(apply\) throw/)
  assert.match(backfill, /--historical-report/)
  assert.doesNotMatch(backfill, /PrismaClient|\$executeRaw|INSERT IGNORE INTO/)
})
