import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { emitRealtime } from '@/lib/realtime'
import { invalidateCurrentUserCache } from '@/lib/auth'
import { enforceApiRateLimit, requireAdmin } from '@/lib/security'
import { grantUserRewardBatch, USER_REWARD_PERMISSION, UserRewardError } from '@/lib/user-rewards'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function POST(request: Request) {
  const guard = await requireAdmin(USER_REWARD_PERMISSION)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/admin/user-rewards/batch:POST',
    ip: { limit: 12, windowSeconds: 60 },
    user: { limit: 4, windowSeconds: 60 },
  })
  if (limited) return limited
  const body = await request.json().catch(() => null)
  // The authority is always the server session. The expected id is just a
  // stale-page/account-switch fence, never a way to choose an operator.
  if (body?.expectedOperatorId !== guard.user.id) {
    return NextResponse.json({ code: 'OPERATOR_CHANGED', message: '当前管理账号已改变，请重新确认奖励名单' }, { status: 409, headers })
  }
  try {
    const results = await grantUserRewardBatch({
      batchId: body.batchId, userIds: body.userIds, operatorId: guard.user.id,
      experienceAmount: body.experienceAmount, registrationFeeAmount: body.registrationFeeAmount, reason: body.reason,
    })
    for (const row of results) {
      invalidateCurrentUserCache(row.user.id)
      if (!row.duplicate) emitRealtime(row.user.id, 'notification')
    }
    return NextResponse.json({
      ok: true, batchId: body.batchId, count: results.length,
      duplicate: results.every(row => row.duplicate),
      message: '奖励发放成功',
      rewards: results.map(({ reward, duplicate }) => ({
        rewardId: reward.id, userId: reward.userId, transactionId: reward.transactionId,
        experienceAmount: reward.experienceAmount, registrationFeeAmount: reward.registrationFeeAmount, duplicate,
      })),
    }, { headers })
  } catch (error) {
    if (error instanceof UserRewardError) {
      const status = error.code === 'USER_NOT_FOUND' ? 404 : error.code === 'IDEMPOTENCY_CONFLICT' ? 409 : 400
      return NextResponse.json({ message: error.message, code: error.code }, { status, headers })
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034','P2028','P2024','P2002'].includes(error.code)) {
      return NextResponse.json({ code: 'BATCH_CONFIRMATION_REQUIRED', message: '结果暂未确认，请使用原批次重试，避免重复发放' }, { status: 503, headers })
    }
    throw error
  }
}
