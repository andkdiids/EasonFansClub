import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { AdminMutationError, assertAdminMutationTarget, isAdminVersion, lockAdminMutationUsers, nextAdminVersion } from '@/lib/admin-permission-mutations'
import { invalidateAdminPermissionCache } from '@/lib/admin-permissions'
import { invalidateCurrentUserCache } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'
import { USER_REWARD_PERMISSION } from '@/lib/user-reward-constants'

type RouteContext = { params: Promise<{ userId: string }> }

export async function DELETE(request: Request, context: RouteContext) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireAdmin('admin_manage', request)
  if (!guard.user) return guard.response
  const currentUser = guard.user
  const limited = await enforceApiRateLimit(request, currentUser.id, {
    ip: { limit: 60, windowSeconds: 60 * 60 },
    user: { limit: 30, windowSeconds: 60 * 60 },
    endpoint: '/api/admin/admins',
  }, '管理员权限操作过于频繁，请稍后再试')
  if (limited) return limited

  const { userId } = await context.params
  if (userId === currentUser.id) return NextResponse.json({ message: '不能移除自己的管理员身份' }, { status: 403 })
  const expectedVersion = new URL(request.url).searchParams.get('expectedVersion')
  if (expectedVersion !== null && !isAdminVersion(expectedVersion)) return NextResponse.json({ message:'权限版本无效，请刷新' }, { status:400 })
  try {
    await prisma.$transaction(async tx => {
      const { actor, byId } = await lockAdminMutationUsers(tx, currentUser.id, [userId])
      const target = byId.get(userId)
      assertAdminMutationTarget(actor, target, true, false)
      if (expectedVersion !== null && target.updatedAt.toISOString() !== expectedVersion) throw new AdminMutationError('管理员状态已更新，请刷新后重试',409)
      if (actor.role !== 'SUPER_ADMIN' && target.AdminPermission.some(row => row.permissionKey === USER_REWARD_PERMISSION)) {
        throw new AdminMutationError('不能移除超出自身权限范围的管理员',403)
      }
      const changed = await tx.user.updateMany({
        where: { id: target.id, updatedAt: target.updatedAt, role:'ADMIN',status:'ACTIVE',isDeleted:false },
        data: { role:'USER', canPlayFullMusic:false, updatedAt:nextAdminVersion(target.updatedAt) },
      })
      if (changed.count !== 1) throw new AdminMutationError('管理员状态已更新，请刷新后重试',409)
      await tx.adminPermission.deleteMany({ where:{ userId: target.id } })
      await tx.adminAction.create({ data: {
        adminId: currentUser.id, targetUserId: target.id, action:'UPDATE_USER_ROLE', reason:'取消管理员身份', metadata:{role:'USER'},
      } })
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    invalidateAdminPermissionCache(userId)
    invalidateCurrentUserCache(userId)
    return NextResponse.json({ message:'管理员身份已取消' })
  } catch (error) {
    if (error instanceof AdminMutationError) return NextResponse.json({ message: error.message }, { status: error.status })
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') return NextResponse.json({ message:'管理员状态已更新，请刷新后重试' }, { status: 409 })
    throw error
  }
}
