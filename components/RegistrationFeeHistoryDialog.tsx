'use client'

import { createPortal } from 'react-dom'
import { useCallback, useEffect, useMemo, useRef, useState, type UIEvent } from 'react'
import { formatBeijingDateTimeMinute, getBeijingDateKey } from '@/lib/beijing-time'
import { RegistrationFeeHistoryFilters, RegistrationFeeSourceSummary } from '@/components/RegistrationFeeSourceSummary'
import { REGISTRATION_FEE_HISTORY_PAGE_SIZE, type RegistrationFeeBreakdown, type RegistrationFeeCategoryFilter, type RegistrationFeeHistoryRange } from '@/lib/registration-fee-constants'

type HistoryRange = RegistrationFeeHistoryRange

type RegistrationFeeRecord = {
  id: string
  amount: number
  sourceLabel: string
  description: string | null
  createdAt: string
  displayDateTime?: string
}

type HistoryData = {
  focusRecordId?: string
  currentBalance: number
  records: RegistrationFeeRecord[]
  page: number
  totalPages: number
  summary?: RegistrationFeeBreakdown|null
  snapshotAt?: string
}

function getMonthKey(dateKey: string) {
  return dateKey.slice(0, 7)
}

function shiftMonth(monthKey: string, amount: number) {
  const [year, month] = monthKey.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1 + amount, 1))
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, '0')}`
}

function getCalendarCells(monthKey: string) {
  const [year, month] = monthKey.split('-').map(Number)
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return Array.from({ length: firstWeekday + daysInMonth }, (_, index) => {
    if (index < firstWeekday) return null
    return `${monthKey}-${String(index - firstWeekday + 1).padStart(2, '0')}`
  })
}

function formatMonthLabel(monthKey: string) {
  const [year, month] = monthKey.split('-')
  return `${year}年${Number(month)}月`
}

function formatRecordDateTime(record: RegistrationFeeRecord) {
  return record.displayDateTime || formatBeijingDateTimeMinute(record.createdAt).slice(5)
}

export function RegistrationFeeHistoryDialog({ open, onClose, recordId = null }: { open: boolean; onClose: () => void; recordId?:string|null }) {
  const todayKey = useMemo(() => getBeijingDateKey(), [])
  const [range, setRange] = useState<HistoryRange>('all')
  const [category,setCategory]=useState<RegistrationFeeCategoryFilter>('all')
  const [summary,setSummary]=useState<RegistrationFeeBreakdown|null>(null)
  const [customDate, setCustomDate] = useState('')
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [calendarMonth, setCalendarMonth] = useState(() => getMonthKey(todayKey))
  const [balance, setBalance] = useState<number | null>(null)
  const [records, setRecords] = useState<RegistrationFeeRecord[]>([])
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [highlight,setHighlight] = useState<string|null>(null)
  const [focus,setFocus] = useState<string|null>(null)
  const backdropRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLElement>(null)
  const controller = useRef<AbortController|null>(null)
  const requestedRecordRef=useRef<string|null>(null)
  const requestIdRef = useRef(0)
  const rangeRef = useRef<HistoryRange>('all')
  const customDateRef = useRef('')
  const categoryRef=useRef<RegistrationFeeCategoryFilter>('all')
  const snapshotRef=useRef<string|null>(null)

  const loadPage = useCallback(async (
    nextPage: number,
    replace: boolean,
    nextRange: HistoryRange = rangeRef.current,
    nextDate = customDateRef.current,
    requestedRecord:string|null=null,
    nextCategory:RegistrationFeeCategoryFilter=categoryRef.current,
    reuseSummary=false,
  ) => {
    const requestId = ++requestIdRef.current
    controller.current?.abort()
    const active = new AbortController()
    controller.current = active
    const keepSummary=replace&&reuseSummary&&Boolean(snapshotRef.current)
    if (replace) {
      requestedRecordRef.current=requestedRecord
      if(!keepSummary){
        snapshotRef.current=null
        setSummary(null)
      }
      setFocus(null)
      setHighlight(null)
      setLoading(true)
      setLoadingMore(false)
      // Keep the last committed rows visible during a replacement, explicitly
      // marked as previous records. The new date must never reuse old totals.
      setPage(1)
      setTotalPages(1)
    } else {
      setLoadingMore(true)
    }
    setError('')

    const params = new URLSearchParams({
      page: String(nextPage),
      pageSize: String(REGISTRATION_FEE_HISTORY_PAGE_SIZE),
      range: nextRange,
      category: nextCategory,
    })
    if ((!replace||keepSummary)&&snapshotRef.current){
      params.set('asOf',snapshotRef.current)
      params.set('summary','0')
    }else params.set('summary','1')
    if (requestedRecord) params.set('record',requestedRecord)
    if (nextRange === 'date' && nextDate) params.set('date', nextDate)

    try {
      const response = await fetch(`/api/points/history?${params.toString()}`, {
        signal:active.signal,
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
      const payload = await response.json().catch(() => null) as { ok?: boolean; data?: HistoryData; message?: string } | null
      if (!response.ok || !payload?.ok || !payload.data) throw new Error(payload?.message || '挂号费记录加载失败')
      if (requestId !== requestIdRef.current) return

      if (replace) {
        if (listRef.current) listRef.current.scrollTop = 0
        setFocus(payload.data.focusRecordId || null)
        if(!keepSummary)setSummary(payload.data.summary??null)
        snapshotRef.current=payload.data.snapshotAt??null
      }
      setBalance(payload.data.currentBalance)
      setPage(payload.data.page)
      setTotalPages(payload.data.totalPages)
      setRecords((previous) => {
        if (replace) return payload.data?.records || []
        const existingIds = new Set(previous.map((record) => record.id))
        return [...previous, ...(payload.data?.records || []).filter((record) => !existingIds.has(record.id))]
      })
    } catch (loadError) {
      if (requestId !== requestIdRef.current) return
      if (replace) setRecords([])
      setError(loadError instanceof Error ? loadError.message : '挂号费记录加载失败')
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false)
        setLoadingMore(false)
      }
    }
  }, [])

  // Use the actual visual viewport when available (including iOS 15.1 and
  // the on-screen keyboard); no document-wide resize or layout writes.
  useEffect(() => {
    if (!open) return
    const backdrop=backdropRef.current
    if (!backdrop) return
    const viewport=window.visualViewport
    let frame=0
    const update=()=>{
      frame=0
      if(!window.matchMedia('(max-width: 767px)').matches){
        backdrop.style.removeProperty('--fee-viewport-height')
        backdrop.style.removeProperty('--fee-viewport-top')
        delete backdrop.dataset.feeCompactViewport
        return
      }
      const unzoomed=!viewport||Math.abs(viewport.scale-1)<.01
      const height=unzoomed?(viewport?.height??window.innerHeight):window.innerHeight
      const top=unzoomed?(viewport?.offsetTop??0):0
      backdrop.style.setProperty('--fee-viewport-height',Math.max(0,height)+'px')
      backdrop.style.setProperty('--fee-viewport-top',Math.max(0,top)+'px')
      backdrop.dataset.feeCompactViewport=height<480?'true':'false'
    }
    const schedule=()=>{if(!frame)frame=window.requestAnimationFrame(update)}
    update()
    viewport?.addEventListener('resize',schedule)
    viewport?.addEventListener('scroll',schedule)
    window.addEventListener('resize',schedule)
    return()=>{
      if(frame)window.cancelAnimationFrame(frame)
      viewport?.removeEventListener('resize',schedule)
      viewport?.removeEventListener('scroll',schedule)
      window.removeEventListener('resize',schedule)
    }
  },[open])
  useEffect(() => {
    if (!open) {
      requestIdRef.current += 1
      setRecords([])
      setSummary(null)
      return
    }
    rangeRef.current = 'all'
    categoryRef.current='all'
    setCategory('all')
    customDateRef.current = ''
    setRange('all')
    setCustomDate('')
    setCalendarOpen(false)
    setCalendarMonth(getMonthKey(todayKey))
    setBalance(null)
    setRecords([])
    void loadPage(1, true, 'all', '',recordId,'all')
    return () => { requestIdRef.current += 1; controller.current?.abort() }
  }, [loadPage, open, todayKey, recordId])

  useEffect(() => {
    const list=listRef.current, row=rowRef.current
    if (!focus || !list || !row) return
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const center=list.scrollTop+row.getBoundingClientRect().top-list.getBoundingClientRect().top-(list.clientHeight-row.clientHeight)/2
    const target=Math.max(0,Math.min(list.scrollHeight-list.clientHeight,center))
    list.scrollTo({top:target,behavior:reduced?'auto':'smooth'})
    let frame=0, last=list.scrollTop, quiet=0
    const settled=()=>{
      if (Math.abs(list.scrollTop-target)<2) {setHighlight(focus); return}
      quiet=last===list.scrollTop ? quiet+1 : 0
      if(quiet>10) return // user interrupted the movement; don't animate offscreen
      last=list.scrollTop; frame=requestAnimationFrame(settled)
    }
    frame=requestAnimationFrame(settled)
    return ()=>cancelAnimationFrame(frame)
  },[focus])

  useEffect(() => {
    if (!open) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); onClose() }
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [onClose, open])

  function selectRange(nextRange: Exclude<HistoryRange, 'date'>) {
    rangeRef.current = nextRange
    customDateRef.current = ''
    setRange(nextRange)
    setCustomDate('')
    setCalendarOpen(false)
    void loadPage(1, true, nextRange, '')
  }

  function chooseDate(dateKey: string) {
    rangeRef.current = 'date'
    customDateRef.current = dateKey
    setRange('date')
    setCustomDate(dateKey)
    setCalendarMonth(getMonthKey(dateKey))
    setCalendarOpen(false)
    void loadPage(1, true, 'date', dateKey)
  }

  function selectCategory(value:RegistrationFeeCategoryFilter){
    categoryRef.current=value
    setCategory(value)
    void loadPage(1,true,rangeRef.current,customDateRef.current,null,value,Boolean(summary))
  }

  function openCalendar() {
    setCalendarMonth(getMonthKey(customDate || todayKey))
    setCalendarOpen((value) => !value)
  }

  function handleListScroll(event: UIEvent<HTMLDivElement>) {
    const element = event.currentTarget
    const closeToBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80
    if (closeToBottom && !loading && !loadingMore && page < totalPages) {
      void loadPage(page + 1, false)
    }
  }

  const calendarCells = useMemo(() => getCalendarCells(calendarMonth), [calendarMonth])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div ref={backdropRef} className="growth-fee-history-backdrop" role="presentation" onClick={onClose}>
      <section
        className="growth-fee-history-dialog" data-fee-entry={recordId ? true : undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby="growth-fee-history-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="growth-fee-history-header">
          <div>
            <h2 id="growth-fee-history-title">挂号费记录</h2>
            <p>{balance === null ? '加载中…' : `当前余额 ${balance}`}</p>
          </div>
          <button type="button" className="growth-fee-history-close" onClick={onClose} aria-label="关闭挂号费记录">×</button>
        </header>

        <RegistrationFeeHistoryFilters category={category} range={range} dateKey={customDate}
          onCategoryChange={selectCategory} onRangeChange={selectRange} onChooseDate={openCalendar} focusRecord={Boolean(focus)} />
        {calendarOpen ? (
          <div className="growth-fee-history-calendar" aria-label="选择记录日期">
            <div className="growth-fee-history-calendar-header">
              <button type="button" onClick={() => setCalendarMonth((value) => shiftMonth(value, -1))} aria-label="上个月">‹</button>
              <strong>{formatMonthLabel(calendarMonth)}</strong>
              <button type="button" onClick={() => setCalendarMonth((value) => shiftMonth(value, 1))} aria-label="下个月">›</button>
            </div>
            <div className="growth-fee-history-calendar-weekdays" aria-hidden="true">
              {['日', '一', '二', '三', '四', '五', '六'].map((weekday) => <span key={weekday}>{weekday}</span>)}
            </div>
            <div className="growth-fee-history-calendar-grid">
              {calendarCells.map((dateKey, index) => dateKey ? (
                <button
                  key={dateKey}
                  type="button"
                  data-today={dateKey === todayKey}
                  data-selected={dateKey === customDate}
                  aria-current={dateKey === todayKey ? 'date' : undefined}
                  aria-pressed={dateKey === customDate}
                  onClick={() => chooseDate(dateKey)}
                >
                  {Number(dateKey.slice(-2))}
                </button>
              ) : <span key={`empty-${index}`} aria-hidden="true" />)}
            </div>
          </div>
        ) : null}

        {!calendarOpen&&<RegistrationFeeSourceSummary category={category} summary={summary} range={range} dateKey={customDate}
          onCategoryChange={selectCategory} loading={loading}/>}
        <div ref={listRef} className="growth-fee-history-list" role="list" aria-busy={loading || loadingMore} onScroll={handleListScroll}>
          {loading ? <p className={records.length?"growth-fee-history-status fee-history-switch-notice":"growth-fee-history-status"} role="status">{records.length?"正在更新，以下为上次记录":"加载中…"}</p> : null}
          {!loading && !records.length && !error ? <p className="growth-fee-history-status">暂无挂号费记录</p> : null}
          <div className="fee-history-items" role="presentation" data-switching={loading&&records.length>0} aria-hidden={loading&&records.length>0||undefined}>
          {records.map((record) => (
            <article ref={focus===record.id ? rowRef : undefined} data-reward-focus={focus===record.id || undefined} data-reward-highlight={highlight===record.id || undefined} className="growth-fee-history-record" role="listitem" key={record.id}>
              <div className="growth-fee-history-record-main">
                <time dateTime={record.createdAt}>{formatRecordDateTime(record)}</time>
                <strong>{record.sourceLabel}</strong>
                {record.description ? <p>{record.description}</p> : null}
              </div>
              <span className={record.amount >= 0 ? 'is-positive' : 'is-negative'}>{record.amount >= 0 ? '+' : ''}{record.amount}{highlight===record.id && <i className="fee-notice-coins" aria-hidden="true"><i/><i/><i/></i>}</span>
            </article>
          ))}
          </div>
          {error ? <p className="growth-fee-history-error" role="alert">{error} <button type="button" onClick={()=>void loadPage(1,true,rangeRef.current,customDateRef.current,requestedRecordRef.current)}>重试</button></p> : null}
          {loadingMore ? <p className="growth-fee-history-status">加载更多…</p> : null}
          {!loading && !loadingMore && !error && records.length && page < totalPages ? <p className="growth-fee-history-status"><button type="button" onClick={()=>void loadPage(page+1,false)}>加载更多（也可上拉）</button></p> : null}
        </div>
      </section>
    </div>,
    document.body,
  )
}
