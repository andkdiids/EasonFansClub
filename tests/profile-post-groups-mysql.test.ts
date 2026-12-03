import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

/**
 * PROFILE_EXPERIENCE_V1_2 isolated MySQL integration test.
 *
 * Runs only when PROFILE_GROUPS_DATABASE_URL points at a local synthetic QA
 * database produced by `prisma migrate deploy`. It never uses the production
 * DATABASE_URL or any real user data.
 */
const QA_URL = process.env.PROFILE_GROUPS_DATABASE_URL

type RawDb = {
  $executeRawUnsafe: (sql: string) => Promise<unknown>
  $disconnect: () => Promise<void>
}

async function insertUser(db: RawDb, id: string) {
  await db.$executeRawUnsafe(
    `INSERT INTO \`User\` (\`id\`,\`username\`,\`usernameNormalized\`,\`passwordHash\`,\`nickname\`,\`updatedAt\`) `
    + `VALUES ('${id}','${id}','${id}','qa','qa-${id}',NOW(3)) ON DUPLICATE KEY UPDATE \`updatedAt\`=\`updatedAt\``,
  )
}

async function insertBoard(db: RawDb, id: string) {
  await db.$executeRawUnsafe(
    `INSERT INTO \`Board\` (\`id\`,\`name\`,\`slug\`,\`updatedAt\`) `
    + `VALUES ('${id}','${id}','${id}',NOW(3)) ON DUPLICATE KEY UPDATE \`updatedAt\`=\`updatedAt\``,
  )
}

async function insertPost(db: RawDb, id: string, authorId: string, boardId: string, title: string, visibility: 'PUBLIC' | 'PRIVATE', pinned: boolean) {
  await db.$executeRawUnsafe(
    `INSERT INTO \`Post\` (\`id\`,\`title\`,\`content\`,\`authorId\`,\`boardId\`,\`visibility\`,\`moderationStatus\`,\`profilePinnedAt\`,\`updatedAt\`) `
    + `VALUES ('${id}','${title}','qa content','${authorId}','${boardId}','${visibility}','APPROVED',${pinned ? 'NOW(3)' : 'NULL'},NOW(3)) `
    + `ON DUPLICATE KEY UPDATE \`updatedAt\`=\`updatedAt\``,
  )
}

async function insertMedia(db: RawDb, id: string, postId: string, url: string) {
  await db.$executeRawUnsafe(
    `INSERT INTO \`PostMedia\` (\`id\`,\`type\`,\`url\`,\`sortOrder\`,\`postId\`,\`createdAt\`) `
    + `VALUES ('${id}','IMAGE','${url}',0,'${postId}',NOW(3)) ON DUPLICATE KEY UPDATE \`url\`=\`url\``,
  )
}

