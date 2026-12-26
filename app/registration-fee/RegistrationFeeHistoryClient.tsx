'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Pagination } from '@/components/ui/Pagination'
import { RegistrationFeeHistoryFilters, RegistrationFeeSourceSummary } from '@/components/RegistrationFeeSourceSummary'
import { formatBeijingDateTimeMinute, getBeijingDateKey } from '@/lib/beijing-time'
import {
  REGISTRATION_FEE_HISTORY_PAGE_SIZE,
  type RegistrationFeeBreakdown, type RegistrationFeeCategoryFilter, type RegistrationFeeHistoryRange,
} from '@/lib/registration-fee-constants'

type RegistrationFeeRecord = {
  id: string
  amount: number
  sourceType: string
  sourceLabel: string
  description: string | null
  relatedId: string | null
  createdAt: string
  displayTime: string
  displayDateTime?: string
}
type RegistrationFeeHistory = {
  currentBalance: number
  records: RegistrationFeeRecord[]
  page: number
  pageSize: number
  total: number
  totalPages: number
  summary?: RegistrationFeeBreakdown|null
  snapshotAt?:string
  filter?: {range:RegistrationFeeHistoryRange;dateKey:string|null;category:RegistrationFeeCategoryFilter}
}
const amountFormat = new Intl.NumberFormat('zh-CN')
function scrollToSection(section:HTMLElement|null) {
  section?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})
}

