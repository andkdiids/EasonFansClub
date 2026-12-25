import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { FrameMarketError } from '@/lib/avatar-frame-market'
import { frameRevenueMonth } from '@/lib/avatar-frame-market-rules'
import { creatorFrameRevenue } from '@/lib/frame-creator-revenue'
import styles from './revenue.module.css'

export const dynamic = 'force-dynamic'

type Query = { month?: string; date?: string; productId?: string; page?: string; productPage?: string; settlementPage?: string }
const monthLabel = (month: string) => month.replace(/-(0?)(\d+)$/, '年$2月')
const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'short', day: 'numeric' })
const fullDateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
function amount(value: string | number) {
  const [whole, fraction] = String(value).split('.')
  const shown = fraction?.replace(/0+$/, '')
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (shown ? '.' + shown : '')
}
function DateText({ value, time = false }: { value: string; time?: boolean }) {
  return <time dateTime={value}>{(time ? fullDateFormat : dateFormat).format(new Date(value))}</time>
}
function Empty({ children }: { children: string }) {
  return <p className={styles.empty}>{children}</p>
}

export default async function CreatorRevenuePage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login?next=%2Fstudio%2Frevenue')
  const now = new Date()
  const q = await searchParams
  let data: Awaited<ReturnType<typeof creatorFrameRevenue>>
  try {
    data = await creatorFrameRevenue(user.id, { month: q.month, date: q.date, productId: q.productId,
      page: Number(q.page || 1), productPage: Number(q.productPage || 1), settlementPage: Number(q.settlementPage || 1) }, now)
  } catch (error) {
    if (!(error instanceof FrameMarketError)) throw error
    return <main className={styles.page}><h1>收益筛选无效</h1><Empty>请确认查询月份和日期后再试。</Empty><Link href="/studio/revenue">重新选择</Link></main>
  }
  const { actual, summary } = data
  const query = (patch: Partial<Query>, anchor?: string) => {
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries({ ...q, ...patch })) if (typeof value === 'string' && value) params.set(key, value)
    return '/studio/revenue' + (params.size ? '?' + params.toString() : '') + (anchor ? '#' + anchor : '')
  }
  const thisMonth = frameRevenueMonth(now)
  const dateOrWork = Boolean(q.date || q.productId)
  const selectedProduct = data.products.find(p => p.id === q.productId)
  const weekTotal = Math.round(Number(summary.thisWeekPending) * 1000 + (actual.weeklySalaryActive ? actual.weeklySalaryTierPoints * 1000 : 0)) / 1000

  return <main className={styles.page} aria-labelledby="creator-revenue-title">
    <header className={styles.header}>
      <div><p className={styles.eyebrow}>贝多芬与我</p><h1 id="creator-revenue-title">创作收益</h1></div>
      <a className={styles.jump} href="#revenue-activity">查看明细 <span aria-hidden>↓</span></a>
    </header>

    <div className={styles.overview}>
      <section className={styles.hero} aria-labelledby="revenue-month">
        <div className={styles.sectionHead}><h2 id="revenue-month">{data.month === thisMonth ? '本月已到账' : '所选月份已到账'}</h2><span className={styles.period}>{monthLabel(data.month)}</span></div>
        <p className={styles.headline}><strong>{amount(actual.monthPaid)}</strong> <span>挂号费</span></p>
        <div className={styles.cap}>
          <div className={styles.capLabels}><span>月度额度 <strong>{amount(summary.effective)} / {amount(summary.cap)}</strong></span><span>剩余 <strong>{amount(summary.remaining)}</strong></span></div>
          <progress aria-label="月度收益额度使用进度" max={100} value={summary.progress} />
          {summary.progress >= 100 && <p className={styles.muted}>本月额度已用完，作品仍可正常兑换。</p>}
        </div>
        <dl className={styles.breakdown}>
          <div><dt>兑换提成 · 已到账</dt><dd>{amount(actual.monthCommissionPaid)}</dd></div>
          <div><dt>固定底薪 · 已到账</dt><dd>{amount(actual.monthSalaryPaid)}</dd></div>
        </dl>
      </section>

      <section className={styles.week} aria-labelledby="revenue-week">
        <div className={styles.sectionHead}><h2 id="revenue-week">本周结算</h2><span className={styles.period}>未计入到账</span></div>
        <dl className={styles.weekRows}>
          <div><dt>待结算提成</dt><dd>{amount(summary.thisWeekPending)}</dd></div>
          <div><dt>固定底薪</dt><dd>{actual.weeklySalaryActive ? amount(actual.weeklySalaryTierPoints) : '本周暂无待发'}</dd></div>
          <div><dt>本周预计 <small>· 封顶前</small></dt><dd>{amount(weekTotal)} <small>挂号费</small></dd></div>
        </dl>
        <div className={styles.tier}>
          <p>有效作品 <strong>{actual.validWorks} 件</strong><span aria-hidden> · </span>底薪档位 <strong>{amount(actual.weeklySalaryTierPoints)}/周</strong></p>
          {actual.nextTier ? <p className={styles.muted}>再通过 {actual.nextTier.additionalWorks} 件，每周底薪升至 {actual.nextTier.points}。</p> : <p className={styles.muted}>已达到最高底薪档位。</p>}
          {actual.nextPayoutAt && <p className={styles.muted}>下次底薪结算：<DateText value={actual.nextPayoutAt} time />（北京时间）</p>}
        </div>
      </section>
    </div>

    <details className={styles.disclosure}>
      <summary>收益说明</summary>
      <p>兑换提成按成交时的规则计算，待结算提成和小数结余还未到账。底薪按有效作品档位独立发放，两项共用月度额度。额度使用量包含已占用但尚未到账的收益。</p>
    </details>

    <section className={styles.activity} id="revenue-activity" aria-labelledby="revenue-activity-title">
      <div className={styles.sectionHead}><h2 id="revenue-activity-title">收益明细</h2><span className={styles.period}>{data.count} 笔</span></div>
      <details className={styles.disclosure} open={dateOrWork || data.month !== thisMonth || undefined}>
        <summary>筛选记录 <span className={styles.muted}>{dateOrWork || data.month !== thisMonth ? '筛选已启用' : '月份、日期、作品'}</span></summary>
        <form action="/studio/revenue#revenue-activity" className={styles.filters}>
          <label>收益月份<input type="month" name="month" defaultValue={data.month} /></label>
          <label>指定日期<input type="date" name="date" defaultValue={q.date} /></label>
          <label>作品<select name="productId" defaultValue={q.productId || ''}><option value="">全部作品</option>
            {q.productId && !selectedProduct && <option value={q.productId}>当前筛选作品</option>}
            {data.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select></label>
          <button type="submit">应用筛选</button>
        </form>
        {(dateOrWork || data.month !== thisMonth) && <Link className={styles.textLink} href="/studio/revenue#revenue-activity">清除筛选</Link>}
      </details>
      {data.entries.length ? <ul className={styles.list}>{data.entries.map(e => <li key={e.id}>
        <div className={styles.row}><div><Link href={`/market/avatar-frames/${e.productId}`}>{e.name}</Link>
          <p><DateText value={e.earnedAt} time /> · {e.renewal ? '续期' : '首次兑换'} · {e.durationDays} 天</p>
        </div><div className={styles.value}><strong>{amount(e.effective)}</strong><small>{e.status === 'SETTLED' ? '已结算' : '待结算'}</small></div></div>
        <p className={styles.rowNote}>成交 {amount(e.amount)} · 理论提成 {amount(e.theoretical)}{Number(e.excluded) > 0 ? ` · 封顶未计 ${amount(e.excluded)}` : ''}</p>
      </li>)}</ul> : <Empty>当前筛选下还没有兑换收益，有记录后会显示在这里。</Empty>}
      {(data.page > 1 || data.page * data.pageSize < data.count) && <nav className={styles.pager} aria-label="收益明细翻页">
        {data.page > 1 && <Link href={query({ page: String(data.page - 1) }, 'revenue-activity')}>上一页</Link>}
        {data.page * data.pageSize < data.count && <Link href={query({ page: String(data.page + 1) }, 'revenue-activity')}>下一页</Link>}
      </nav>}
    </section>

    <details className={styles.disclosure} id="revenue-works" open={data.productPage > 1 || undefined}>
      <summary>作品收益 <span className={styles.muted}>{data.productCount} 件</span></summary>
      {data.products.length ? <ul className={styles.list}>{data.products.map(p => <li key={p.id}><Link className={styles.work} href={query({ productId: p.id, page: '1', date: '' }, 'revenue-activity')}>
        {/* eslint-disable-next-line @next/next/no-img-element -- Existing owner avatar-frame asset. */}
        <img src={p.imageUrl} alt="" width={40} height={40} loading="lazy" />
        <div><strong>{p.name}</strong><p>{p.reviewStatus === 'APPROVED' ? '审核通过' : p.reviewStatus} · {p.listed ? '已上架' : '已下架'}</p>
          <p>当月兑换 {p.monthExchanges} 次 · 累计 {p.sales} 次</p></div>
        <div className={styles.value}><strong>{amount(p.monthCommission)}</strong><small>当月提成</small><small>累计 {amount(p.lifetimeCommission)}</small></div>
      </Link></li>)}</ul> : <Empty>还没有可统计的头像框作品。</Empty>}
      {(data.productPage > 1 || data.productPage * data.productPageSize < data.productCount) && <nav className={styles.pager} aria-label="作品翻页">
        {data.productPage > 1 && <Link href={query({ productPage: String(data.productPage - 1) }, 'revenue-works')}>上一组作品</Link>}
        {data.productPage * data.productPageSize < data.productCount && <Link href={query({ productPage: String(data.productPage + 1) }, 'revenue-works')}>下一组作品</Link>}
      </nav>}
    </details>

    <details className={styles.disclosure} id="revenue-settlements" open={data.settlementPage > 1 || undefined}>
      <summary>历史结算 <span className={styles.muted}>累计到账 {amount(summary.lifetimePaid)}</span></summary>
      <p>累计待结算 {amount(summary.totalPending)} · 小数结余 {amount(summary.carry)}</p>
      <h3>兑换提成</h3>
      {data.settlements.length ? <ul className={styles.list}>{data.settlements.map(s => <li key={s.id}><div className={styles.row}>
        <div><strong><DateText value={s.weekStart} />起一周</strong><p>{s.sales} 次有效兑换 · 有效收益 {amount(s.effective)} · 结余 {amount(s.carryAfter)}</p>{s.error && <p>{s.error}</p>}</div>
        <div className={styles.value}><strong>{amount(s.paid)}</strong><small>{s.status === 'COMPLETED' ? '已到账' : s.status === 'FAILED' ? '等待重试' : '待结算'}</small></div>
      </div></li>)}</ul> : <Empty>目前还没有提成结算记录。</Empty>}
      {(data.settlementPage > 1 || data.settlementPage * 30 < data.settlementCount) && <nav className={styles.pager} aria-label="结算翻页">
        {data.settlementPage > 1 && <Link href={query({ settlementPage: String(data.settlementPage - 1) }, 'revenue-settlements')}>上一页结算</Link>}
        {data.settlementPage * 30 < data.settlementCount && <Link href={query({ settlementPage: String(data.settlementPage + 1) }, 'revenue-settlements')}>下一页结算</Link>}
      </nav>}
      <h3>固定底薪 · {monthLabel(data.month)}</h3>
      {actual.salaryRows.length ? <ul className={styles.list}>{actual.salaryRows.map(row => <li key={row.id}><div className={styles.row}>
        <div><strong><DateText value={row.weekStart} />起一周</strong><p>{row.eligibleProjectCount} 件有效作品 · 应发 {amount(row.theoreticalPoints)}{row.excludedPoints > 0 ? ` · 封顶未发 ${amount(row.excludedPoints)}` : ''}</p></div>
        <div className={styles.value}><strong>{amount(row.paidPoints)}</strong><small>{row.pointLogId && row.paidPoints > 0 ? '已到账' : '未发放'}</small></div>
      </div></li>)}</ul> : <Empty>所选月份还没有固定底薪发放记录。</Empty>}
    </details>
    <details className={styles.disclosure}>
      <summary>统计补充</summary>
      <p>理论收益 {amount(summary.theoretical)} · 有效收益 {amount(summary.effective)} · 超额未计入 {amount(summary.excluded)}</p>
      <p>累计有效兑换 {summary.sales} 次 · 已上架作品 {summary.listedCount} 件</p>
    </details>
    <footer className={styles.footer}><Link href="/studio/my">返回我的创作</Link><Link href="/market">跳蚤市场</Link></footer>
  </main>
}
