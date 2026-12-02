import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

/**
 * PROFILE_SOCIAL_VISIBILITY_PRIVACY_V1 isolated MySQL verification.
 *
 * Runs only when SOCIAL_PRIVACY_DATABASE_URL points at an isolated database
 * that already contains the hideSocialConnections migration. It verifies the
 * column default used by historical rows and the persistence of both switch
 * states. It never touches the shared fixture or production database.
 */
const QA_URL = process.env.SOCIAL_PRIVACY_DATABASE_URL

async function insertUser(db: { $executeRawUnsafe: (sql: string) => Promise<unknown> }, id: string) {
  await db.$executeRawUnsafe(
    `INSERT INTO \`User\` (\`id\`,\`username\`,\`usernameNormalized\`,\`passwordHash\`,\`nickname\`,\`updatedAt\`) `
    + `VALUES ('${id}','${id}','${id}','qa','qa-${id}',NOW(3)) ON DUPLICATE KEY UPDATE \`updatedAt\`=\`updatedAt\``,
  )
}

test('hideSocialConnections defaults to false and persists both switch states', { skip: !QA_URL }, async () => {
  process.env.DATABASE_URL = QA_URL as string
  const { prisma } = await import('../lib/prisma')

  const runId = randomUUID().slice(0, 8)
  const legacyUser = `qa-social-privacy-${runId}-legacy`
  const optInUser = `qa-social-privacy-${runId}-optin`
  const ids = [legacyUser, optInUser]

  try {
    for (const id of ids) await insertUser(prisma, id)

    const columns = await prisma.$queryRawUnsafe<Array<{ COLUMN_NAME: string; COLUMN_DEFAULT: string | null; IS_NULLABLE: string }>>(
      `SELECT COLUMN_NAME, COLUMN_DEFAULT, IS_NULLABLE FROM information_schema.COLUMNS `
      + `WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'UserPrivacySetting' AND COLUMN_NAME = 'hideSocialConnections'`,
    )
    assert.equal(columns.length, 1, 'migration must add exactly one hideSocialConnections column')
    assert.equal(columns[0].IS_NULLABLE, 'NO')
    assert.equal(Number(columns[0].COLUMN_DEFAULT), 0, 'historical public behaviour must be the default')

    // 旧用户：插入时不提供新字段，必须得到 false（而不是隐藏）。
    await prisma.$executeRawUnsafe(
      `INSERT INTO \`UserPrivacySetting\` (\`id\`,\`userId\`,\`createdAt\`,\`updatedAt\`) `
      + `VALUES ('${legacyUser}','${legacyUser}',NOW(3),NOW(3))`,
    )
    const legacy = await prisma.$queryRawUnsafe<Array<{ hideSocialConnections: number | boolean }>>(
      `SELECT hideSocialConnections FROM \`UserPrivacySetting\` WHERE \`userId\` = '${legacyUser}'`,
    )
    assert.equal(Number(legacy[0].hideSocialConnections), 0)

    // 新用户：显式开启后必须持久化 true，可再次关闭。
    await prisma.userPrivacySetting.create({
      data: { userId: optInUser, hideSocialConnections: true },
    })
    const optIn = await prisma.userPrivacySetting.findUnique({
      where: { userId: optInUser },
      select: { hideSocialConnections: true },
    })
    assert.equal(optIn?.hideSocialConnections, true)

    await prisma.userPrivacySetting.update({
      where: { userId: optInUser },
      data: { hideSocialConnections: false },
    })
    const optOut = await prisma.userPrivacySetting.findUnique({
      where: { userId: optInUser },
      select: { hideSocialConnections: true },
    })
    assert.equal(optOut?.hideSocialConnections, false)
  } finally {
    await prisma.$executeRawUnsafe(`DELETE FROM \`UserPrivacySetting\` WHERE \`userId\` IN ('${ids.join("','")}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`User\` WHERE \`id\` IN ('${ids.join("','")}')`)
    await prisma.$disconnect()
  }
})