export function RegistrationFeeHistoryClient({ initialData }: { initialData: RegistrationFeeHistory }) {
  const [data, setData] = useState(initialData)
  const [range,setRange]=useState<RegistrationFeeHistoryRange>(initialData.filter?.range??'all')
  const [date,setDate]=useState(initialData.filter?.dateKey??'')
  const [category,setCategory]=useState<RegistrationFeeCategoryFilter>(initialData.filter?.category??'all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const pageTop=useRef<HTMLElement|null>(null)
  const ledgerStart=useRef<HTMLDivElement|null>(null)
  const customDateInput=useRef<HTMLInputElement|null>(null)
  const controller=useRef<AbortController|null>(null)
  const requestId=useRef(0)
  useEffect(()=>()=>{requestId.current++;controller.current?.abort()},[])

  async function loadPage(page: number,nextRange=range,nextDate=date,nextCategory=category,replace=false,reuseSummary=false) {
    const id=++requestId.current
    controller.current?.abort()
    const current=new AbortController()
    controller.current=current
    setLoading(true)
    setError('')
    const sameScope=data.filter?.range===nextRange&&(nextRange!=='date'||data.filter.dateKey===nextDate)
    const keepSummary=replace&&reuseSummary&&sameScope&&Boolean(data.summary&&data.snapshotAt)
    const summarySnapshot=replace&&!keepSummary?undefined:data.snapshotAt
    if(replace)setData(previous=>({...previous,summary:keepSummary?previous.summary:null,
      snapshotAt:keepSummary?previous.snapshotAt:undefined,total:0,totalPages:1,page:1}))
    const params=new URLSearchParams({page:String(page),pageSize:String(REGISTRATION_FEE_HISTORY_PAGE_SIZE),range:nextRange,category:nextCategory})
    if(nextRange==='date'&&nextDate)params.set('date',nextDate)
    if(summarySnapshot){params.set('asOf',summarySnapshot);params.set('summary','0')}
    else params.set('summary','1')
    try {
      const response=await fetch('/api/points/history?'+params.toString(),{cache:'no-store',credentials:'same-origin',signal:current.signal})
      const payload=await response.json().catch(()=>null) as {ok?:boolean;data?:RegistrationFeeHistory;message?:string}|null
      if(!response.ok||!payload?.ok||!payload.data)throw new Error(payload?.message||'挂号费记录加载失败')
      if(id!==requestId.current)return
      const result=payload.data
      setData(previous=>({...result,summary:result.summary??(replace&&!keepSummary?null:previous.summary)}))
      // Paging from the footer should land at the new ledger, not its bottom.
      if(!replace&&page!==data.page)window.requestAnimationFrame(()=>{if(id===requestId.current)scrollToSection(ledgerStart.current)})
    }catch(loadError){
      if(id!==requestId.current)return
      if(replace)setData(previous=>({...previous,records:[]}))
      setError(loadError instanceof Error?loadError.message:'挂号费记录加载失败')
    }finally{
      if(id===requestId.current)setLoading(false)
    }
  }
  function selectRange(value:RegistrationFeeHistoryRange,chosenDate=''){
    setRange(value);setDate(chosenDate)
    void loadPage(1,value,chosenDate,category,true)
  }
  function selectCategory(value:RegistrationFeeCategoryFilter){
    setCategory(value)
    void loadPage(1,range,date,value,true,true)
  }

  return (
    <main ref={pageTop} className="site-page-main flat-page registration-fee-history-page mx-auto px-4 py-6 sm:px-5 sm:py-8">
    <section className="registration-fee-history-ledger">
      <div className="fee-history-page-header">
        <div className="fee-history-page-heading">
          <Link className="fee-history-back" href="/checkin"><span aria-hidden="true">←</span> 返回每日挂号</Link>
          <h1>挂号费记录</h1>
        </div>
        <p>当前余额 <strong>{data.currentBalance}</strong></p>
      </div>
      <RegistrationFeeHistoryFilters category={category} range={range} dateKey={date}
        onCategoryChange={selectCategory} onRangeChange={selectRange}
        onChooseDate={()=>{if(range==='date'){customDateInput.current?.focus();try{customDateInput.current?.showPicker?.()}catch{/* native date field remains available */}}else selectRange('date',date||getBeijingDateKey())}}
        customDateControl={range==='date'?<input ref={customDateInput} type="date" aria-label="所选记录日期" value={date}
          onChange={event=>{if(event.target.value)selectRange('date',event.target.value)}}/>:null}/>
      <RegistrationFeeSourceSummary category={category} summary={data.summary??null} range={range} dateKey={date} onCategoryChange={selectCategory} loading={loading}/>
      {error ? <p className="mt-4 border border-[var(--danger)]/30 bg-[var(--surface-subtle)] px-3 py-2 text-sm font-bold text-[var(--danger)]" role="alert">{error} <button type="button" onClick={()=>void loadPage(1,range,date,category,true)}>重试</button></p> : null}
      <div ref={ledgerStart} className="fee-ledger-content" aria-busy={loading}>
        {loading&&data.records.length>0&&<p className="fee-history-switch-notice" role="status">正在更新，以下为上次记录</p>}
        {data.records.length ? (
          <div className="fee-history-items fee-ledger-table" role="table" aria-label="挂号费流水"
            data-switching={loading} aria-hidden={loading||undefined}>
            <div className="fee-ledger-row fee-ledger-column-head" role="row">
              <span role="columnheader">交易类型 / 说明</span>
              <span role="columnheader">发生时间</span>
              <span role="columnheader">挂号费</span>
            </div>
            {data.records.map((record) => (
              <div key={record.id} className="fee-ledger-row fee-ledger-entry" role="row">
                <div className="fee-ledger-copy" role="cell">
                  <strong>{record.sourceLabel}</strong>
                  {record.description ? <span>{record.description}</span> : null}
                </div>
                <time className="fee-ledger-time" role="cell" dateTime={record.createdAt}>{formatBeijingDateTimeMinute(record.createdAt)}</time>
                <span role="cell" className={'fee-ledger-amount '+(record.amount>=0?'fee-amount-positive':'fee-amount-negative')}>
                  {record.amount>=0?'+':''}{amountFormat.format(record.amount)}
                </span>
              </div>
            ))}
          </div>
        ) : <p className="mt-4 border border-dashed border-[var(--border)] px-4 py-8 text-center text-sm font-bold text-[var(--foreground-muted)]">{loading?'加载中…':error?'':'暂无挂号费记录。'}</p>}
      </div>
      {(data.records.length>0||data.total>data.pageSize)&&<footer className="fee-ledger-footer">
        {data.total > data.pageSize ? <Pagination currentPage={data.page} totalPages={data.totalPages} onPageChange={(page) => void loadPage(page)} disabled={loading} ariaLabel="挂号费记录分页" className="fee-ledger-pagination" /> : null}
        <button type="button" className="fee-ledger-top" onClick={()=>scrollToSection(pageTop.current)}><span aria-hidden="true">↑</span> 返回顶部</button>
      </footer>}
    </section>
    </main>
  )
}
