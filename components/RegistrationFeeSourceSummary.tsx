'use client'

import { useId, useState, type ReactNode } from 'react'
import { formatBeijingDateTimeMinute } from '@/lib/beijing-time'
import {
  REGISTRATION_FEE_SOURCE_OPTIONS, REGISTRATION_FEE_DATE_OPTIONS,
  type RegistrationFeeBreakdown, type RegistrationFeeCategoryFilter, type RegistrationFeeHistoryRange,
} from '@/lib/registration-fee-constants'

const format = new Intl.NumberFormat('zh-CN')
const signed=(value:number)=>value===0 ? '0' : value>0 ? '+'+format.format(value) : format.format(value)
const primary = new Set<RegistrationFeeCategoryFilter>(['checkin','prescription','shun','dailyActivity'])
const sources=REGISTRATION_FEE_SOURCE_OPTIONS.filter(option=>option.value!=='all')
const secondaryCount=sources.filter(option=>!primary.has(option.value)).length

export function RegistrationFeeHistoryFilters({category,range,dateKey,onCategoryChange,onRangeChange,onChooseDate,customDateControl,focusRecord=false}:{
  category:RegistrationFeeCategoryFilter
  range:RegistrationFeeHistoryRange
  dateKey?:string
  onCategoryChange:(value:RegistrationFeeCategoryFilter)=>void
  onRangeChange:(value:Exclude<RegistrationFeeHistoryRange,'date'>)=>void
  onChooseDate:()=>void
  customDateControl?:ReactNode
  focusRecord?:boolean
}) {
  const dateId=useId(),sourceId=useId()
  return <div className="fee-history-filters" role="group" aria-label="记录日期筛选">
    <label htmlFor={dateId}><span>日期</span>
      <select id={dateId} aria-label="挂号费记录日期" value={focusRecord?'focused':range} onChange={event=>{
        const value=event.target.value
        if(value==='pick') onChooseDate()
        else if(value!=='date'&&value!=='focused') onRangeChange(value as Exclude<RegistrationFeeHistoryRange,'date'>)
      }}>
        {focusRecord&&<option value="focused">奖励所在位置</option>}
        {REGISTRATION_FEE_DATE_OPTIONS.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
        {range==='date'&&<option value="date">{dateKey||'所选日期'}</option>}
        <option value="pick">{range==='date'?'更改日期':'选择日期'}</option>
      </select>
    </label>
    <label htmlFor={sourceId}><span>来源</span>
      <select id={sourceId} aria-label="挂号费来源类型" value={category} onChange={event=>onCategoryChange(event.target.value as RegistrationFeeCategoryFilter)}>
        {REGISTRATION_FEE_SOURCE_OPTIONS.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
    {customDateControl&&<div className="fee-history-custom-date">{customDateControl}</div>}
  </div>
}

export function RegistrationFeeSourceSummary({category,summary,range,dateKey,onCategoryChange,loading}:{
  category:RegistrationFeeCategoryFilter
  summary:RegistrationFeeBreakdown|null
  range:RegistrationFeeHistoryRange
  dateKey?:string
  onCategoryChange:(value:RegistrationFeeCategoryFilter)=>void
  loading:boolean
}) {
  const [expanded,setExpanded]=useState(false)
  const detailsId=useId()
  const amount = category==='all' ? summary?.total : summary?.sources.find(item=>item.category===category)
  const period=range==='all'?'全部历史':range==='today'?'今日':range==='yesterday'?'昨日':range==='week'?'本周':dateKey||'所选日期'
  const label=REGISTRATION_FEE_SOURCE_OPTIONS.find(option=>option.value===category)?.label
  function sourceButton(option:typeof sources[number],hidden=false){
    const item=summary?.sources.find(entry=>entry.category===option.value)
    return <button key={option.value} type="button" aria-pressed={category===option.value} onClick={()=>onCategoryChange(option.value)}
      tabIndex={hidden?-1:undefined} className="fee-source-summary-row">
      <span className="fee-source-summary-row-name">{option.label}</span>
      <span className="fee-source-summary-row-values">
        <strong className="fee-amount-positive" aria-label={'入账 '+signed(item?.income??0)}>{signed(item?.income??0)}</strong>
        {item&&item.expense>0&&<small className="fee-amount-negative">支出 {signed(-item.expense)}</small>}
      </span>
    </button>
  }
  return <section className="fee-source-summary" aria-label="挂号费来源统计" aria-busy={loading&&!summary} data-waiting={loading&&!summary} data-expanded={expanded}>
    {amount&&summary ? <>
      <div className="fee-source-summary-totals" aria-label={period+' · '+label+'完整汇总'}>
        <div><span>入账</span><strong className="fee-amount-positive">{signed(amount.income)}</strong></div>
        <div><span>支出</span><strong className="fee-amount-negative">{signed(-amount.expense)}</strong></div>
        <div><span>净额</span><strong className={amount.net>0?'fee-amount-positive':amount.net<0?'fee-amount-negative':''}>{signed(amount.net)}</strong></div>
      </div>
      <div className="fee-source-summary-primary" aria-label="主要来源汇总">
        {sources.filter(option=>primary.has(option.value)).map(option=>sourceButton(option))}
      </div>
      <div className="fee-source-summary-footer">
        <p className="fee-source-summary-scope"><span title={period+' · 截至 '+formatBeijingDateTimeMinute(summary.asOf)}>截至 {formatBeijingDateTimeMinute(summary.asOf)}</span><span>入账含退款、追回</span></p>
        <button type="button" className="fee-source-summary-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={()=>setExpanded(value=>!value)}>
          {expanded?'收起来源':'更多来源（'+secondaryCount+'）'} <span aria-hidden="true">{expanded?'⌃':'⌄'}</span>
        </button>
      </div>
      <div id={detailsId} data-expanded={expanded} aria-hidden={!expanded} className="fee-source-summary-more-wrap">
        <div className="fee-source-summary-more" aria-label="更多来源汇总">
          {sources.filter(option=>!primary.has(option.value)).map(option=>sourceButton(option,!expanded))}
        </div>
      </div>
    </>:<p role="status" className="fee-source-summary-status">{loading?'正在统计完整记录…':'暂无汇总数据'}</p>}
  </section>
}