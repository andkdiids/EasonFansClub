import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { orderedAdminUserResults, rankAdminUsers } from '@/lib/admin-user-search-server'
import { enforceApiRateLimit, requireAdmin, sanitizeText } from '@/lib/security'
import { hashToken } from '@/lib/tokens'
import { publicImageUrl } from '@/lib/images'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'

const DEFAULT_PAGE_SIZE = 100
const MAX_PAGE_SIZE = 100
const noStoreHeaders = { 'Cache-Control': 'no-store, max-age=0' }

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const guard = await requireAdmin('user_manage')
  if (!guard.user) return guard.response

  const { searchParams } = new URL(request.url)
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/admin/users',
    ip: { limit: 120, windowSeconds: 60 },
    user: { limit: 60, windowSeconds: 60 },
  })
  if (limited) return limited
  const rawKeyword = searchParams.get('q') ?? ''
  const keyword = sanitizeText(rawKeyword, 60)
  const sort = searchParams.get('sort') === 'uid_desc' ? 'desc' : 'asc'
  const rawPage = Number(searchParams.get('page') || 1)
  const rawLimit = Number(searchParams.get('limit') || DEFAULT_PAGE_SIZE)
  const mobileDirectory = searchParams.get('client') === 'mobile'
  const page = Number.isSafeInteger(rawPage) ? Math.min(10_000, Math.max(rawPage, 1)) : 1
  const limit = Number.isSafeInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE
  if (mobileDirectory && !keyword) {
    return NextResponse.json({ users: [], page, limit, hasMore: false }, { headers: noStoreHeaders })
  }
  const skip = (page - 1) * limit
  const ranked = keyword ? await rankAdminUsers(keyword, {
    scope: mobileDirectory ? 'MOBILE_DIRECTORY' : 'DIRECTORY', sort, offset: skip, limit: limit + 1, uidSource: rawKeyword,
  }) : null
  const searchMatches = new Map(ranked?.map(({ id, searchMatch }) => [id, searchMatch]))
  const fetched = ranked?.length === 0 ? [] : await prisma.user.findMany({
    where: {
      uid: { gt: 0 },
      Profile: { isNot: null },
      ...(ranked ? { id: { in: ranked.map(({ id }) => id) } } : {}),
    },
    ...(!ranked ? { orderBy: [{ uid: sort }, { id: 'asc' as const }], skip, take: limit + 1 } : {}),
    select: {
      id: true,
      uid: true,
      username: true,
      nickname: true,
      nicknameModerationStatus: true,
      nicknameViolationDisplay: true,
      email: true,
      phone: true,
      emailVerifiedAt: true,
      phoneVerifiedAt: true,
      birthMonth: true,
      birthDay: true,
      birthdateSelfEditCount: true,
      avatarUrl: true,
      Profile: {
        select: {
          displayName: true,
          avatarUrl: true,
        },
      },
      role: true,
      status: true,
      level: true,
      exp: true,
      points: true,
      isDeleted: true,
      lastLoginAt: true,
      createdAt: true,
      securityQuestionRecoveryEnabled: true,
      UserSecurityQuestion: { select: { id: true } },
      AccountSecurityLog: {
        where: { action: 'PASSWORD_RESET_SUCCEEDED' },
        orderBy: { createdAt: 'desc' },
        take: 1,
        select: { createdAt: true },
      },
    },
  })
  const users = ranked ? orderedAdminUserResults(ranked, fetched) : fetched
  const hasMore = users.length > limit
  const pageUsers = hasMore ? users.slice(0, limit) : users

  const failureKeys = pageUsers.map((user) => `account:${hashToken(user.id)}`)
  const failureRows = failureKeys.length ? await prisma.rateLimitLog.findMany({
    where: { key: { in: failureKeys }, action: 'password-reset:wrong-answer', expiresAt: { gt: new Date() } },
    select: { key: true, createdAt: true, expiresAt: true },
    orderBy: { createdAt: 'desc' },
    take: 1000,
  }) : []
  const failureState = new Map<string, { count: number; lastFailedAt: Date; lockedUntil: Date | null }>()
  for (const row of failureRows) {
    const current = failureState.get(row.key)
    failureState.set(row.key, {
      count: (current?.count || 0) + 1,
      lastFailedAt: current?.lastFailedAt || row.createdAt,
      lockedUntil: current?.lockedUntil && current.lockedUntil > row.expiresAt ? current.lockedUntil : row.expiresAt,
    })
  }

  return NextResponse.json({
    users: pageUsers.map(({ Profile, UserSecurityQuestion, AccountSecurityLog, ...user }) => {
      const failures = failureState.get(`account:${hashToken(user.id)}`)
      const identity = {
        nickname: getPublicUserDisplayName(user),
        avatarUrl: publicImageUrl(Profile?.avatarUrl || user.avatarUrl),
      }
      if (mobileDirectory) {
        return {
          id: user.id,
          uid: user.uid,
          username: user.username,
          ...identity,
          searchMatch: searchMatches.get(user.id),
          role: user.role,
          status: user.status,
          level: user.level,
          exp: user.exp,
          points: user.points,
          lastLoginAt: user.lastLoginAt,
          createdAt: user.createdAt,
        }
      }
      return {
        ...user,
        ...identity,
        searchMatch: searchMatches.get(user.id),
        securityQuestionsSet: Boolean(UserSecurityQuestion),
        lastPasswordResetAt: AccountSecurityLog[0]?.createdAt || null,
        securityQuestionFailureCount: failures?.count || 0,
        securityQuestionLastFailedAt: failures?.lastFailedAt || null,
        securityQuestionLockedUntil: failures && failures.count >= 5 ? failures.lockedUntil : null,
      }
    }),
    page,
    limit,
    hasMore,
  }, { headers: noStoreHeaders })
}
