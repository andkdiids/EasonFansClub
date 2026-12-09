import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { getShanghaiDateKey, parseBeijingDate, shiftShanghaiDateKey } from '@/lib/checkin'
import { createMakeupCheckIns, CheckInMakeupError } from '@/lib/checkin-makeup'
import {
  buildAdminRecentCheckIns,
  getAdminMakeupWindow,
  normalizeAdminMakeupRangeDays,
} from '@/lib/admin-checkin-makeup'
import { getEligibleMakeupDates } from '@/lib/checkin-makeup'
import { prisma } from '@/lib/prisma'
import { orderedAdminUserResults, rankAdminUsers } from '@/lib/admin-user-search-server'
import { rejectInvalidRequestOrigin, requireAdmin, sanitizeText } from '@/lib/security'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { triggerBadgeEvaluation } from '@/lib/badge-rule-engine'

const MAKEUP_TRANSACTION_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  maxWait: 10_000,
  timeout: 15_000,
} as const

export async function GET(request: Request) {
  const guard = await requireAdmin('checkin_manage', request)
  if (!guard.user) return guard.response
  const searchParams = new URL(request.url).searchParams
  const previewUserId = sanitizeText(searchParams.get('userId'), 100)
  const previewDate = sanitizeText(searchParams.get('targetDateKey') ?? searchParams.get('targetDate'), 10)
  if (previewUserId) {
    const rangeDays = normalizeAdminMakeupRangeDays(searchParams.get('rangeDays'))
    const user = await prisma.user.findFirst({
      where: { id: previewUserId, isDeleted: false },
      select: { id: true, uid: true, nickname: true, points: true, createdAt: true, Profile: { select: { displayName: true } } },
    })
    if (!user) return NextResponse.json({ message: '用户不存在', code: 'USER_NOT_FOUND' }, { status: 404 })

    const todayKey = getShanghaiDateKey()
    const window = getAdminMakeupWindow({ todayKey, createdAt: user.createdAt, rangeDays })
    const records = await prisma.checkIn.findMany({
      where: { userId: user.id, checkinDateKey: { gte: window.startDateKey, lt: todayKey } },
      orderBy: { checkinDateKey: 'asc' },
      select: { checkinDateKey: true, type: true, streakDay: true },
    })
    const eligibleMissingDates = getEligibleMakeupDates({
      startDateKey: window.startDateKey,
      todayKey,
      checkedInDateKeys: records.map((record) => record.checkinDateKey),
      makeupOperationTimes: [],
      scope: 'ADMIN',
      now: new Date(),
    }).map((item) => item.dateKey)
    const recentCheckIns = buildAdminRecentCheckIns({
      startDateKey: window.startDateKey,
      todayKey,
      records,
      days: 14,
    })

    // Keep the old single-date preview response shape available for any older
    // admin clients, while the new page consumes the complete user snapshot.
    const selectedRecord = parseBeijingDate(previewDate)
      ? await prisma.checkIn.findUnique({
        where: { userId_checkinDateKey: { userId: user.id, checkinDateKey: previewDate } },
        select: { id: true, type: true },
      })
      : null
    const nearby = parseBeijingDate(previewDate)
      ? await prisma.checkIn.findMany({
        where: { userId: user.id, checkinDateKey: { gte: shiftShanghaiDateKey(previewDate, -3), lte: shiftShanghaiDateKey(previewDate, 3) } },
        orderBy: { checkinDateKey: 'asc' },
        select: { checkinDateKey: true, type: true, streakDay: true },
      })
      : []

    return NextResponse.json({
      user: {
        id: user.id,
        uid: user.uid,
        nickname: getPublicUserDisplayName(user),
        points: user.points,
        createdDateKey: window.registrationDateKey,
      },
      eligibleMissingDates,
      recentCheckIns,
      rangeDays: window.rangeDays,
      startDateKey: window.startDateKey,
      todayKey,
      status: previewDate && parseBeijingDate(previewDate) ? (selectedRecord ? 'CHECKED_IN' : 'MISSING') : undefined,
      record: selectedRecord,
      nearby,
    })
  }
  const rawQuery = searchParams.get('q') ?? ''
  const query = sanitizeText(rawQuery, 60)
  if (!query) return NextResponse.json({ users: [] })
  const ranked = await rankAdminUsers(query, { scope: 'CHECKIN', limit: 20, uidSource: rawQuery })
  if (!ranked.length) return NextResponse.json({ users: [] })
  const users = await prisma.user.findMany({
    where: { id: { in: ranked.map(({ id }) => id) }, isDeleted: false },
    select: { id: true, uid: true, nickname: true, points: true, Profile: { select: { displayName: true } } },
  })
  return NextResponse.json({ users: orderedAdminUserResults(ranked, users).map((user) => ({
    id: user.id, uid: user.uid, nickname: getPublicUserDisplayName(user), points: user.points, searchMatch: user.searchMatch,
  })) })
}

