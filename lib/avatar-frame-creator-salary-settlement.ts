import { type PrismaClient } from '@prisma/client'
import { FrameMarketError, withFrameTransactionRetry } from './avatar-frame-market'
import { frameCreatorSalaryMonth, frameCreatorWeeklySalary } from './avatar-frame-creator-revenue-v2'
import { completedFrameRevenueWeek } from './avatar-frame-market-rules'
import { awardRegistrationFee } from './registration-fee'
import { upsertNotificationWithDb } from './notification-write'

/** Dormant settlement seam. Input must come from an immutable, server-owned eligibility snapshot. */
export async function settleFrameCreatorSalarySnapshot(input: {
  creatorId: string
  weekStart: Date
  activationWeekStart: Date
  eligibleProjectCount: number
  tiers?: readonly (readonly [number, number])[]
}, options: { db: PrismaClient; clock?: () => Date }) {
  const { db } = options
  const now = options.clock?.() ?? new Date()
  const weekStartMs = input.weekStart.getTime()
  const activationMs = input.activationWeekStart.getTime()
  if (!Number.isFinite(weekStartMs) || !Number.isFinite(activationMs) || !Number.isFinite(now.getTime())) {
    throw new FrameMarketError('INVALID_SALARY_PERIOD', 400)
  }
  const period = completedFrameRevenueWeek(new Date(weekStartMs + 7 * 86_400_000))
  const activation = completedFrameRevenueWeek(new Date(activationMs + 7 * 86_400_000))
  if (period.start.getTime() !== weekStartMs || activation.start.getTime() !== activationMs || weekStartMs < activationMs) {
    throw new FrameMarketError('INVALID_SALARY_PERIOD', 400)
  }
  if (now < period.dueAt) throw new FrameMarketError('SALARY_NOT_DUE')
  const month = frameCreatorSalaryMonth(period.end)
  return withFrameTransactionRetry(() => db.$transaction(async tx => {
    const users = await tx.$queryRaw<Array<{id: string}>>`SELECT id FROM User WHERE id=${input.creatorId} FOR UPDATE`
    if (!users.length) throw new FrameMarketError('USER_NOT_FOUND', 404)
    const where = { creatorId_weekStart: { creatorId: input.creatorId, weekStart: period.start } }
    const previous = await tx.frameCreatorWeeklySalary.findUnique({ where })
    if (previous) return { run: previous, duplicate: true }
    const creator = await tx.user.findUniqueOrThrow({ where: { id: input.creatorId }, select: { status: true, isDeleted: true } })
    if (creator.isDeleted || creator.status !== 'ACTIVE') throw new FrameMarketError('ACCOUNT_UNAVAILABLE', 403)
    let monthly = await tx.frameRevenueMonth.findUnique({ where: { creatorId_month: { creatorId: input.creatorId, month } } })
    if (!monthly) {
      const rule = await tx.frameMarketRule.findFirst({
        where: { effectiveAt: { lte: period.end }, capEffectiveMonth: { lte: month } },
        orderBy: [{ capEffectiveMonth: 'desc' }, { effectiveAt: 'desc' }, { version: 'desc' }],
      })
      if (!rule) throw new FrameMarketError('MONTHLY_RULE_MISSING', 503)
      monthly = await tx.frameRevenueMonth.create({ data: { creatorId: input.creatorId, month, capUnits: rule.monthlyCapUnits } })
    }
    const result = frameCreatorWeeklySalary(input.eligibleProjectCount, monthly.effectiveUnits, monthly.capUnits, input.tiers)
    const paidPoints = Number(result.effectivePoints)
    let run = await tx.frameCreatorWeeklySalary.create({ data: {
      creatorId: input.creatorId, monthId: monthly.id, weekStart: period.start, weekEnd: period.end,
      eligibleProjectCount: input.eligibleProjectCount, theoreticalPoints: Number(result.theoreticalPoints),
      paidPoints, excludedPoints: Number(result.excludedPoints), settledAt: now,
    } })
    if (paidPoints > 0) {
      const businessKey = 'avatar-frame-salary:' + run.id
      const credit = await awardRegistrationFee(tx, {
        userId: input.creatorId, requestedAmount: paidPoints, businessKey, now,
        action: 'AVATAR_FRAME_CREATOR_SETTLEMENT', reason: '贝多芬与我 · 创作者周底薪',
      })
      if (credit.duplicate || credit.awardedAmount !== paidPoints) throw new FrameMarketError('SALARY_LEDGER_RECONCILIATION_REQUIRED')
      const pointLog = await tx.pointLog.findUniqueOrThrow({ where: { businessKey }, select: { id: true } })
      run = await tx.frameCreatorWeeklySalary.update({ where: { id: run.id }, data: { pointLogId: pointLog.id } })
      await upsertNotificationWithDb(tx,{
        where:{recipientId_key:{recipientId:input.creatorId,key:businessKey}},
        create:{recipientId:input.creatorId,type:'SYSTEM',key:businessKey,
          title:'本周创作者底薪已到账',
          content:`你已累计通过审核${input.eligibleProjectCount}个头像框，本周获得${paidPoints}挂号费创作者底薪，感谢你的创作！`,
          link:'/studio/revenue'},
        update:{},
      },{operation:'avatar-frame.weekly-salary'})
    }
    await tx.frameRevenueMonth.update({
      where: { id: monthly.id },
      data: {
        effectiveUnits: { increment: result.effectiveUnits },
        theoreticalUnits: { increment: result.theoreticalPoints * BigInt(1000) },
        excludedUnits: { increment: result.excludedPoints * BigInt(1000) },
      },
    })
    return { run, duplicate: false }
  }, { timeout: 30_000, maxWait: 15_000 }))
}
