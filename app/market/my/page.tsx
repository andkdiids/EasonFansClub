import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { getAvatarFrameCollection } from '@/lib/avatar-frame-service'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 30
const DAY_MS = 86_400_000
const formatDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' })

function readPage(value?: string) {
  return Math.min(100_000, Math.max(1, Math.floor(Number(value) || 1)))
}

function dateText(value: Date | string) {
  return formatDate.format(new Date(value))
}

export default async function MyMarketExchanges({ searchParams }: { searchParams: Promise<{ page?: string; stickers?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?redirect=%2Fmarket%2Fmy')
  const query = await searchParams
  const page = readPage(query.page)
  const stickerPage = readPage(query.stickers)
  const now = new Date()
  const where = { buyerId: user.id }
  const stickerWhere = { userId: user.id, pack: { status: 'APPROVED' as const, moderationStatus: 'NORMAL' as const } }
  const [rows, count, { items }, stickers, stickerCount] = await Promise.all([
    prisma.frameMarketExchange.findMany({
      where, skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE, orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
      include: { Product: { select: { id: true, AvatarFrame: { select: { id: true, name: true } } } } },
    }),
    prisma.frameMarketExchange.count({ where }),
    getAvatarFrameCollection(user.id, now),
    prisma.userStickerPack.findMany({
      where: stickerWhere, skip: (stickerPage - 1) * PAGE_SIZE, take: PAGE_SIZE, orderBy: [{ createdAt: 'desc' }, { packId: 'desc' }],
      select: { createdAt: true, pack: { select: { id: true, name: true } } },
    }),
    prisma.userStickerPack.count({ where: stickerWhere }),
  ])
  const frames = new Map(items.map((entry) => [entry.frameId, entry]))
  const href = (framePage: number, packPage: number) => '/market/my?' + new URLSearchParams({ page: String(framePage), stickers: String(packPage) })
  const pagination = (current: number, total: number, isSticker: boolean) => {
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
    const path = (next: number) => isSticker ? href(page, next) : href(next, stickerPage)
    return <nav className="flex items-center gap-3 text-sm" aria-label={isSticker ? '表情包记录分页' : '头像框记录分页'}>
      {current > 1 && <Link href={path(current - 1)}>上一页</Link>}
      <span>{current} / {pages}</span>
      {current < pages && <Link href={path(current + 1)}>下一页</Link>}
    </nav>
  }

  return <main className="mx-auto max-w-4xl space-y-5 px-3 py-4 sm:px-4">
    <header className="space-y-2 border-b border-current/20 pb-3">
      <h1 className="text-2xl font-black">我的兑换</h1>
      <nav className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="收藏入口">
        <Link href="/market">返回跳蚤市场</Link><Link href="/profile/avatar-frames">头像框收藏馆</Link><Link href="/profile/stickers">我的表情包</Link>
      </nav>
    </header>
    <section className="space-y-2" aria-labelledby="market-my-frames">
      <h2 id="market-my-frames" className="text-lg font-bold">头像框兑换记录</h2>
      {rows.map((row) => {
        const frame = frames.get(row.Product.AvatarFrame.id)
        const expiresAt = frame?.expiresAt
        const days = expiresAt ? Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / DAY_MS)) : null
        const status = frame?.status === 'REVOKED' ? '已撤销' : frame?.status === 'EXPIRED' ? '已过期'
          : frame?.status === 'ACTIVE' ? (expiresAt ? (frame.market?.canRenew ? '即将过期' : '使用中') : '永久拥有') : '当前状态请查看收藏馆'
        const detailHref = '/market/avatar-frames/' + row.productId
        return <article key={row.id} className="space-y-1 border border-current/15 p-3 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-bold"><Link href={detailHref}>{row.Product.AvatarFrame.name}</Link></h3><span>{status}</span>
          </div>
          <p>{row.renewal ? '续期' : '兑换'} {row.durationDays} 天 · {row.amount} 挂号费 · {dateText(row.confirmedAt)}</p>
          <p>{expiresAt ? <>当前到期：{dateText(expiresAt)}{frame?.status !== 'REVOKED' && days !== null && <> · 剩余 {days} 天</>}</> : <>本次记录到期：{dateText(row.expiresAt)}</>}</p>
          {frame?.market?.canRenew ? <Link className="inline-flex min-h-9 items-center font-bold underline" href={detailHref}>续期</Link> : null}
          {frame?.market?.canRepurchase ? <Link className="inline-flex min-h-9 items-center font-bold underline" href={detailHref}>重新兑换</Link> : null}
          <p className="break-all text-xs">交易编号：{row.id}</p>
        </article>
      })}
      {!rows.length && <p className="text-sm">尚无头像框付费兑换。</p>}
      {pagination(page, count, false)}
    </section>
    <section className="space-y-2" aria-labelledby="market-my-stickers">
      <h2 id="market-my-stickers" className="text-lg font-bold">已添加的表情包</h2>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">{stickers.map(({ pack, createdAt }) => (
        <li key={pack.id} className="min-w-0 border border-current/15 p-3 text-sm">
          <Link className="break-words font-bold" href={'/market/stickers/' + pack.id}>{pack.name}</Link>
          <p className="text-xs">免费添加 · {dateText(createdAt)}</p>
        </li>
      ))}</ul>
      {!stickers.length && <p className="text-sm">尚未添加表情包。</p>}
      {pagination(stickerPage, stickerCount, true)}
    </section>
  </main>
}
