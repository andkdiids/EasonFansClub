import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { allAdminPermissionKeys, invalidateAdminPermissionCache, type AdminPermissionKey } from '@/lib/admin-permissions'
import { AdminMutationError, assertAdminMutationTarget, isAdminVersion, lockAdminMutationUsers, nextAdminVersion } from '@/lib/admin-permission-mutations'
import { invalidateCurrentUserCache } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { USER_REWARD_PERMISSION } from '@/lib/user-reward-constants'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'
const MAX_CHANGES = 50

type Change = { userId: string; expectedEnabled: boolean; expectedVersion: string; enabled: boolean }
type BulkInput = { permissionKey: AdminPermissionKey; changes: Change[] }

function parseInput(value: unknown): BulkInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  if (Object.keys(input).some(key => key !== 'permissionKey' && key !== 'changes')) return null
  const key = input.permissionKey
  if (typeof key !== 'string' || !allAdminPermissionKeys.some(permission => permission === key)) return null
  if (!Array.isArray(input.changes) || !input.changes.length || input.changes.length > MAX_CHANGES) return null
  const changes: Change[] = []
  const ids = new Set<string>()
  for (const item of input.changes) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(field => !['userId','expectedEnabled','expectedVersion','enabled'].includes(field))) return null
    const { userId, expectedEnabled, expectedVersion, enabled } = item
    if (typeof userId !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(userId) || ids.has(userId) ||
      typeof expectedEnabled !== 'boolean' || typeof enabled !== 'boolean' || expectedEnabled === enabled || !isAdminVersion(expectedVersion)) return null
    ids.add(userId)
    changes.push({ userId, expectedEnabled, expectedVersion, enabled })
  }
  return { permissionKey: key as AdminPermissionKey, changes: changes.sort((a,b)=>a.userId.localeCompare(b.userId)) }
}

export async function PATCH(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireAdmin('admin_manage', request)
  if (!guard.user) return guard.response
  const actorId = guard.user.id
  const limited = await enforceApiRateLimit(request, actorId, {
    ip: { limit: 60, windowSeconds: 3600 }, user: { limit: 30, windowSeconds: 3600 },
    endpoint: '/api/admin/admins',
  }, '管理员权限操作过于频繁，请稍后再试')
  if (limited) return limited
  if (Number(request.headers.get('content-length') || 0) > 32_768) return NextResponse.json({ message: '变更内容过长' }, { status: 413 })
  const raw = await request.text().catch(() => '')
  if (raw.length > 32_768) return NextResponse.json({ message: '变更内容过长' }, { status: 413 })
  let parsed: BulkInput | null = null
  try { parsed = parseInput(JSON.parse(raw)) } catch { /* malformed body */ }
  if (!parsed) return NextResponse.json({ message: '权限或变更数据无效' }, { status: 400 })
  const { permissionKey, changes } = parsed
  const batchId = randomUUID()
  try {
    const updated = await prisma.$transaction(async tx => {
      const { actor, byId } = await lockAdminMutationUsers(tx, actorId, changes.map(change => change.userId))
      if (actor.role !== 'SUPER_ADMIN' && (permissionKey === USER_REWARD_PERMISSION || !actor.AdminPermission.some(row => row.permissionKey === permissionKey))) {
        throw new AdminMutationError('不能修改超出自身权限范围的管理员设置',403)
      }
      // Validate the ENTIRE submitted delta before any mutation, including
      // hidden/filtered members. No role, unrelated permission or music field is changed.
      for (const change of changes) {
        const target = byId.get(change.userId)
        assertAdminMutationTarget(actor, target, true)
        const actual = target.AdminPermission.some(row => row.permissionKey === permissionKey)
        if (target.updatedAt.toISOString() !== change.expectedVersion || actual !== change.expectedEnabled) {
          throw new AdminMutationError('管理员权限已更新，请刷新并重新确认变更',409)
        }
      }
      const results: Array<{ userId: string; version: string; enabled: boolean }> = []
      for (const change of changes) {
        const target = byId.get(change.userId)!
        const version = nextAdminVersion(target.updatedAt)
        const changed = await tx.user.updateMany({
          where: { id: target.id, updatedAt: target.updatedAt, role: 'ADMIN', status: 'ACTIVE', isDeleted: false },
          data: { updatedAt: version },
        })
        if (changed.count !== 1) throw new AdminMutationError('管理员权限已更新，请刷新并重新确认变更',409)
        if (change.enabled) await tx.adminPermission.upsert({
          where: { userId_permissionKey: { userId: target.id, permissionKey } },
          create: { userId: target.id, permissionKey, enabled: true }, update: { enabled: true },
        })
        else await tx.adminPermission.deleteMany({ where: { userId: target.id, permissionKey, enabled: true } })
        await tx.adminAction.create({ data: {
          adminId: actorId, targetUserId: target.id, action: 'UPDATE_USER_ROLE', reason: change.enabled ? '批量授予管理员功能权限' : '批量撤销管理员功能权限',
          metadata: { role: 'ADMIN', permissionKey, before: change.expectedEnabled, after: change.enabled, batchId },
        } })
        results.push({ userId: target.id, version: version.toISOString(), enabled: change.enabled })
      }
      return results
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20_000 })
    for (const row of updated) {
      invalidateCurrentUserCache(row.userId)
      invalidateAdminPermissionCache(row.userId)
    }
    return NextResponse.json({ message: '功能权限已保存', updated }, { headers: { 'Cache-Control':'private, no-store' } })
  } catch (error) {
    if (error instanceof AdminMutationError) return NextResponse.json({ message: error.message }, { status: error.status })
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') return NextResponse.json({ message: '权限操作冲突，请刷新并重新确认变更' }, { status: 409 })
    console.error('admin bulk permission mutation failed', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ message:'功能权限保存失败，未确认变更，请刷新核对后重试' }, { status:500 })
  }
}
