import type { Prisma, PrismaClient } from '@prisma/client'

const PAGE_SIZE = 20
const MAX_SEARCH_LENGTH = 60

export function buildAvatarFrameGrantHistoryQuery(frameId: string, params: URLSearchParams) {
  const query = (params.get('q') ?? '').trim().slice(0, MAX_SEARCH_LENGTH)
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '', 10) || 1)
  const pageSize = Math.min(50, Math.max(5, Number.parseInt(params.get('pageSize') ?? '', 10) || PAGE_SIZE))
  const where: Prisma.UserAvatarFrameWhereInput = { avatarFrameId: frameId }
  if (query) {
    const numeric = /^#?\d+$/.test(query)
    const uid = numeric ? Number(query.replace(/^#/, '')) : NaN
    const nickname: Prisma.UserWhereInput = { nickname: { contains: query.replace(/[\\%_]/g, '\\$&') } }
    const matches: Prisma.UserWhereInput[] = []
    if (Number.isSafeInteger(uid) && uid > 0 && uid <= 2_147_483_647) matches.push({ uid })
    if (!query.startsWith('#') || !numeric) matches.push(nickname)
    where.User = { OR: matches }
  }
  return { where, page, pageSize }
}

export async function readAvatarFrameGrantHistory(db: PrismaClient, frameId: string, params: URLSearchParams) {
  const { where, page: requestedPage, pageSize } = buildAvatarFrameGrantHistoryQuery(frameId, params)
  return db.$transaction(async tx => {
    const total = await tx.userAvatarFrame.count({ where })
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const page = Math.min(requestedPage, totalPages)
    const rows = total ? await tx.userAvatarFrame.findMany({
      where, orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize, take: pageSize,
      select: {
        id: true, sourceType: true, sourceId: true, sourceLabel: true, grantedAt: true, expiresAt: true,
        status: true, grantReason: true, User: { select: { uid: true, nickname: true } },
        GrantedBy: { select: { uid: true, nickname: true } },
      },
    }) : []
    return {
      grants: rows.map((row) => ({
        id: row.id, uid: row.User.uid, nickname: row.User.nickname, sourceType: row.sourceType,
        sourceId: row.sourceId, sourceLabel: row.sourceLabel, grantedAt: row.grantedAt.toISOString(),
        expiresAt: row.expiresAt?.toISOString() ?? null, status: row.status, grantReason: row.grantReason,
        grantedBy: row.GrantedBy,
      })),
      pagination: { page, pageSize, total, totalPages },
    }
  }, { isolationLevel: 'RepeatableRead' })
}