export async function POST(request: Request) {
  if (rejectInvalidRequestOrigin(request)) return NextResponse.json({ message: '请求来源校验失败' }, { status: 403 })
  const guard = await requireAdmin('checkin_manage', request)
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null) as { userId?: unknown; dates?: unknown; date?: unknown; targetDate?: unknown; targetDateKey?: unknown; reason?: unknown } | null
  const userId = sanitizeText(body?.userId, 100)
  const rawDates = Array.isArray(body?.dates) ? body.dates : [body?.targetDateKey ?? body?.targetDate ?? body?.date]
  const targetDateKeys = [...new Set(rawDates.map((value) => sanitizeText(value, 10)).filter(Boolean))]
  const reason = sanitizeText(body?.reason, 500)
  if (!userId) return NextResponse.json({ message: '用户不能为空', code: 'USER_REQUIRED' }, { status: 400 })
  if (!targetDateKeys.length) return NextResponse.json({ message: '至少选择一个补签日期', code: 'DATES_REQUIRED' }, { status: 400 })
  if (!reason) return NextResponse.json({ message: '补签原因必填', code: 'REASON_REQUIRED' }, { status: 400 })
  const todayKey = getShanghaiDateKey()
  for (const targetDateKey of targetDateKeys) {
    if (!parseBeijingDate(targetDateKey)) return NextResponse.json({ message: `补签日期无效：${targetDateKey}`, code: 'INVALID_DATE' }, { status: 400 })
    if (targetDateKey >= todayKey) {
      return NextResponse.json({ message: targetDateKey === todayKey ? '今天请使用正常挂号' : `不能补签未来日期：${targetDateKey}`, code: 'FUTURE_NOT_ALLOWED' }, { status: 409 })
    }
  }
  const now = new Date()
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE`
      const targetUser = await tx.user.findUnique({ where: { id: userId }, select: { id: true, createdAt: true, isDeleted: true } })
      if (!targetUser) throw new CheckInMakeupError('用户不存在', 404, 'USER_NOT_FOUND')
      if (targetUser.isDeleted) throw new CheckInMakeupError('用户不存在', 404, 'USER_NOT_FOUND')
      const registrationDateKey = getShanghaiDateKey(targetUser.createdAt)
      if (targetDateKeys.some((targetDateKey) => targetDateKey < registrationDateKey)) {
        throw new CheckInMakeupError('不能补签用户注册前的日期', 409, 'BEFORE_REGISTRATION')
      }
      const existing = await tx.checkIn.findMany({ where: { userId, checkinDateKey: { in: targetDateKeys } }, select: { checkinDateKey: true } })
      if (existing.length) throw new CheckInMakeupError(`以下日期已经挂号：${existing.map((item) => item.checkinDateKey).join('、')}`, 409, 'ALREADY_CHECKED_IN')
      const madeUp = await createMakeupCheckIns(tx, { userId, targetDateKeys, type: 'MAKEUP_ADMIN', cost: 0, now })
      for (const [index, checkIn] of madeUp.checkIns.entries()) {
        await tx.adminActionLog.create({
          data: {
            adminId: guard.user.id,
            targetUserId: userId,
            action: 'CHECK_IN_ADMIN_MAKEUP',
            detail: {
              targetDate: targetDateKeys[index],
              targetDateKey: targetDateKeys[index],
              dates: targetDateKeys,
              reason,
              source: 'MAKEUP_ADMIN',
              checkInId: checkIn.id,
              rewardCount: madeUp.streak.rewardCount,
              longTermRewardTriggered: madeUp.streak.rewardTriggered,
              longTermRewardAmount: madeUp.streak.rewardAmount,
            },
          },
        })
      }
      const sortedTargetDateKeys = [...targetDateKeys].sort()
      const nearby = await tx.checkIn.findMany({
        where: { userId, checkinDateKey: { gte: shiftShanghaiDateKey(sortedTargetDateKeys[0], -3), lte: shiftShanghaiDateKey(sortedTargetDateKeys.at(-1)!, 3) } },
        orderBy: { checkinDateKey: 'asc' },
        select: { checkinDateKey: true, type: true },
      })
      const newRewards = madeUp.streak.rewardCheckInIds.map((checkInId) => ({ checkInId, amount: 7, label: '长期患者奖励' }))
      return {
        success: true,
        makeupCount: madeUp.checkIns.length,
        checkInIds: madeUp.checkIns.map((checkIn) => checkIn.id),
        dates: targetDateKeys,
        nearby,
        newRewards,
        longTermRewardTriggered: madeUp.streak.rewardTriggered,
        longTermRewardAmount: madeUp.streak.rewardAmount,
      }
    }, MAKEUP_TRANSACTION_OPTIONS)
    // 后台补签可能一次性补齐多天，逐条触发勋章事件评估（重新满足→自动重新
    // 授予，持续资格复核随事件评估一并执行）。
    for (const checkInId of result.checkInIds) triggerBadgeEvaluation(userId, 'CHECKIN_CREATED', `makeup:${checkInId}`)
    return NextResponse.json(result, { status: 201 })
  } catch (error) {
    if (error instanceof CheckInMakeupError) return NextResponse.json({ message: error.message, code: error.code }, { status: error.status })
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ message: '该日期已经挂号', code: 'ALREADY_CHECKED_IN' }, { status: 409 })
    }
    console.error('[admin.checkin.makeup]', error)
    return NextResponse.json({ message: '管理员补签失败，请稍后重试' }, { status: 500 })
  }
}
