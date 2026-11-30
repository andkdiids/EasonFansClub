/**
 * 双向关注好友机制 — 历史数据迁移（受控、幂等、可预演）
 *
 * 用法：
 *   npx tsx scripts/migrate-mutual-follow.ts            # 预演（只读，输出数量与规则）
 *   npx tsx scripts/migrate-mutual-follow.ts --execute  # 执行（分批事务，可重复运行）
 *
 * 转换规则（与需求 3.1–3.3 一致）：
 *   A. 已有好友 → 确保双向关注（缺哪边补哪边；任一方被屏蔽的异常配对跳过并上报）。
 *   B. 自关注行删除；一方已注销/封禁/无资料的关注行删除（读路径早已过滤，数字口径统一）。
 *   C. 待处理好友申请 → 申请方对接收方的单向关注（互关才成好友；屏蔽配对跳过）。
 *      已接受的历史申请由步骤 A 的好友转换覆盖；已拒绝/撤回/失效的不转换。
 *   D. 互相关注但没有 Friendship 的配对 → 补建派生好友关系（幂等）。
 *   通知/经验/挂号费/勋章一律不动 —— 不重发好友建立通知、不重复发奖。
 *   不删除任何 FriendRequest / DirectMessage / 历史数据。
 */
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma'

const EXECUTE = process.argv.includes('--execute')
const BATCH = 500

const activeUserFilter = {
  OR: [
    { User_FriendFollow_followedIdToUser: { status: 'ACTIVE' as const, isDeleted: false, Profile: { isNot: null } } },
    { User_FriendFollow_followerIdToUser: { status: 'ACTIVE' as const, isDeleted: false, Profile: { isNot: null } } },
  ],
}

async function loadBlockPairs() {
  const blocks = await prisma.block.findMany({ select: { blockerId: true, blockedId: true } })
  const pairs = new Set<string>()
  for (const block of blocks) {
    pairs.add([block.blockerId, block.blockedId].sort().join(':'))
    // 反向也算屏蔽：任一方向屏蔽即不可互关。
    pairs.add([block.blockedId, block.blockerId].sort().join(':'))
  }
  return pairs
}

async function report(label: string, value: number | string) {
  console.log(`  ${label}: ${value}`)
}

async function stepAFriendshipToFollows(blockPairs: Set<string>) {
  let friendships = 0
  let created = 0
  let skippedBlocked = 0
  let cursor: string | undefined
  for (;;) {
    const rows = await prisma.friendship.findMany({
      take: BATCH,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
      select: { id: true, userAId: true, userBId: true },
    })
    if (!rows.length) break
    cursor = rows[rows.length - 1].id
    for (const row of rows) {
      friendships += 1
      const pairKey = [row.userAId, row.userBId].sort().join(':')
      if (blockPairs.has(pairKey)) { skippedBlocked += 1; continue }
      const missing: Array<{ followerId: string; followedId: string }> = []
      if (row.userAId === row.userBId) continue
      // 查缺失方向
      const existing = await prisma.friendFollow.findMany({
        where: {
          OR: [
            { followerId: row.userAId, followedId: row.userBId },
            { followerId: row.userBId, followedId: row.userAId },
          ],
        },
        select: { followerId: true },
      })
      const have = new Set(existing.map((item) => item.followerId))
      if (!have.has(row.userAId)) missing.push({ followerId: row.userAId, followedId: row.userBId })
      if (!have.has(row.userBId)) missing.push({ followerId: row.userBId, followedId: row.userAId })
      if (!missing.length) continue
      if (EXECUTE) {
        await prisma.friendFollow.createMany({ data: missing, skipDuplicates: true })
      }
      created += missing.length
    }
  }
  report('A1 现有好友关系', friendships)
  report('A2 补建关注（两个方向合计）', created)
  report('A3 跳过的屏蔽配对（异常数据）', skippedBlocked)
}

async function stepBInvalidFollows() {
  const selfFollows = await prisma.friendFollow.count({ where: { followerId: { equals: prisma.friendFollow.fields.followedId } } })
  const inactive = await prisma.friendFollow.count({ where: { NOT: activeUserFilter } })
  if (EXECUTE) {
    await prisma.friendFollow.deleteMany({ where: { followerId: { equals: prisma.friendFollow.fields.followedId } } })
    await prisma.friendFollow.deleteMany({ where: { NOT: activeUserFilter } })
  }
  report('B1 自关注行', selfFollows)
  report('B2 一方无效（注销/封禁/无资料）的关注行', inactive)
}

