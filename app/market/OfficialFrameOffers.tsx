import gridStyles from './MarketProductGrid.module.css'
import { Prisma } from '@prisma/client'
import { FRAME_MARKET_CARD, FRAME_MARKET_PREVIEW, FrameMarketPreview } from '@/components/market/FrameMarketPreview'
import { prisma } from '@/lib/prisma'
import { toPublicInfo } from '@/lib/avatar-frame-service'
import { visibleSeriesOffers } from '@/lib/avatar-frame-series'
import { readOfficialFrameProgress } from '@/lib/official-frame-evidence'
import { frameOfferIsClaimable, officialFrameOfferSchema, type OfficialFrameCondition } from '@/lib/official-frame-offer'
import { ClaimOfficialFrameButton } from './ClaimOfficialFrameButton'

const descriptions: Record<OfficialFrameCondition['kind'], string> = {
  ANNUAL_MEMOIR_SHARE_APPROVED: '年度报告分享审核通过',
  CHECKIN_DATE: '指定日正式挂号', CHECKIN_TOTAL: '累计挂号', CHECKIN_STREAK: '连续挂号',
  PRESCRIPTION: '领取处方', POST: '发布有效帖子', COMMENT: '有效回复记账', DAILY_ALL_TASKS: '完成核心日常',
  GAME: '完成指定游戏', BADGE: '获得指定勋章', ACTIVITY: '完成指定活动', MEMOIR: '生成年度报告',
}
export async function OfficialFrameOffers({ userId, avatar, nickname, search }: { userId: string; avatar: string | null; nickname: string; search: string }) {
  const now = new Date()
  const frames = await prisma.avatarFrame.findMany({
    include: { Series: { select: { id: true, name: true, version: true } } },
    where: { status: 'ACTIVE', MarketProduct: null, AND: [
      { officialOffer: { not: Prisma.DbNull } },
      { officialOffer: { path: '$.visible', equals: true } },
      { officialOffer: { path: '$.enabled', equals: true } },
      visibleSeriesOffers(userId),
    ], ...(search ? { OR: [{ name: { contains: search } }, { description: { contains: search } }] } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
    take: 48,
  })
  const ids = frames.map(item => item.id)
  if (!ids.length) return null
  const owned = await prisma.userAvatarFrame.findMany({ where: { userId, avatarFrameId: { in: ids }, OR: [{ sourceType: 'OFFICIAL' }, { AvatarFrame: { seriesId: { not: null } } }] },
    select: { avatarFrameId: true, status: true, expiresAt: true } })
  const rights = new Map(owned.map(row => [row.avatarFrameId, row]))
  const offers = []
  // Bound concurrent reads per page; the claim rechecks current eligibility inside its transaction.
  for (let i = 0; i < frames.length; i += 4) {
    const batch = await Promise.all(frames.slice(i, i + 4).map(async frame => {
      const parsed = officialFrameOfferSchema.safeParse(frame.officialOffer)
      if (!parsed.success || !parsed.data.enabled || !parsed.data.visible) return null
      const offer = parsed.data
      const current = rights.get(frame.id)
      const progress = current ? null : await readOfficialFrameProgress(prisma, userId, offer, now)
      return { frame, offer, current, progress, valid: frameOfferIsClaimable(offer, now) }
    }))
    for (const value of batch) if (value) offers.push(value)
  }
  if (!offers.length) return null
  return <section className="space-y-2" aria-label="官方头像框">
    <h2 className="font-bold">官方头像框</h2>
    <div className={`${gridStyles.catalogGrid} grid grid-cols-2 md:grid-cols-4 lg:grid-cols-5`}>
      {offers.map(({ frame, offer, current, progress, valid }) => <article key={frame.id} className={FRAME_MARKET_CARD}>
        <div className={FRAME_MARKET_PREVIEW}>
          <FrameMarketPreview avatar={avatar} nickname={nickname} frame={toPublicInfo(frame)} />
        </div>
        <h3 className="break-words text-sm font-bold">{frame.name}</h3>
        {frame.Series ? <p className="text-xs font-bold">{frame.Series.name} · 仅可选择一款</p> : null}
        {frame.description ? <p className="break-words text-xs">{frame.description}</p> : null}
        {offer.conditions.length > 1 ? <p className="text-xs">{offer.rotation === 'ALL' ? '需满足全部条件' : '满足任一条件即可'}</p> : null}
        {offer.conditions.map((rule, index) => <p key={index} className="break-words text-xs">
          {descriptions[rule.kind]}{'date' in rule ? ' · ' + rule.date : 'year' in rule ? ' · ' + rule.year : ''}
          {progress?.progress[index] ? ' · ' + progress.progress[index].current + '/' + progress.progress[index].target : ''}
        </p>)}
        <div className="mt-auto text-xs">
          {current ? <p>{current.status === 'REVOKED' ? '已收回' : current.expiresAt && current.expiresAt <= now ? '已到期' : '已获得'}</p>
            : !valid ? <p>不在领取时段</p>
            : offer.mode === 'CONDITIONAL_AUTO' ? <p>{progress?.eligible ? '已达标，等待自动发放' : '达标后自动发放'}</p>
            : offer.mode === 'ACTIVITY' ? <p>通过对应活动获得</p>
            : offer.mode === 'REDEMPTION_CODE' ? <p>使用对应兑换码获得</p>
            : offer.mode === 'ADMIN' ? <p>由管理员发放</p>
            : progress?.eligible ? <ClaimOfficialFrameButton frameId={frame.id} points={offer.points} series={frame.Series ?? undefined} />
            : <p>还未达成领取条件</p>}
        </div>
      </article>)}
    </div>
  </section>
}
