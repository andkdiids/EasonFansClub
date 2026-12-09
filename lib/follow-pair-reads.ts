import { Prisma } from '@prisma/client'

export const followNoticeTitles = ['新的关注', '你们互相关注啦'] as const

/** Uses the User PK, Profile.userId unique key and Block pair unique key. Begin only after both pair locks. */
export function pairEligibilityQuery(actor: string, target: string) {
  return Prisma.sql`
    SELECT
      (
        SELECT COUNT(*) FROM \`User\` u JOIN \`Profile\` p ON p.userId = u.id
        WHERE u.id IN (${actor}, ${target}) AND u.status = 'ACTIVE' AND u.isDeleted = FALSE
      ) = 2
      AND NOT EXISTS (
        SELECT 1 FROM \`Block\` b WHERE b.blockerId = ${actor} AND b.blockedId = ${target}
      )
      AND NOT EXISTS (
        SELECT 1 FROM \`Block\` b WHERE b.blockerId = ${target} AND b.blockedId = ${actor}
      ) AS allowed
  `
}

/** The original notice predicates are kept intact and use the canonical FriendFollow edge. */
export function followNoticeQuery(actor: string, target: string, since: Date, titles: readonly [string, string]) {
  return Prisma.sql`
    SELECT
      EXISTS (
        SELECT 1 FROM \`FriendFollow\` f WHERE f.followerId = ${actor} AND f.followedId = ${target}
      )
      AND NOT EXISTS (
        SELECT 1 FROM \`Notification\` n
        WHERE n.recipientId = ${target} AND n.actorId = ${actor} AND n.type = 'FOLLOW'
          AND n.title IN (${titles[0]}, ${titles[1]}) AND n.createdAt >= ${since}
      ) AS allowed
  `
}

export async function evaluateFollowPairRead(tx: Prisma.TransactionClient, query: Prisma.Sql) {
  const [row] = await tx.$queryRaw<Array<{ allowed: number | bigint | boolean }>>(query)
  return row?.allowed === 1 || row?.allowed === BigInt(1) || row?.allowed === true
}
