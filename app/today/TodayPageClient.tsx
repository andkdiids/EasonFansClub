'use client'

import Link from 'next/link'
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { ImageViewer } from '@/components/ImageViewer'
import { isTodayEventType, todayEventTypeLabels, todayEventTypes } from '@/lib/today'
import styles from './todayArchive.module.css'
import { formatCalendarDate, parseCalendarDate } from '@/lib/calendar-date'
import { todayImageFileKey } from '@/lib/today-image'
import { TodayImageUploader, uploadTodayImage, type TodayImageSelection, type TodayImageUploadStatus } from '@/components/TodayImageUploader'

export type TodayEventView = {
  id: string
  date: string
  year: number
  month: number
  day: number
  type: string
  title: string
  content: string
  imageUrl: string | null
  previewImageUrl?: string | null
  originalImageUrl?: string | null
  source: 'AUTO' | 'ADMIN'
  reference: string | null
  status: 'APPROVED'
  href: string | null
}


const emptyForm = { date: '', type: 'CUSTOM', title: '', content: '', reference: '' }
const emptySelection: TodayImageSelection = { file: null, removed: false }

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December']

function ArchiveDescription({ text }: { text: string }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const long = text.length > 200 || text.split('\n').length > 5
  return text ? <div className={styles.description}>
    <p id={id} className={long && !expanded ? styles.clamped : undefined}>{text}</p>
    {long && <button type="button" className={styles.textButton} aria-expanded={expanded} aria-controls={id}
      onClick={() => setExpanded((value) => !value)}>{expanded ? '收起正文' : '展开全文'}</button>}
  </div> : null
}

