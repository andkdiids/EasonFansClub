import { requireAdminPage } from '@/components/AdminAccess'
import { BadgeAdminManager, type AdminBadge } from './BadgeAdminManager'
import { listBadgesForAdmin } from '@/lib/badge-service'
import { toPublicMediaUrl } from '@/lib/media-url'
import { getBadgeAvailability, getBadgeOwnershipStats } from '@/lib/badge-phase2'
import Link from 'next/link'
import { BirthdayHistoryBackfill } from './BirthdayHistoryBackfill'

export const dynamic = 'force-dynamic'

export default async function AdminBadgesPage() {
  const administrator = await requireAdminPage('/admin/badges', 'achievement_manage')
  const badges = await listBadgesForAdmin()
  const ownershipStats = await getBadgeOwnershipStats(badges.map((badge) => badge.id))
  const initialBadges: AdminBadge[] = badges.map((badge) => ({
    id: badge.id,
    name: badge.name,
    code: badge.code,
    slug: badge.slug,
    description: badge.description,
    acquisitionDescription: badge.acquisitionDescription,
    resolvedAcquisitionDescription: badge.resolvedAcquisitionDescription,
    acquisitionDescriptionCustomized: badge.acquisitionDescriptionCustomized,
    rule: badge.BadgeRule ? {
      id: badge.BadgeRule.id,
      ruleType: badge.BadgeRule.ruleType,
      operator: badge.BadgeRule.operator,
      threshold: badge.BadgeRule.threshold,
      secondaryThreshold: badge.BadgeRule.secondaryThreshold,
      configJson: badge.BadgeRule.configJson,
      isEnabled: badge.BadgeRule.isEnabled,
      retentionPolicy: badge.BadgeRule.retentionPolicy,
      sustainedQualification: badge.BadgeRule.sustainedQualification,
      inactiveAfterDays: badge.BadgeRule.inactiveAfterDays,
      revokeAfterDays: badge.BadgeRule.revokeAfterDays,
    } : null,
    iconUrl: toPublicMediaUrl(badge.iconUrl),
    category: badge.category,
    visibility: badge.visibility,
    rarity: badge.rarity,
    grantType: badge.grantType,
    salonAssignable: badge.salonAssignable,
    validityType: badge.validityType,
    validityDays: badge.validityDays,
    isWearable: badge.isWearable,
    isEnabled: badge.isEnabled && badge.isActive,
    effectType: badge.effectType,
    nicknameEffect: badge.nicknameEffect,
    nicknameColor: badge.nicknameColor,
    nicknameGradientStart: badge.nicknameGradientStart,
    nicknameGradientEnd: badge.nicknameGradientEnd,
    sortOrder: badge.sortOrder,
    historyCount: badge._count.UserBadge,
    ownerCount: ownershipStats.get(badge.id)?.ownerCount ?? badge._count.UserBadge,
    ownershipStats: ownershipStats.get(badge.id) || null,
    announceOnGrant: badge.announceOnGrant,
    countsTowardSeriesCompletion: badge.countsTowardSeriesCompletion,
    seriesId: badge.seriesId,
    series: badge.Series ? { ...badge.Series } : null,
    tierGroupCode: badge.tierGroupCode,
    tierLevel: badge.tierLevel,
    availableFrom: badge.availableFrom?.toISOString() || null,
    availableUntil: badge.availableUntil?.toISOString() || null,
    availabilityStatus: getBadgeAvailability(badge),
    createdAt: badge.createdAt.toISOString(),
  }))
  return (
    <main className="mx-auto max-w-[110rem] space-y-4 px-3 py-4 sm:px-5 sm:py-5">
      <header className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:p-5">
        <h1 className="text-2xl font-bold text-slate-950 dark:text-slate-100">E院勋章管理</h1>
        <p className="mt-3 max-w-3xl text-sm font-bold leading-7 text-slate-600">维护勋章图鉴、PNG 资源、可见性、昵称闪光、发放记录和佩戴规则。昵称闪光只在经过昵称时显示，不会改变原本颜色。已有用户获得的勋章不会被硬删除。</p>
        <Link href="/admin/badges/analytics" className="mt-4 inline-flex rounded-full bg-sky-50 px-4 py-2 text-xs font-black text-brand-700">查看勋章数据看板</Link>
      </header>
      <BadgeAdminManager key={administrator.id} adminKey={administrator.id} initialBadges={initialBadges}
        gifArtworkEnabled={process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED === '1'} ruleTools={<BirthdayHistoryBackfill />} />
    </main>
  )
}
