import type { Prisma } from '@prisma/client'

export const PRESCRIPTION_AMOUNT_BADGE_RULE = 'PRESCRIPTION_AMOUNT_DRAW_COUNT' as const
export type PrescriptionAmountBadgeConfig = {
  amount: number
  includeHistory: boolean
  startsAt: Date | null
}

export function readPrescriptionAmountBadgeConfig(input: unknown): PrescriptionAmountBadgeConfig | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const config = input as Record<string, unknown>
  const amount = config.amount
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > 2_147_483_647) return null
  if (config.includeHistory !== undefined && typeof config.includeHistory !== 'boolean') return null
  if (config.includeHistory !== false) return { amount, includeHistory: true, startsAt: null }
  if (typeof config.startsAt !== 'string') return null
  const startsAt = new Date(config.startsAt)
  if (!Number.isFinite(startsAt.getTime())) return null
  return { amount, includeHistory: false, startsAt }
}

/** Count only the authoritative draw joined to its unique, actual fee credit. */
export function prescriptionAmountDrawWhere(userId: string, config: PrescriptionAmountBadgeConfig): Prisma.EntertainmentDailyDrawWhereInput {
  return {
    userId,
    points: config.amount,
    ...(config.startsAt ? { createdAt: { gte: config.startsAt } } : {}),
    PointLog: { is: { userId, action: 'ENTERTAINMENT_DAILY_DRAW', points: config.amount } },
  }
}

export function prescriptionAmountMetricKey(input: unknown) {
  const config = readPrescriptionAmountBadgeConfig(input)
  return config ? `${PRESCRIPTION_AMOUNT_BADGE_RULE}:${config.amount}:${config.startsAt?.toISOString() || 'all'}` : `${PRESCRIPTION_AMOUNT_BADGE_RULE}:invalid`
}
