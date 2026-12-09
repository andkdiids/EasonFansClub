import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { adminUserExactUid, escapeAdminUserSearchLike, type AdminUserSearchMatch } from '@/lib/admin-user-search'

export type AdminUserSearchScope = 'REWARD' | 'DIRECTORY' | 'MOBILE_DIRECTORY' | 'BADGE' | 'OPERATION' | 'CHECKIN' | 'MATERIAL'
type SearchTier = AdminUserSearchMatch & { condition: Prisma.Sql }

// Each caller chooses a closed, code-defined scope. No caller can add arbitrary SQL or expose contact values to a narrower picker.
const scopes = {
  REWARD: { positive: true, nondeleted: true, active: true, profile: false, display: true, contacts: true, id: true, login: true, normalized: false },
  DIRECTORY: { positive: true, nondeleted: false, active: false, profile: true, display: true, contacts: true, id: true, login: true, normalized: false },
  MOBILE_DIRECTORY: { positive: true, nondeleted: false, active: false, profile: true, display: true, contacts: false, id: true, login: true, normalized: false },
  BADGE: { positive: false, nondeleted: true, active: true, profile: false, display: false, contacts: false, id: false, login: true, normalized: true },
  OPERATION: { positive: false, nondeleted: true, active: false, profile: false, display: true, contacts: true, id: true, login: true, normalized: false },
  CHECKIN: { positive: false, nondeleted: true, active: false, profile: false, display: true, contacts: false, id: false, login: true, normalized: false },
  MATERIAL: { positive: false, nondeleted: true, active: true, profile: false, display: false, contacts: false, id: false, login: true, normalized: false },
} as const

export function buildAdminUserSearchQuery(query: string, options: { scope: AdminUserSearchScope; limit: number; offset?: number; sort?: 'asc' | 'desc'; uidSource?: string }) {
  const scope = scopes[options.scope]
  const uid = adminUserExactUid(options.uidSource ?? query)
  const escaped = escapeAdminUserSearchLike(query)
  const prefix = escaped + '%', contains = '%' + escaped + '%'
  const like = (column: Prisma.Sql, value: string) => Prisma.sql`${column} LIKE ${value} ESCAPE '!'`
  const tiers: SearchTier[] = []
  const add = (field: SearchTier['field'], mode: SearchTier['mode'], condition: Prisma.Sql) => tiers.push({ field, mode, condition })
  if (uid !== null) add('UID', 'EXACT', Prisma.sql`u.uid = ${uid}`)
  if (scope.id) add('USER_ID', 'EXACT', Prisma.sql`u.id = ${query}`)
  if (scope.login) add('LOGIN', 'EXACT', Prisma.sql`u.username = ${query}`)
  add('NICKNAME', 'EXACT', Prisma.sql`u.nickname = ${query}`)
  if (scope.contacts) {
    add('PHONE', 'EXACT', Prisma.sql`u.phone = ${query}`)
    add('EMAIL', 'EXACT', Prisma.sql`u.email = ${query}`)
  }
  if (scope.login) add('LOGIN', 'PREFIX', like(Prisma.sql`u.username`, prefix))
  add('NICKNAME', 'PREFIX', like(Prisma.sql`u.nickname`, prefix))
  if (scope.login) add('LOGIN', 'CONTAINS', like(Prisma.sql`u.username`, contains))
  add('NICKNAME', 'CONTAINS', like(Prisma.sql`u.nickname`, contains))
  if (scope.contacts) {
    add('PHONE', 'CONTAINS', like(Prisma.sql`u.phone`, contains))
    add('EMAIL', 'CONTAINS', like(Prisma.sql`u.email`, contains))
  }
  if (scope.normalized) add('LOGIN', 'CONTAINS', like(Prisma.sql`u.usernameNormalized`, contains))
  if (scope.display) add('DISPLAY_NAME', 'CONTAINS', like(Prisma.sql`p.displayName`, contains))

  const filters = [
    ...(scope.positive ? [Prisma.sql`u.uid > 0`] : []),
    ...(scope.nondeleted ? [Prisma.sql`u.isDeleted = false`] : []),
    ...(scope.active ? [Prisma.sql`u.status = 'ACTIVE'`] : []),
    Prisma.sql`(${Prisma.join(tiers.map(({ condition }) => condition), ' OR ')})`,
  ]
  const join = scope.profile ? Prisma.sql`INNER JOIN \`Profile\` p ON p.userId = u.id`
    : scope.display ? Prisma.sql`LEFT JOIN \`Profile\` p ON p.userId = u.id` : Prisma.empty
  const cases = Prisma.join(tiers.map(({ condition }, i) => Prisma.sql`WHEN ${condition} THEN ${i}`), ' ')
  const direction = options.sort === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`
  const limit = Math.min(101, Math.max(1, Math.trunc(options.limit) || 1))
  const offset = Math.min(1_000_000, Math.max(0, Math.trunc(options.offset ?? 0) || 0))
  return {
    tiers,
    sql: Prisma.sql`
      SELECT u.id, CASE ${cases} ELSE ${tiers.length} END AS matchRank
      FROM \`User\` u ${join}
      WHERE ${Prisma.join(filters, ' AND ')}
      ORDER BY matchRank ASC, u.uid ${direction}, u.id ASC
      LIMIT ${limit} OFFSET ${offset}
    `,
  }
}

export async function rankAdminUsers(query: string, options: Parameters<typeof buildAdminUserSearchQuery>[1]) {
  if (!query) return []
  const { sql, tiers } = buildAdminUserSearchQuery(query, options)
  const ranked = await prisma.$queryRaw<Array<{ id: string; matchRank: bigint | number }>>(sql)
  return ranked.map(({ id, matchRank }) => {
    const { field, mode } = tiers[Number(matchRank)]
    return { id, searchMatch: { field, mode } satisfies AdminUserSearchMatch }
  })
}

export function orderedAdminUserResults<T extends { id: string }>(
  ranked: Awaited<ReturnType<typeof rankAdminUsers>>, rows: readonly T[],
): Array<T & { searchMatch: AdminUserSearchMatch }> {
  const rowById = new Map(rows.map((row) => [row.id, row]))
  return ranked.flatMap(({ id, searchMatch }) => {
    const row = rowById.get(id)
    return row ? [{ ...row, searchMatch }] : []
  })
}
