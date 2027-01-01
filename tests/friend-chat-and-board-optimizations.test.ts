import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { compareFriendConversationOrder } from '../lib/friend-conversation-order'
import { defaultBoards } from '../lib/boards'

const read = (path: string) => readFileSync(path, 'utf8')
const friendService = read('lib/friends.ts')
const conversations = read('app/api/direct-conversations/route.ts')
const pinRoute = read('app/api/direct-conversations/[conversationId]/pin/route.ts')
const friendDock = read('components/FriendDock.tsx')
const schema = read('prisma/schema.prisma')
const pinMigration = read('prisma/migrations/20260908140000_add_conversation_participant_pinned_at/migration.sql')

test('同意申请（兼容层）= 回关：会话复用与系统消息由 followUser 事务负责', () => {
  assert.match(friendService, /async function ensureFriendConversation\(/)
  assert.match(friendService, /tx\.conversation\.upsert\([\s\S]*where: \{ pairKey \}/)
  assert.match(friendService, /tx\.conversationParticipant\.upsert\([\s\S]*isDeleted: false/)
  assert.match(friendService, /const key = \{ senderId_clientMessageId: \{ senderId: userAId, clientMessageId \} \}/)
  assert.match(friendService, /tx\.directMessage\.findUnique\(\{ where: key, select \}\)[\s\S]*existing \?\? await tx\.directMessage\.upsert\(\{[\s\S]*where: key,[\s\S]*sequence: await allocateDirectMessageSequence\(tx, conversationId\)/)
  assert.match(friendService, /writeMutualFollowSystemMessage\(tx, conversation\.id, userAId, userBId\)/)
  assert.match(friendService, /我们已是好友，让我们开始聊天吧！/)
  // accept 路径调用 followUser（互关时自动建好友）。
  assert.match(friendService, /await followUser\(\{ id: userId, nickname: '' \}, request\.senderId, requestId\)/)
})

test('私信列表保留当前用户的手动置顶优先级', () => {
  const pinnedOlder = {
    latestMessageAt: new Date('2026-09-08T09:00:00.000Z'),
    fallbackAt: new Date('2026-09-08T08:00:00.000Z'),
    stableId: 'pinned',
    isPinned: true,
  }
  const unpinnedNewer = {
    latestMessageAt: new Date('2026-09-08T10:00:00.000Z'),
    fallbackAt: new Date('2026-09-08T08:00:00.000Z'),
    stableId: 'newer',
    isPinned: false,
  }
  assert.deepEqual([unpinnedNewer, pinnedOlder].sort(compareFriendConversationOrder), [pinnedOlder, unpinnedNewer])
  assert.match(conversations, /pinnedAt: row\.ConversationParticipant\.find\([\s\S]*user\.id\)\?\.pinnedAt/)
  assert.match(conversations, /ConversationParticipant: \{ where: \{ userId: user\.id \}, select: \{ clearedAt: true, clearedSequence: true, pinnedAt: true \} \}/)
  assert.match(conversations, /isPinned: Boolean\(mine\.pinnedAt\)/)
  assert.match(pinRoute, /const guard = await requireRequestUser\(request\)/)
  assert.match(pinRoute, /conversationId_userId: \{ conversationId, userId: user\.id \}/)
  assert.match(pinRoute, /getConversationRelation\(user\.id, peerIds\[0\]\)/)
  assert.match(pinRoute, /data: \{ pinnedAt \}/)
  assert.match(pinRoute, /emitRealtime\(user\.id, 'message'/)
  assert.match(schema, /pinnedAt\s+DateTime\?/)
  assert.match(pinMigration, /ALTER TABLE `ConversationParticipant`[\s\S]*ADD COLUMN `pinnedAt` DATETIME\(3\) NULL/)
})

test('好友聊天列表和通讯录好友行都限制为一枚勋章，资料卡默认不受影响', () => {
  assert.match(friendDock, /badge=\{peer\.equippedBadge\} badgePresentation="summary"/)
  assert.match(friendDock, /badge=\{chatFriend\.equippedBadge\} badgePresentation="summary"/)
  assert.match(friendDock, /badge=\{friend\.equippedBadge\} compact maxDisplay=\{1\}/)
  assert.doesNotMatch(read('components/FriendProfileCard.tsx'), /badgePresentation="summary"/)
  assert.match(friendDock, /置顶聊天/)
  assert.match(friendDock, /取消置顶/)
  assert.match(friendDock, /onTogglePin/)
  assert.match(friendDock, /data-pinned=/)
})

test('物料分区只更换显示名并保留稳定 slug', () => {
  const materialBoard = defaultBoards.find((board) => board.slug === 'merch-exchange')
  assert.ok(materialBoard)
  assert.equal(materialBoard.name, '物料')
  assert.equal(materialBoard.slug, 'merch-exchange')
  assert.doesNotMatch(read('lib/boards.ts'), /name: '物料交换'/)
})
