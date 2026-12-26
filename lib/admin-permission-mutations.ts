import { Prisma } from '@prisma/client'

export class AdminMutationError extends Error {
  constructor(message: string, readonly status: number) { super(message) }
}

const userSelect = {
  id: true, uid: true, role: true, status: true, isDeleted: true, updatedAt: true, canPlayFullMusic: true,
  Profile: { select: { userId: true } },
  AdminPermission: { where: { enabled: true }, select: { permissionKey: true } },
} satisfies Prisma.UserSelect
type LockedUser = Prisma.UserGetPayload<{ select: typeof userSelect }>

/** Every administrator mutation locks users before reading role or permissions.
 * Match the User -> AdminPermission lock order of the legacy CAS path. */
export async function lockAdminMutationUsers(tx: Prisma.TransactionClient, actorId: string, targetIds: readonly string[]) {
  const ids = [...new Set([actorId, ...targetIds])].sort()
  await tx.$queryRaw(Prisma.sql`SELECT \`id\` FROM \`User\` WHERE \`id\` IN (${Prisma.join(ids)}) ORDER BY \`id\` FOR UPDATE`)
  const rows = await tx.user.findMany({ where: { id: { in: ids } }, select: userSelect })
  const byId = new Map(rows.map(row => [row.id, row]))
  const actor = byId.get(actorId)
  if (!actor || actor.isDeleted || actor.status !== 'ACTIVE' || (actor.role !== 'SUPER_ADMIN' && (actor.role !== 'ADMIN' || !actor.AdminPermission.some(row => row.permissionKey === 'admin_manage')))) {
    throw new AdminMutationError('当前账号没有管理员管理权限', 403)
  }
  return { actor, byId }
}

export function assertAdminMutationTarget(actor: LockedUser, target: LockedUser | undefined, requireExistingAdmin: boolean, requireProfile = true): asserts target is LockedUser {
  if (!target || target.isDeleted || target.status !== 'ACTIVE' || (requireProfile && !target.Profile)) throw new AdminMutationError('用户不存在或状态不可用',404)
  if (target.id === actor.id) throw new AdminMutationError('不能修改自己的管理员权限',403)
  if (target.role === 'SUPER_ADMIN') throw new AdminMutationError('不能修改超级管理员权限',400)
  if (requireExistingAdmin && target.role !== 'ADMIN') throw new AdminMutationError('目标账号已不是管理员，请刷新',409)
  if (actor.role !== 'SUPER_ADMIN') {
    const own = new Set(actor.AdminPermission.map(row => row.permissionKey))
    if (target.AdminPermission.some(row => !own.has(row.permissionKey))) throw new AdminMutationError('不能修改超出自身权限范围的管理员设置',403)
  }
}

export function nextAdminVersion(updatedAt: Date) {
  return new Date(Math.max(Date.now(), updatedAt.getTime() + 1))
}

export function isAdminVersion(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 24) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString() === value
}
