import type { Prisma } from '@prisma/client'
import { getShanghaiDayRange } from '@/lib/checkin'
import { awardRegistrationFee } from './registration-fee'
import { canServiceExistingShunPack } from './shun-pack-service-attestation'

type RegistrationFeeBalanceAdjustmentInput = {
  userId: string
  targetPoints: number
  reason: string
  now?: Date
  businessKey?: string
}

export async function adjustRegistrationFeeBalance(
  tx: Prisma.TransactionClient,
  input: RegistrationFeeBalanceAdjustmentInput,
) {
  if (!Number.isSafeInteger(input.targetPoints) || input.targetPoints < 0) {
    throw new RangeError('REGISTRATION_FEE_BALANCE_MUST_BE_NON_NEGATIVE_INTEGER')
  }

  const now = input.now || new Date()
  const { dateKey } = getShanghaiDayRange(now)
  await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${input.userId} FOR UPDATE`
  const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { points: true } })
  // Replacing a balance is ambiguous while some of the user's points are held.
  // Ordinary debit/credit deltas continue to work against spendable points.
  if (canServiceExistingShunPack() && await tx.shunExclusiveChallenge.count({ where: {
    status: 'WAITING', OR: [{ actorId: input.userId }, { targetId: input.userId }],
  } })) throw new Error('SHUN_ESCROW_PENDING')
  const difference = input.targetPoints - user.points

  if (!difference) return { awardedAmount: 0, totalPoints: user.points, duplicate: false, dateKey }
  if (difference > 0) {
    return awardRegistrationFee(tx, {
      userId: input.userId,
      requestedAmount: difference,
      action: 'ADMIN_ADJUST',
      reason: input.reason,
      businessKey: input.businessKey,
      now,
    })
  }

  if (input.businessKey) {
    const existing = await tx.pointLog.findUnique({ where: { businessKey: input.businessKey }, select: { id: true } })
    if (existing) return { awardedAmount: 0, totalPoints: user.points, duplicate: true, dateKey }
  }

  const updatedUser = await tx.user.update({
    where: { id: input.userId },
    data: { points: { decrement: Math.abs(difference) } },
    select: { points: true },
  })
  await tx.pointLog.create({
    data: {
      userId: input.userId,
      action: 'ADMIN_ADJUST',
      points: difference,
      before: user.points,
      after: updatedUser.points,
      reason: input.reason,
      businessKey: input.businessKey,
      dateKey,
      createdAt: now,
    },
  })

  return { awardedAmount: difference, totalPoints: updatedUser.points, duplicate: false, dateKey }
}
