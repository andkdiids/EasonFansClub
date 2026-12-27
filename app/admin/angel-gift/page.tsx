import Link from 'next/link'
import styles from './angelGiftAdmin.module.css'
import { requireAdminPage } from '@/components/AdminAccess'
import { AngelGiftAdminManager, type AngelGiftCampaignSummary } from './AngelGiftAdminManager'
import { getAdminPharmacyCampaigns } from '@/lib/pharmacy'

export const dynamic = 'force-dynamic'

export default async function AdminAngelGiftPage() {
  await requireAdminPage('/admin/angel-gift', 'angel_gift_manage')
  const campaigns = await getAdminPharmacyCampaigns()
  const initialCampaigns: AngelGiftCampaignSummary[] = campaigns.map((campaign) => ({
    id: campaign.id,
    title: campaign.title,
    subtitle: campaign.subtitle,
    status: campaign.status,
    displayStatus: campaign.displayStatus,
    startsAt: campaign.startsAt?.toISOString() || null,
    endsAt: campaign.endsAt?.toISOString() || null,
    drawCost: campaign.drawCost,
    duplicateRecycleEnabled: campaign.duplicateRecycleEnabled,
    duplicateRecycleRequired: campaign.duplicateRecycleRequired,
    duplicateRecycleReward: campaign.duplicateRecycleReward,
    probabilityPublic: campaign.probabilityPublic,
    dailyDrawLimit: campaign.dailyDrawLimit,
    totalDrawLimit: campaign.totalDrawLimit,
    pityEnabled: campaign.pityEnabled,
    pityThreshold: campaign.pityThreshold,
    pityIncludeHidden: campaign.pityIncludeHidden,
    prizeCount: campaign._count.PharmacyPrize,
    drawCount: campaign._count.PharmacyDraw,
    participantCount: campaign.participantCount,
    drawCostTotal: campaign.drawCostTotal,
    seriesBadgeCount: campaign.seriesBadgeCount,
    seriesNormalCount: campaign.seriesNormalCount,
    seriesHiddenCount: campaign.seriesHiddenCount,
    collectionRewardBadgeName: campaign.collectionRewardBadgeName,
    createdAt: campaign.createdAt.toISOString(),
    updatedAt: campaign.updatedAt.toISOString(),
  }))
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <p className="text-xs font-black uppercase tracking-[0.18em] text-amber-700 dark:text-amber-300">后台管理 / E院药房</p>
        <h1 className={styles.pageTitle}>天使的礼物</h1>
        {process.env.ANGEL_GIFT_RANKING_READ_ENABLED==='1'?<Link className="admin-secondary-button" href="/admin/angel-gift/ranking">數據統計</Link>:null}
        <p className="mt-3 max-w-3xl text-sm font-bold leading-7 text-slate-600 dark:text-slate-300">管理活动设置、奖池和开奖记录。</p>
      </header>
      <AngelGiftAdminManager initialCampaigns={initialCampaigns} />
    </main>
  )
}
