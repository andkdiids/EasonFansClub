'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Pagination } from '@/components/ui/Pagination'
import { RegistrationFeeSourceSummary } from '@/components/RegistrationFeeSourceSummary'
import { getBeijingDateKey } from '@/lib/beijing-time'
import {
  REGISTRATION_FEE_HISTORY_PAGE_SIZE, REGISTRATION_FEE_DATE_OPTIONS,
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
function formatTime(value: string) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short', hour12: false, timeZone:'Asia/Shanghai' }).format(new Date(value))
}

export function RegistrationFeeHistoryClient({ initialData }: { initialData: RegistrationFeeHistory }) {
  const [data, setData] = useState(initialData)
  const [range,setRange]=useState<RegistrationFeeHistoryRange>(initialData.filter?.range??'all')
  const [date,setDate]=useState(initialData.filter?.dateKey??'')
  const [category,setCategory]=useState<RegistrationFeeCategoryFilter>(initialData.filter?.category??'all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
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
    if(replace)setData(previous=>({...previous,records:[],summary:keepSummary?previous.summary:null,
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
    }catch(loadError){
      if(id!==requestId.current)return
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
    <section className="rounded-sm border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-2xl font-black text-[var(--foreground)] sm:text-3xl">挂号费记录</h1>
          <p className="mt-2 text-sm font-bold text-[var(--foreground-muted)]">按日期和来源查看完整挂号费流水。</p>
        </div>
        <div className="rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] px-4 py-3 text-right">
          <p className="text-[11px] font-black text-[var(--foreground-muted)]">当前余额</p>
          <p className="mt-1 text-2xl font-black text-[var(--foreground)]">{data.currentBalance}</p>
        </div>
      </div>
      <div className="fee-history-page-dates" aria-label="记录日期筛选">
        {REGISTRATION_FEE_DATE_OPTIONS.map(option=><button key={option.value} type="button" className="growth-fee-history-filter" data-active={range===option.value} aria-pressed={range===option.value}
          onClick={()=>selectRange(option.value)}>{option.label}</button>)}
        <button type="button" className="growth-fee-history-filter" data-active={range==='date'} aria-pressed={range==='date'}
          onClick={()=>selectRange('date',date||getBeijingDateKey())}>选择日期</button>
        {range==='date'&&<input type="date" aria-label="所选记录日期" value={date} onChange={event=>{if(event.target.value)selectRange('date',event.target.value)}}/>}
      </div>
      <RegistrationFeeSourceSummary category={category} summary={data.summary??null} range={range} dateKey={date} onCategoryChange={selectCategory} loading={loading}/>
      {error ? <p className="mt-4 border border-[var(--danger)]/30 bg-[var(--surface-subtle)] px-3 py-2 text-sm font-bold text-[var(--danger)]" role="alert">{error} <button type="button" onClick={()=>void loadPage(1,range,date,category,true)}>重试</button></p> : null}
      <div aria-busy={loading}>
      {data.records.length ? (
        <div className="mt-4 divide-y divide-[var(--border)] border-y border-[var(--border)]">
          {data.records.map((record) => (
            <div key={record.id} className="flex min-w-0 flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <p className="text-sm font-black text-[var(--foreground)]">{record.sourceLabel}</p>
                {record.description ? <p className="mt-1 whitespace-pre-wrap break-words text-xs font-bold text-[var(--foreground-muted)]">{record.description}</p> : null}
                <time dateTime={record.createdAt} className="mt-1 block text-[11px] font-bold text-[var(--foreground-muted)]">{formatTime(record.createdAt)}</time>
              </div>
              <span className={`shrink-0 text-base font-black ${record.amount >= 0 ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>{record.amount >= 0 ? '+' : ''}{record.amount}</span>
            </div>
          ))}
        </div>
      ) : <p className="mt-4 border border-dashed border-[var(--border)] px-4 py-8 text-center text-sm font-bold text-[var(--foreground-muted)]">{loading?'加载中…':error?'':'暂无挂号费记录。'}</p>}
      </div>
      {data.total > data.pageSize ? <Pagination currentPage={data.page} totalPages={data.totalPages} onPageChange={(page) => void loadPage(page)} disabled={loading} ariaLabel="挂号费记录分页" className="mt-5" /> : null}
      <Link href="/checkin" className="mt-5 inline-flex min-h-10 items-center border border-[var(--border)] px-4 text-sm font-black text-[var(--primary)]">返回每日挂号</Link>
    </section>
  )
}
