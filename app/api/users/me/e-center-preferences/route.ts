import { NextResponse } from 'next/server'
import type { SessionUser } from '@/lib/auth'
import {
  getEcenterFeatureEditorState,
  validateEcenterShortcutPreferences,
} from '@/lib/ecenter-features'
import { prisma } from '@/lib/prisma'
import { rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'

export const dynamic = 'force-dynamic'

function serializeFeatures(features: Awaited<ReturnType<typeof getEcenterFeatureEditorState>>) {
  return features.map((feature) => ({
    featureKey: feature.featureKey,
    label: feature.label,
    href: feature.href,
    icon: feature.icon,
    title: feature.title,
    defaultSortOrder: feature.defaultSortOrder,
    defaultEnabled: feature.defaultEnabled,
    sortOrder: feature.sortOrder,
    isEnabled: feature.isEnabled,
    isManageable: feature.isManageable,
    showInCenter: feature.showInCenter,
    showInQuickNavigation: feature.showInQuickNavigation,
    showInDesktopSidebar: feature.showInDesktopSidebar,
    sidebarSection: feature.sidebarSection,
    mobile: feature.mobile,
    editable: feature.editable,
    hideable: feature.hideable,
    activePrefixes: feature.activePrefixes,
    hidden: feature.hidden,
    showsUnread: feature.showsUnread,
    requiresAdmin: feature.requiresAdmin,
  }))
}

// One bounded projection per visible directory, never expose a password, name or unclaimed prize.
async function centerFeatures(state: Awaited<ReturnType<typeof getEcenterFeatureEditorState>>, userId: string) {
  const features = serializeFeatures(state)
  if (!features.some(f => f.featureKey === 'PASSWORD_PACKET' && f.isEnabled && f.showInCenter && !f.hidden)) return features
  const now = new Date()
  try {
    const [row] = await prisma.$queryRaw<{ phase: number | bigint | null }[]>`
      SELECT MAX(CASE
        WHEN status = 'ACTIVE' AND startsAt <= ${now} AND endsAt > ${now} AND claimedSlots < totalSlots THEN 3
        WHEN status = 'ACTIVE' AND startsAt > ${now} AND endsAt > ${now} THEN 2
        ELSE 1 END) AS phase
      FROM RedemptionPacket p
      WHERE p.status IN ('ACTIVE','ENDED') AND
        (p.publicClaim = 1 OR EXISTS (SELECT 1 FROM RedemptionPacketEligibleUser e
          WHERE e.packetId = p.id AND e.userId = ${userId}))`
    const packetStatus = ['NONE','ENDED','SCHEDULED','ACTIVE'][Number(row.phase)]
    return features.map(f => f.featureKey === 'PASSWORD_PACKET' ? { ...f, packetStatus } : f)
  } catch {
    // A failed optional status read must not take down the whole directory.
    return features
  }
}

async function canAccessAdmin(user: SessionUser | null) {
  if (!user) return false
  return hasAdminPermission(user).catch(() => false)
}

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const state = await getEcenterFeatureEditorState(guard.user.id, await canAccessAdmin(guard.user))
  return NextResponse.json({ features: await centerFeatures(state, guard.user.id) }, {
    headers: { 'Cache-Control': 'no-store, max-age=0' },
  })
}

export async function PATCH(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return NextResponse.json({ message: 'E院中心个性化设置格式不正确' }, { status: 400 })

  const reset = body.reset === true
  const validation = validateEcenterShortcutPreferences(body.preferences)
  if (!reset && 'error' in validation) return NextResponse.json({ message: validation.error }, { status: 400 })

  try {
    await prisma.$transaction(async (tx) => {
      await tx.userCenterShortcutPreference.deleteMany({ where: { userId: guard.user!.id } })
      if (!reset && 'preferences' in validation && validation.preferences.length > 0) {
        await tx.userCenterShortcutPreference.createMany({
          data: validation.preferences.map((preference) => ({
            userId: guard.user!.id,
            itemKey: preference.itemKey,
            sortOrder: preference.sortOrder,
            hidden: preference.hidden,
          })),
        })
      }
    })

    const state = await getEcenterFeatureEditorState(guard.user.id, await canAccessAdmin(guard.user))
    return NextResponse.json({
      message: reset ? 'E院中心已恢复默认顺序' : 'E院中心设置已保存',
      features: await centerFeatures(state, guard.user.id),
    }, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error) {
    console.error('[user.ecenter-preferences.update]', error)
    return NextResponse.json({ message: 'E院中心设置暂时无法保存，请稍后重试' }, { status: 503 })
  }
}
