import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { FrameMarketError } from '@/lib/avatar-frame-market'
import { creatorFrameRevenue } from '@/lib/frame-creator-revenue'
export const dynamic='force-dynamic'
export default async function CreatorRevenuePage({searchParams}:{searchParams:Promise<{month?:string;date?:string;productId?:string;page?:string;productPage?:string;settlementPage?:string}>}){
 const user=await getCurrentUser();if(!user)redirect('/login?next=%2Fstudio%2Frevenue')
 const q=await searchParams
 let data:Awaited<ReturnType<typeof creatorFrameRevenue>>
 try{data=await creatorFrameRevenue(user.id,{month:q.month,date:q.date,productId:q.productId,page:Number(q.page||1),productPage:Number(q.productPage||1),settlementPage:Number(q.settlementPage||1)})}catch(error){if(!(error instanceof FrameMarketError))throw error;return <main className="mx-auto max-w-4xl space-y-4 p-4"><h1>收益筛选无效</h1><p>请选择有效的月份及日期。</p><Link href="/studio/revenue">重新选择</Link></main>}
 const link=(patch:Record<string,string>)=>'/studio/revenue?'+new URLSearchParams({...q,...patch} as Record<string,string>).toString()
 const stats=[[`${data.month}有效收益`,data.summary.effective],['月度上限',data.summary.cap],['月度剩余额度',data.summary.remaining],['本周待结算',data.summary.thisWeekPending],['累计待结算',data.summary.totalPending],['累计已到账',data.summary.lifetimePaid],['小数结余',data.summary.carry],['累计有效兑换',String(data.summary.sales)],['已上架头像框',String(data.summary.listedCount)]]
 return <main className="mx-auto max-w-6xl space-y-6 p-4 pt-20 md:pt-6"><h1 className="text-3xl font-black">我的创作收益</h1><p>头像框按实际成交规则计入有效收益，每周一北京时间00:10结算上一自然周。待结算收益与小数结余尚不可消费。</p>
  <form className="flex flex-wrap gap-3"><label>收益月份<input className="block border bg-transparent p-2" type="month" name="month" defaultValue={data.month}/></label><label>指定日期<input className="block border bg-transparent p-2" type="date" name="date" defaultValue={q.date}/></label><label>作品<select className="block min-h-11 max-w-full border bg-transparent px-2" name="productId" defaultValue={q.productId||''}><option value="">全部作品（共享月度额度）</option>{data.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><button className="min-h-11 self-end border px-4">查看</button></form>
  <section aria-label="实际到账" className="space-y-3 border-y border-current/20 py-3">
   <div className="flex flex-wrap items-baseline gap-2"><h2 className="font-bold">本月累计到账</h2><strong className="text-xl">{data.actual.monthPaid} / {Number(data.summary.cap)} 挂号费</strong></div>
   <progress aria-label="本月实际到账进度" className="block h-2 w-full" max={Math.max(1,Number(data.summary.cap))} value={Math.min(Number(data.actual.monthPaid),Number(data.summary.cap))}/>
   <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><p>兑换提成 <strong>{data.actual.monthCommissionPaid}</strong></p><p>固定底薪 <strong>{data.actual.monthSalaryPaid}</strong></p><p>有效作品 <strong>{data.actual.validWorks}</strong></p><p>本周底薪档位 <strong>{data.actual.weeklySalaryTierPoints}</strong></p></div>
   <p>本周兑换提成（待结算）{Number(data.summary.thisWeekPending)}；固定底薪{data.actual.weeklySalaryActive?`（待发放）${data.actual.weeklySalaryTierPoints}`:'暂未开启'}；预计总收益 {Number(data.summary.thisWeekPending)+(data.actual.weeklySalaryActive?data.actual.weeklySalaryTierPoints:0)} 挂号费。</p>
   {data.actual.nextTier?<p>再有 {data.actual.nextTier.additionalWorks} 件有效作品，每周底薪升至 {data.actual.nextTier.points} 挂号费。</p>:<p>已达到最高底薪档位。</p>}
   {data.actual.nextPayoutAt&&<p>下次底薪结算：{new Date(data.actual.nextPayoutAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})}（北京时间）</p>}
   <details><summary>收益说明</summary><p>兑换提成按成交时的配置计算。固定底薪按有效作品档位发放，两项独立计算，合计受同一个月度上限约束。</p></details>
  </section>

  <section className="grid grid-cols-2 gap-3 md:grid-cols-3">{stats.map(([label,value])=><div className="min-w-0 border border-current/20 p-3" key={label}><h2 className="text-sm">{label}</h2><p className="break-words text-xl font-bold">{value}</p></div>)}</section>
  <label className="block">所选月份收益额度进度<progress className="block h-4 w-full" max={100} value={data.summary.progress}/></label>
  {data.summary.progress>=100&&<p role="status" className="border p-4">你已达到所选月份的{data.summary.cap}挂号费创作收益上限，作品仍可正常被其他院友兑换，下月1日将恢复新的收益额度。</p>}
  <section className="space-y-3"><h2 className="text-xl font-bold">按作品查看 · 共{data.productCount}件</h2><div className="grid gap-2 sm:grid-cols-2">{data.products.map(p=><Link className="flex min-w-0 items-center gap-3 border-b border-current/20 p-3" href={link({productId:p.id,page:'1',date:''})} key={p.id}>
    {/* eslint-disable-next-line @next/next/no-img-element -- Existing non-optimized avatar-frame asset. */}
    <img src={p.imageUrl} alt="" className="h-10 w-10 shrink-0 object-contain" loading="lazy"/>
    <span className="min-w-0"><strong className="block break-words">{p.name}</strong><span className="block text-sm">{p.reviewStatus==='APPROVED'?'审核通过':p.reviewStatus} · {p.listed?'已上架':'已下架'}</span><span className="block text-sm">当月兑换 {p.monthExchanges} 次 / 累计 {p.sales} 次</span><span className="block text-sm">当月有效提成 {Number(p.monthCommission)} / 累计 {Number(p.lifetimeCommission)} 挂号费</span></span>
   </Link>)}</div><div className="flex gap-4">{data.productPage>1&&<Link href={link({productPage:String(data.productPage-1)})}>上一组作品</Link>}{data.productPage*data.productPageSize<data.productCount&&<Link href={link({productPage:String(data.productPage+1)})}>下一组作品</Link>}</div></section>
  <section className="space-y-3"><h2 className="text-xl font-bold">单笔收益明细</h2><p>理论收益 {data.summary.theoretical} · 有效收益 {data.summary.effective} · 月度超额未计入 {data.summary.excluded}</p>{data.entries.map(e=><article className="space-y-1 border border-current/20 p-3" key={e.id}><Link href={`/market/avatar-frames/${e.productId}`} className="font-bold">{e.name}</Link><p>{new Date(e.earnedAt).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'})} · {e.renewal?'续期':'首次兑换'} · 实际成交{e.amount}挂号费 / {e.durationDays}天</p><p>理论{e.theoretical} · 有效{e.effective} · 超额未计入{e.excluded} · {e.status==='SETTLED'?'已结算':'待结算'}</p></article>)}{!data.entries.length&&<p>当前筛选下尚无收益。</p>}<div className="flex gap-4">{data.page>1&&<Link href={link({page:String(data.page-1)})}>上一页</Link>}{data.page*data.pageSize<data.count&&<Link href={link({page:String(data.page+1)})}>下一页</Link>}</div></section>
  <section className="space-y-3"><h2 className="text-xl font-bold">历史结算</h2>{data.settlements.map(s=><article className="border border-current/20 p-3" key={s.id}><p>{new Date(s.weekStart).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})}起一周 · {s.status==='COMPLETED'?'已完成':s.status==='FAILED'?'失败，等待安全重试':'待结算'}</p><p>有效兑换{s.sales}次 · 有效收益{s.effective} · 实际到账{s.paid} · 结余{s.carryAfter}</p>{s.error&&<p>{s.error}</p>}</article>)}<nav className="flex gap-4">{data.settlementPage>1&&<Link href={link({settlementPage:String(data.settlementPage-1)})}>上一页结算</Link>}{data.settlementPage*30<data.settlementCount&&<Link href={link({settlementPage:String(data.settlementPage+1)})}>下一页结算</Link>}</nav></section>
  <section className="space-y-2"><h2 className="text-xl font-bold">每周固定底薪明细</h2>{data.actual.salaryRows.length?data.actual.salaryRows.map(row=><article className="border-b border-current/20 py-2" key={row.id}><p>{new Date(row.weekStart).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'})} 一周 · {row.eligibleProjectCount} 件有效作品</p><p>{row.paidPoints>0?'已到账 '+row.paidPoints:'未发放'} · 应发 {row.theoreticalPoints}{row.excludedPoints>0?` · 封顶未发 ${row.excludedPoints}`:''}</p></article>):<p>所选月份暂无固定底薪记录。</p>}</section>

  <p><Link href="/studio/my">返回我的创作</Link> · <Link href="/market">跳蚤市场</Link></p>
 </main>
}
