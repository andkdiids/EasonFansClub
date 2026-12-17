import PacketAdmin from './PacketAdmin'
import { combinedDraftsEnabled } from '@/lib/redemption-packet-combined-plan'
import { requireAdminPage } from '@/components/AdminAccess'
import { prisma } from '@/lib/prisma'
import { officialFrameOfferSchema } from '@/lib/official-frame-offer'
import { RedemptionCodeAdminManager } from './RedemptionCodeAdminManager'

export const dynamic = 'force-dynamic'

export default async function AdminRedemptionCodesPage() {
  await requireAdminPage('/admin/redemption-codes', 'redemption_code_manage')
  const configured = await prisma.avatarFrame.findMany({
    where: { status: 'ACTIVE', MarketProduct: null },
    select: { id: true, name: true, officialOffer: true },
    orderBy: { name: 'asc' },
  })
  const frames = configured.flatMap(({ id, name, officialOffer }) => {
    const offer = officialFrameOfferSchema.safeParse(officialOffer)
    return offer.success && offer.data.enabled && offer.data.mode === 'REDEMPTION_CODE' ? [{ id, name }] : []
  })
  const badges=await prisma.badge.findMany({where:{isActive:true,isEnabled:true},select:{id:true,name:true},orderBy:{name:'asc'}})
  return (
    <main className="mx-auto min-w-0 max-w-7xl space-y-5 px-4 py-6 sm:px-5 sm:py-9">
      <section className="border border-sky-100 bg-white/90 p-6 shadow-sm sm:p-8">
        <p className="text-sm font-black tracking-[0.18em] text-brand-700">管理后台</p>
        <h1 className="mt-2 text-3xl font-black text-brand-950 sm:text-4xl">兑换码管理</h1>
        <p className="mt-3 max-w-3xl text-sm font-bold leading-7 text-slate-600">创建活动、批量生成兑换码、导出 Excel 并查看兑换记录。已生成兑换码的奖品在生成时固定，不会随活动后续编辑而变化。</p>
      </section>
      <details className="rounded-xl border p-3"><summary className="cursor-pointer font-bold">创建或管理口令红包</summary><PacketAdmin frames={frames} badges={badges} combinedEnabled={combinedDraftsEnabled()}/></details>
      <RedemptionCodeAdminManager frames={frames} />
    </main>
  )
}