export function TodayPageClient({ month, day, year, initialEvents }: { month: number; day: number; year?: number; initialEvents: TodayEventView[] }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [uploadStatus, setUploadStatus] = useState<TodayImageUploadStatus>('idle')
  const [selection, setSelection] = useState<TodayImageSelection>(emptySelection)
  const [cachedUpload, setCachedUpload] = useState<{ key: string; url: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [form, setForm] = useState(emptyForm)
  const currentYear = year ?? parseCalendarDate(new Date()).year
  const groups = useMemo(() => {
    const ordered = [...initialEvents].sort((a, b) => b.year - a.year || b.date.localeCompare(a.date) || a.title.localeCompare(b.title, 'zh-CN'))
    const grouped = new Map<number, TodayEventView[]>()
    for (const event of ordered) {
      const existing = grouped.get(event.year)
      if (existing) existing.push(event)
      else grouped.set(event.year, [event])
    }
    return [...grouped]
  }, [initialEvents])
  const submissionButton = useRef<HTMLButtonElement>(null)
  const submissionTitle = useRef<HTMLHeadingElement>(null)

  function toggleSubmission(force?: boolean) {
    const show = force ?? !open
    setOpen(show)
    if (show) requestAnimationFrame(() => submissionTitle.current?.focus())
    else requestAnimationFrame(() => submissionButton.current?.focus({ preventScroll: true }))
  }

  function handleImageSelection(nextSelection: TodayImageSelection) {
    setSelection(nextSelection)
    setCachedUpload(null)
    setUploadStatus('idle')
    if (nextSelection.file) setError('')
  }

  function resetForm() {
    setForm(emptyForm)
    setSelection(emptySelection)
    setCachedUpload(null)
    setUploadStatus('idle')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (savingRef.current) return

    savingRef.current = true
    setSaving(true)
    setError('')
    setMessage('')

    try {
      let imageUrl: string | undefined
      if (selection.file) {
        const key = todayImageFileKey(selection.file)
        imageUrl = cachedUpload?.key === key ? cachedUpload.url : undefined
        if (!imageUrl) {
          setUploadStatus('uploading')
          imageUrl = await uploadTodayImage(selection.file)
          setCachedUpload({ key, url: imageUrl })
        }
        setUploadStatus('success')
      }

      const response = await fetch('/api/today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(imageUrl ? { ...form, imageUrl } : form),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok) {
        setError(data?.message || '提交失败，请稍后重试')
        return
      }

      setMessage(data?.message || '已提交，等待管理员审核。')
      toggleSubmission(false)
      resetForm()
    } catch (submitError) {
      if (selection.file) setUploadStatus('error')
      setError(submitError instanceof Error ? submitError.message : '提交失败，请稍后重试')
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  return (
    <main className={'site-page-main flat-page ' + styles.archive}>
      <header className={styles.masthead}>
        <time className={styles.date} dateTime={String(currentYear) + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0')}>
          <span aria-hidden="true">{MONTHS[month - 1]}</span>
          <strong aria-hidden="true">{String(day).padStart(2, '0')}</strong>
          <small>{month}月{day}日</small>
        </time>
        <div className={styles.intro}>
          <span className={styles.kicker}>EASON · 音乐档案</span>
          <h1>历史上的今天</h1>
          <p>在时间里，重遇那些熟悉的旋律。</p>
        </div>
        <button ref={submissionButton} type="button" onClick={() => toggleSubmission()} disabled={saving} aria-expanded={open}
          aria-controls={open ? 'today-submission' : undefined} className={styles.primary}>提交今日内容</button>
      </header>

      {message && <p role="status" className={styles.notice}>{message}</p>}
      {open && (
        <form id="today-submission" onSubmit={submit} className={styles.submission}>
          <h2 ref={submissionTitle} tabIndex={-1}>提交历史记录</h2>
          <p>补上一段与 Eason 有关的往事。一般投稿审核通过后才会公开。</p>
          {error && <p role="alert" className={styles.error}>{error}</p>}
          <fieldset disabled={saving}>
            <div className={styles.formGrid}>
              <label>事件日期<input required type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></label>
              <label>事件分类<select value={form.type} onChange={(event) => setForm({ ...form, type: event.target.value })}>
                {todayEventTypes.map((value) => <option key={value} value={value}>{todayEventTypeLabels[value]}</option>)}
              </select></label>
            </div>
            <div className={styles.field}><label htmlFor="today-title">标题</label><input id="today-title" aria-describedby="today-title-counter" required minLength={2} maxLength={160} placeholder="例如：某张唱片正式发行" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /><small className={styles.counter} id="today-title-counter">{form.title.length} / 160</small></div>
            <div className={styles.field}><label htmlFor="today-content">内容</label><textarea id="today-content" aria-describedby="today-content-counter" required minLength={5} maxLength={10000} placeholder="写下事件经过和相关背景" rows={5} value={form.content} onChange={(event) => setForm({ ...form, content: event.target.value })} /><small className={styles.counter} id="today-content-counter">{form.content.length} / 10000</small></div>
            <label>参考来源（选填）<input maxLength={500} value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} /></label>
            <TodayImageUploader disabled={saving} status={uploadStatus} onSelectionChange={handleImageSelection} />
          </fieldset>
          <div className={styles.actions}>
            <button type="submit" disabled={saving} className={styles.primary}>{saving ? '正在提交…' : '提交记录'}</button>
            <button type="button" disabled={saving} onClick={() => { toggleSubmission(false); resetForm(); setError('') }} className={styles.secondary}>取消</button>
          </div>
        </form>
      )}

      <section className={styles.records} aria-label="历史时间轴">
        <div className={styles.recordsHeading}><h2>这一天的记录</h2><span>{initialEvents.length} 条档案</span></div>
        {groups.length ? groups.map(([eventYear, events], groupIndex) => (
          <section className={styles.year} key={eventYear} aria-label={eventYear + ' 年'}>
            <h3>{eventYear}<small>年</small></h3>
            <div className={styles.yearEvents}>
              {events.map((item, index) => {
                const album = item.type === 'ALBUM' || item.type === 'ALBUM_RELEASE'
                const label = isTodayEventType(item.type) ? todayEventTypeLabels[item.type] : item.type
                const cover = item.imageUrl
                const anniversary = Math.max(0, currentYear - item.year)
                return <article key={item.id} className={styles.event + (cover ? ' ' + styles.hasCover : '')}>
                  {cover && item.imageUrl && <div className={album ? styles.album : styles.media}>
                    <ImageViewer src={item.imageUrl} alt={item.title}
                      previewSrc={item.previewImageUrl ?? undefined}
                      originalUrl={item.originalImageUrl ?? undefined}
                      loading={groupIndex === 0 && index === 0 ? 'eager' : 'lazy'}
                      buttonClassName={styles.coverButton} imageClassName={styles.coverImage} />
                  </div>}
                  <div className={styles.eventBody}>
                    <div className={styles.meta}>
                      <span>{label}</span><time dateTime={item.date}>{formatCalendarDate(item.date)}</time>
                      <span className={styles.anniversary}>{anniversary} 周年</span>
                    </div>
                    <h4>{item.title}</h4>
                    <ArchiveDescription text={item.content} />
                    {(item.reference || item.href) && <footer>
                      {item.reference && <span>来源：{item.reference}</span>}
                      {item.href && <Link href={item.href} prefetch={false} className={styles.textButton}>
                        {album ? '查看专辑' : item.type === 'CONCERT' ? '查看演出资料' : '查看相关资料'} <span aria-hidden="true">↗</span>
                      </Link>}
                    </footer>}
                  </div>
                </article>
              })}
            </div>
          </section>
        )) : <div className={styles.empty}>
          <h3>这一天的故事，还等待被记下。</h3>
          <p>暂无已收录的档案。你可以提交一条与 Eason 有关的历史记录。</p>
          {!open && <button type="button" className={styles.secondary} onClick={() => toggleSubmission(true)}>提交今日内容</button>}
        </div>}
      </section>
    </main>
  )
}
