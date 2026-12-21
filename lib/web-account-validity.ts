import type { Prisma } from '@prisma/client'
import { hasPasswordInvalidation } from './auth-password-invalidation'
import { isCompleteActiveUser } from './users'

export async function isCurrentWebAccountProof(
  tx: Prisma.TransactionClient,
  authentication: { userId: string; authenticatedAt: Date },
) {
  const time = authentication.authenticatedAt.getTime()
  if (!Number.isFinite(time) || time > Date.now()) return false
  const account = await tx.user.findUnique({
    where: { id: authentication.userId },
    select: { uid: true, status: true, isDeleted: true, Profile: { select: { userId: true } } },
  })
  return Boolean(account && isCompleteActiveUser(account) && !(await hasPasswordInvalidation(tx, authentication.userId, time, true)))
}