test('V1.2 collections preserve posts, keep one assignment per post and never leak private covers/counts', { skip: !QA_URL }, async () => {
  const parsed = new URL(QA_URL!)
  assert.equal(parsed.protocol, 'mysql:')
  assert.equal(parsed.hostname, '127.0.0.1', 'isolated QA database must be local')
  assert.match(parsed.pathname, /qa/i, 'isolated QA database must be named for QA')
  process.env.DATABASE_URL = QA_URL!

  const { prisma } = await import('../lib/prisma')
  const { buildProfilePostWhere } = await import('../lib/post-moderation')
  const { loadProfilePostGroupViews } = await import('../lib/profile-post-group-views')

  const runId = randomUUID().slice(0, 8)
  const owner = `qa-pg-${runId}-owner`
  const board = `qa-pg-${runId}-board`
  const postPublic = `qa-pg-${runId}-public`
  const postPrivate = `qa-pg-${runId}-private`
  const postUngrouped = `qa-pg-${runId}-ungrouped`
  const mediaPublic = `qa-pg-${runId}-media-public`
  const mediaPrivate = `qa-pg-${runId}-media-private`
  const groupA = `qa-pg-${runId}-group-a`
  const groupB = `qa-pg-${runId}-group-b`
  const emptyGroup = `qa-pg-${runId}-group-empty`

  try {
    await insertUser(prisma, owner)
    await insertBoard(prisma, board)
    await insertPost(prisma, postPublic, owner, board, '公开作品', 'PUBLIC', true)
    await insertPost(prisma, postPrivate, owner, board, '私密作品', 'PRIVATE', false)
    await insertPost(prisma, postUngrouped, owner, board, '未分组置顶', 'PUBLIC', true)
    await insertMedia(prisma, mediaPublic, postPublic, '/media/qa-public-cover.png')
    await insertMedia(prisma, mediaPrivate, postPrivate, '/media/qa-private-cover.png')

    const a = await prisma.userPostGroup.create({ data: { id: groupA, userId: owner, name: '合集 A', sortOrder: 0, coverPostId: postPrivate } })
    const b = await prisma.userPostGroup.create({ data: { id: groupB, userId: owner, name: '合集 B', sortOrder: 1 } })
    await prisma.userPostGroup.create({ data: { id: emptyGroup, userId: owner, name: '空合集', sortOrder: 2 } })
    await prisma.post.updateMany({ where: { id: { in: [postPublic, postPrivate] } }, data: { userPostGroupId: a.id } })

    const visitorViews = await loadProfilePostGroupViews({ ownerId: owner, canViewPendingPosts: false, isSelf: false })
    const visitorA = visitorViews.find((group) => group.id === a.id)
    assert.equal(visitorA?.postCount, 1, '他人只看到有权查看的帖子数量')
    assert.ok(visitorA?.coverUrl, '私密指定封面安全回退到公开封面')
    assert.doesNotMatch(visitorA!.coverUrl!, /qa-private-cover/, '不得泄露私密封面地址')
    assert.equal(visitorViews.some((group) => group.id === emptyGroup), false, '他人看不到空合集')

    const ownerViews = await loadProfilePostGroupViews({ ownerId: owner, canViewPendingPosts: true, isSelf: true })
    assert.equal(ownerViews.find((group) => group.id === a.id)?.postCount, 2, '本人看到全部可见帖子')
    assert.equal(ownerViews.some((group) => group.id === emptyGroup), true, '本人可以管理空合集')

    const defaultPosts = await prisma.post.findMany({
      where: { ...buildProfilePostWhere(owner, false), userPostGroupId: null },
      select: { id: true },
    })
    assert.deepEqual(defaultPosts.map((post) => post.id).sort(), [postUngrouped], '默认列表只含未归集帖子，置顶不绕过规则')
    const groupedPosts = await prisma.post.findMany({ where: { userPostGroupId: a.id }, select: { id: true } })
    assert.equal(groupedPosts.length, 2, '归集后的帖子仍可从合集列表访问')

    // 跨合集移动：一个帖子始终只有一个归属。
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${owner} FOR UPDATE`
      await tx.post.updateMany({ where: { id: postPublic, authorId: owner }, data: { userPostGroupId: b.id } })
    })
    const moved = await prisma.post.findUnique({ where: { id: postPublic }, select: { userPostGroupId: true } })
    assert.equal(moved?.userPostGroupId, b.id, '跨合集移动覆盖原归属')

    // 删除合集必须保留原帖子并恢复为未分组。
    await prisma.userPostGroup.delete({ where: { id: a.id } })
    const preserved = await prisma.post.findMany({
      where: { id: { in: [postPublic, postPrivate] } },
      select: { id: true, userPostGroupId: true },
    })
    assert.equal(preserved.length, 2, '删除合集不删除原始帖子')
    assert.ok(preserved.every((post) => post.userPostGroupId === null || post.userPostGroupId === b.id), '失去合集归属的帖子恢复未分组')
  } finally {
    await prisma.$executeRawUnsafe(`DELETE FROM \`PostMedia\` WHERE \`postId\` IN ('${postPublic}','${postPrivate}','${postUngrouped}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`UserPostGroup\` WHERE \`userId\`='${owner}'`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`Post\` WHERE \`id\` IN ('${postPublic}','${postPrivate}','${postUngrouped}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`Board\` WHERE \`id\`='${board}'`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`User\` WHERE \`id\`='${owner}'`)
    await prisma.$disconnect()
  }
})