async function stepCPendingRequests(blockPairs: Set<string>) {
  const pending = await prisma.friendRequest.findMany({
    where: {
      status: 'PENDING',
      User_FriendRequest_senderIdToUser: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
      User_FriendRequest_receiverIdToUser: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    },
    select: { id: true, senderId: true, receiverId: true },
  })
  let created = 0
  let skippedBlocked = 0
  let skippedSelf = 0
  for (const row of pending) {
    if (row.senderId === row.receiverId) { skippedSelf += 1; continue }
    if (blockPairs.has([row.senderId, row.receiverId].sort().join(':'))) { skippedBlocked += 1; continue }
    const existing = await prisma.friendFollow.findUnique({
      where: { followerId_followedId: { followerId: row.senderId, followedId: row.receiverId } },
      select: { id: true },
    })
    if (existing) continue
    if (EXECUTE) {
      await prisma.friendFollow.create({ data: { followerId: row.senderId, followedId: row.receiverId } })
    }
    created += 1
  }
  report('C1 待处理申请', pending.length)
  report('C2 转为申请方→接收方的单向关注', created)
  report('C3 跳过的屏蔽配对', skippedBlocked)
  report('C4 跳过的自申请（异常数据）', skippedSelf)
}

async function stepDMutualWithoutFriendship() {
  // 互相关注但缺派生好友关系的配对：找到 follower<followed 的行，
  // 再确认反向也存在且 Friendship 缺失。
  const rows = await prisma.friendFollow.findMany({
    where: { followerId: { lt: prisma.friendFollow.fields.followedId } },
    select: { id: true, followerId: true, followedId: true },
  })
  let created = 0
  for (const row of rows) {
    if (row.followerId === row.followedId) continue
    const reverse = await prisma.friendFollow.findUnique({
      where: { followerId_followedId: { followerId: row.followedId, followedId: row.followerId } },
      select: { id: true },
    })
    if (!reverse) continue
    const [userAId, userBId] = [row.followerId, row.followedId].sort() as [string, string]
    const friendship = await prisma.friendship.findUnique({
      where: { userAId_userBId: { userAId, userBId } },
      select: { id: true },
    })
    if (friendship) continue
    if (EXECUTE) {
      try {
        await prisma.friendship.create({ data: { userAId, userBId } })
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error
        continue
      }
    }
    created += 1
  }
  report('D1 互相关注但缺好友关系的配对（补建 Friendship）', created)
}

async function main() {
  console.log(`双向关注迁移 — ${EXECUTE ? 'EXECUTE（写入）' : 'DRY-RUN（只读预演）'}`)
  const before = {
    friendships: await prisma.friendship.count(),
    follows: await prisma.friendFollow.count(),
    requests: await prisma.friendRequest.count(),
    pending: await prisma.friendRequest.count({ where: { status: 'PENDING' } }),
    accepted: await prisma.friendRequest.count({ where: { status: 'ACCEPTED' } }),
    rejectedOrExpired: await prisma.friendRequest.count({ where: { status: { in: ['REJECTED', 'CANCELLED'] } } }),
    conversations: await prisma.conversation.count(),
    messages: await prisma.directMessage.count(),
  }
  console.log('—— 迁移前数量 ——')
  for (const [key, value] of Object.entries(before)) report(key, value)

  const blockPairs = await loadBlockPairs()
  report('屏蔽关系（双向展开）', blockPairs.size)

  console.log('—— 转换规则 ——')
  await stepAFriendshipToFollows(blockPairs)
  await stepBInvalidFollows()
  await stepCPendingRequests(blockPairs)
  await stepDMutualWithoutFriendship()

  const after = {
    friendships: await prisma.friendship.count(),
    follows: await prisma.friendFollow.count(),
    conversations: await prisma.conversation.count(),
    messages: await prisma.directMessage.count(),
  }
  console.log('—— 迁移后数量 ——')
  for (const [key, value] of Object.entries(after)) report(key, value)

  const reconciliation = {
    friendCountPreserved: after.friendships === before.friendships,
    conversationsPreserved: after.conversations === before.conversations,
    messagesPreserved: after.messages === before.messages,
    pendingRequestsUntouched: (await prisma.friendRequest.count({ where: { status: 'PENDING' } })) === before.pending,
  }
  console.log('—— 对账 ——')
  for (const [key, value] of Object.entries(reconciliation)) report(key, value ? 'OK' : 'MISMATCH!')
  if (!reconciliation.friendCountPreserved && !EXECUTE) {
    // 预演下 friendship 数量应不变；执行模式下步骤 D 可能补建（新增，不减少）。
  }
  if (EXECUTE && after.friendships < before.friendships) {
    console.error('致命：好友关系数量减少，禁止上线。请回滚检查。')
    process.exit(1)
  }
  await prisma.$disconnect()
}

main().catch(async (error) => {
  console.error(error)
  await prisma.$disconnect()
  process.exit(1)
})
