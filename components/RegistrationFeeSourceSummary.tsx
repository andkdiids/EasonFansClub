'use client'

import { useId } from 'react'
import { formatBeijingDateTimeMinute } from '@/lib/beijing-time'
import {
  REGISTRATION_FEE_SOURCE_OPTIONS,
  type RegistrationFeeBreakdown, type RegistrationFeeCategoryFilter, type RegistrationFeeHistoryRange,
} from '@/lib/registration-fee-constants'

const format = new Intl.NumberFormat('zh-CN')
const signed=(value:number)=>value>0 ? '+'+format.format(value) : format.format(value)
const primary = new Set(['checkin','prescription','shun','dailyActivity'])

export function RegistrationFeeSourceSummary({category,summary,range,dateKey,onCategoryChange,loading}:{
  category:RegistrationFeeCategoryFilter
  summary:RegistrationFeeBreakdown|null
  range:RegistrationFeeHistoryRange
  dateKey?:string
  onCategoryChange:(value:RegistrationFeeCategoryFilter)=>void
  loading:boolean
}) {
  const selectId=useId()
  const amount = category==='all' ? summary?.total : summary?.sources.find(item=>item.category===category)
  const period=range==='all'?'全部历史':range==='today'?'今日':range==='yesterday'?'昨日':range==='week'?'本周':dateKey||'所选日期'
  const shown=summary?.sources.filter(item=>item.count>0||primary.has(item.category)) ?? []
  return <section className="fee-source-summary" aria-label="挂号费来源统计" aria-busy={loading&&!summary}>
    <div className="fee-source-summary-filter">
      <label htmlFor={selectId} className="fee-source-summary-title">来源类型</label>
      <select id={selectId} aria-label="挂号费来源类型" value={category} onChange={event=>onCategoryChange(event.target.value as RegistrationFeeCategoryFilter)}>
        {REGISTRATION_FEE_SOURCE_OPTIONS.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
    {amount&&summary ? <>
      <div className="fee-source-summary-totals" aria-label={period+'完整汇总'}>
        <div><span>入账</span><strong className="fee-amount-positive">{signed(amount.income)}</strong></div>
        <div><span>支出</span><strong className="fee-amount-negative">{signed(-amount.expense)}</strong></div>
        <div><span>净额</span><strong className={amount.net>0?'fee-amount-positive':amount.net<0?'fee-amount-negative':''}>{signed(amount.net)}</strong></div>
      </div>
      <div className="fee-source-summary-scope">{period} · 截至 {formatBeijingDateTimeMinute(summary.asOf)}（入账含退款、追回）</div>
      <div className="fee-source-summary-chips" aria-label="各来源完整记录汇总">
        {shown.map(item=><button key={item.category} type="button" aria-pressed={category===item.category} onClick={()=>onCategoryChange(item.category)}
          className="fee-source-summary-chip">
          <span>{REGISTRATION_FEE_SOURCE_OPTIONS.find(option=>option.value===item.category)?.label}</span>
          <strong className="fee-amount-positive">{signed(item.income)}</strong>
          {item.expense>0&&<small className="fee-amount-negative">支出 {signed(-item.expense)}</small>}
        </button>)}
      </div>
    </>:<p className="fee-source-summary-status">{loading?'正在统计完整记录…':'暂无汇总数据'}</p>}
  </section>
}
