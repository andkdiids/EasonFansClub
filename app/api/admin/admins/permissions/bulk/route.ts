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
const MAX_BODY_BYTES = 262_144
type PermissionDelta = { permissionKey: AdminPermissionKey; expectedEnabled: boolean; enabled: boolean }
type TargetChange = { userId: string; expectedVersion: string; permissions: PermissionDelta[] }
type BulkInput = { legacy: boolean; changes: TargetChange[] }
function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function exactFields(row: Record<string, unknown>, fields: readonly string[]) {
  return Object.keys(row).length === fields.length && Object.keys(row).every(field => fields.includes(field))
}
function parseDelta(value: unknown): PermissionDelta | null {
  if (!isRecord(value) || !exactFields(value, ['permissionKey','expectedEnabled','enabled'])) return null
  const { permissionKey, expectedEnabled, enabled } = value
  if (typeof permissionKey !== 'string' || !allAdminPermissionKeys.some(key => key === permissionKey) ||
    typeof expectedEnabled !== 'boolean' || typeof enabled !== 'boolean' || expectedEnabled === enabled) return null
  return { permissionKey: permissionKey as AdminPermissionKey, expectedEnabled, enabled }
}
function parseInput(value: unknown): BulkInput | null {
  if (!isRecord(value)) return null
  const legacy = Object.prototype.hasOwnProperty.call(value, 'permissionKey')
  if (!exactFields(value, legacy ? ['permissionKey','changes'] : ['changes']) || !Array.isArray(value.changes) ||
    !value.changes.length || value.changes.length > MAX_CHANGES) return null
  const changes: TargetChange[] = []
  const ids = new Set<string>()
  for (const item of value.changes) {
    if (!isRecord(item) || !exactFields(item, legacy ? ['userId','expectedEnabled','expectedVersion','enabled'] : ['userId','expectedVersion','permissions'])) return null
    const { userId, expectedVersion } = item
    if (typeof userId !== 'string' || !/^[A-Za-z0-9_-]{1,191}$/.test(userId) || ids.has(userId) || !isAdminVersion(expectedVersion)) return null
    const raw = legacy ? [{ permissionKey:value.permissionKey, expectedEnabled:item.expectedEnabled, enabled:item.enabled }] : item.permissions
    if (!Array.isArray(raw) || !raw.length || raw.length > allAdminPermissionKeys.length) return null
    const keys = new Set<AdminPermissionKey>()
    const permissions: PermissionDelta[] = []
    for (const candidate of raw) {
      const delta = parseDelta(candidate)
      if (!delta || keys.has(delta.permissionKey)) return null
      keys.add(delta.permissionKey)
      permissions.push(delta)
    }
    ids.add(userId)
    changes.push({ userId, expectedVersion, permissions:permissions.sort((a,b)=>a.permissionKey.localeCompare(b.permissionKey)) })
  }
  return { legacy, changes:changes.sort((a,b)=>a.userId.localeCompare(b.userId)) }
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
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY_BYTES) return NextResponse.json({ message: '变更内容过长' }, { status: 413 })
  const reader = request.body?.getReader()
  if (!reader) return NextResponse.json({ message:'权限或变更数据无效' }, { status:400 })
  let size = 0
  const chunks:Uint8Array[] = []
  try {
    for (;;) {
      const {done,value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(()=>{})
        return NextResponse.json({ message:'变更内容过长' }, { status:413 })
      }
      chunks.push(value)
    }
  } catch {
    return NextResponse.json({ message:'权限或变更数据无效' }, { status:400 })
  } finally { reader.releaseLock() }
  let parsed: BulkInput | null = null
  try { parsed = parseInput(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch { /* malformed body */ }
  if (!parsed) return NextResponse.json({ message: '权限或变更数据无效' }, { status: 400 })
  const { legacy, changes } = parsed
  const batchId = randomUUID()
  try {
    const updated = await prisma.$transaction(async tx => {
      const { actor, byId } = await lockAdminMutationUsers(tx, actorId, changes.map(change => change.userId))
      const actorKeys = new Set(actor.AdminPermission.map(row=>row.permissionKey))
      if (actor.role !== 'SUPER_ADMIN' && changes.some(change=>change.permissions.some(permission=>permission.permissionKey === USER_REWARD_PERMISSION || !actorKeys.has(permission.permissionKey)))) {
        throw new AdminMutationError('不能修改超出自身权限范围的管理员设置',403)
      }
      for (const change of changes) {
        const target = byId.get(change.userId)
        assertAdminMutationTarget(actor, target, true)
        if (target.updatedAt.toISOString() !== change.expectedVersion) throw new AdminMutationError('管理员权限已更新，请刷新并重新确认变更',409)
        const actualKeys = new Set(target.AdminPermission.map(row=>row.permissionKey))
        for (const permission of change.permissions) {
          if (actualKeys.has(permission.permissionKey) !== permission.expectedEnabled) {
            throw new AdminMutationError('管理员权限已更新，请刷新并重新确认变更',409)
          }
        }
      }
      // All validation completes before any write; one immutable version per target.
      const results: Array<{ userId: string; version: string; permissions: {permissionKey: AdminPermissionKey; enabled: boolean}[] }> = []
      for (const change of changes) {
        const target = byId.get(change.userId)!
        const version = nextAdminVersion(target.updatedAt)
        const changed = await tx.user.updateMany({
          where: { id: target.id, updatedAt: target.updatedAt, role: 'ADMIN', status: 'ACTIVE', isDeleted: false },
          data: { updatedAt: version },
        })
        if (changed.count !== 1) throw new AdminMutationError('管理员权限已更新，请刷新并重新确认变更',409)
        // Group writes so 50 targets x 41 features do not create thousands of separate SQL calls.
        const granted = change.permissions.filter(permission=>permission.enabled).map(permission=>permission.permissionKey)
        const revoked = change.permissions.filter(permission=>!permission.enabled).map(permission=>permission.permissionKey)
        if (granted.length) {
          await tx.adminPermission.createMany({
            data: granted.map(permissionKey=>({userId:target.id, permissionKey, enabled:true})), skipDuplicates:true,
          })
          await tx.adminPermission.updateMany({where:{userId:target.id,permissionKey:{in:granted},enabled:false},data:{enabled:true}})
        }
        if (revoked.length) await tx.adminPermission.deleteMany({where:{userId:target.id,permissionKey:{in:revoked},enabled:true}})
        await tx.adminAction.createMany({data:change.permissions.map(permission=>({
          adminId: actorId, targetUserId: target.id, action:'UPDATE_USER_ROLE' as const,
          reason: permission.enabled ? '批量授予管理员功能权限' : '批量撤销管理员功能权限',
          metadata:{role:'ADMIN',permissionKey:permission.permissionKey,before:permission.expectedEnabled,after:permission.enabled,batchId},
        }))})
        results.push({userId:target.id,version:version.toISOString(),permissions:change.permissions.map(({permissionKey,enabled})=>({permissionKey,enabled}))})
      }
      return results
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 20_000 })
    for (const row of updated) {
      invalidateCurrentUserCache(row.userId)
      invalidateAdminPermissionCache(row.userId)
    }
    return NextResponse.json({
      message:'功能权限已保存',
      updated:legacy ? updated.map(row=>({userId:row.userId,version:row.version,enabled:row.permissions[0].enabled})) : updated,
    }, { headers: { 'Cache-Control':'private, no-store' } })
  } catch (error) {
    if (error instanceof AdminMutationError) return NextResponse.json({ message: error.message }, { status: error.status })
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') return NextResponse.json({ message: '权限操作冲突，请刷新并重新确认变更' }, { status: 409 })
    console.error('admin bulk permission mutation failed', error instanceof Error ? error.name : 'unknown')
    return NextResponse.json({ message:'功能权限保存失败，未确认变更，请刷新核对后重试' }, { status:500 })
  }
}
