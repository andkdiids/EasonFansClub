import type { Prisma } from '@prisma/client'

const passwordInvalidatingActions = [
  'PASSWORD_RESET_SUCCEEDED',
  'PASSWORD_RESET_WITH_SECURITY_QUESTION',
  'PASSWORD_CHANGED_WITH_CURRENT_PASSWORD',
  'PASSWORD_RESET_BY_ADMIN',
] as const

export async function hasPasswordInvalidation(
  db: Pick<Prisma.TransactionClient, 'accountSecurityLog'>,
  userId: string,
  issuedAt: number,
  inclusive = false,
) {
  const boundary = new Date(issuedAt)
  const invalidation = await db.accountSecurityLog.findFirst({
    where: {
      userId,
      action: { in: [...passwordInvalidatingActions] },
      createdAt: inclusive ? { gte: boundary } : { gt: boundary },
    },
    select: { id: true },
  })
  return Boolean(invalidation)
}
