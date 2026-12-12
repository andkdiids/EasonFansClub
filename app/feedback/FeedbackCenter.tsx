'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { BackButton } from '@/components/BackButton'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { FeedbackImageUploader, type UploadedFeedbackAttachment } from '@/components/FeedbackImageUploader'
import { ReplyLengthCounter } from '@/components/ReplyLengthCounter'
import { FEEDBACK_DESCRIPTION_MAX_LENGTH, FEEDBACK_DESCRIPTION_MIN_LENGTH, FEEDBACK_DESCRIPTION_TOO_LONG_ERROR } from '@/lib/feedback'
import { getReplyLengthMetrics, replyTooLongMessage } from '@/lib/reply-length'
import { toPublicMediaUrl } from '@/lib/media-url'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { createUUID } from '@/lib/utils/uuid'

type Attachment = { id?: string; url: string; mimeType?: string | null }
type FeedbackReply = {
  id: string
  content: string
  authorRole: string
  createdAt: string
  author: { uid: number; nickname: string; avatarUrl?: string | null }
  attachments: Attachment[]
}
type FeedbackItem = {
  id: string
  title: string
  type: string
  typeLabel: string
  status: string
  statusLabel: string
  userUnread: boolean
  adminUnread: boolean
  content?: string
  contact?: string | null
  createdAt: string
  updatedAt: string
  lastReplyAt?: string | null
  attachments?: Attachment[]
  replies?: FeedbackReply[]
}
type ChangelogItem = {
  id: string
  version: string
  title: string
  content: string
  typeLabel: string
  isMajor: boolean
  publishedAt?: string | null
}

const typeOptions = [
  ['BUG', '问题反馈'],
  ['FEATURE', '功能建议'],
  ['EXPERIENCE', '体验建议'],
  ['ACCOUNT', '账号问题'],
  ['OTHER', '其他'],
]

const statusOptions = [
  ['', '全部状态'],
  ['PENDING', '未处理'],
  ['PROCESSING', '处理中'],
  ['REPLIED', '已回复'],
  ['COMPLETED', '已完成'],
]

function formatTime(value?: string | null) {
  if (!value) return '暂无'
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function FeedbackCenter({ initialFeedbackId, initialFocusId, initialNotificationEntry = false, initialTab = 'feedback' }: { initialFeedbackId?: string; initialFocusId?: string; initialNotificationEntry?: boolean; initialTab?: 'feedback' | 'changelog' }) {
  const router = useRouter()
  const [tab, setTab] = useState<'feedback' | 'changelog'>(initialTab)
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([])
  const [selectedId, setSelectedId] = useState(initialFeedbackId || '')
  const [notificationEntryTicket, setNotificationEntryTicket] = useState(initialNotificationEntry ? initialFeedbackId : undefined)
  const preserveSiblingNotifications = selectedId === notificationEntryTicket
  const [detail, setDetail] = useState<FeedbackItem | null>(null)
  const [changelogs, setChangelogs] = useState<ChangelogItem[]>([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [replying, setReplying] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [form, setForm] = useState({ title: '', type: 'BUG', description: '', contact: '' })
  const [reply, setReply] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [attachments, setAttachments] = useState<UploadedFeedbackAttachment[]>([])
  const [replyAttachments, setReplyAttachments] = useState<UploadedFeedbackAttachment[]>([])
  const [uploadingCreate, setUploadingCreate] = useState(false)
  const createAttachmentsRef = useRef<UploadedFeedbackAttachment[]>([])
  const createUploadBusyRef = useRef(false)
  const createSubmitBusyRef = useRef(false)
  const [uploadingReply, setUploadingReply] = useState(false)
  const [uploadReset, setUploadReset] = useState(0)
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null)
  function newFeedbackRequestKey() {
    try { return createUUID() } catch { return '' }
  }
  const feedbackIdempotencyKey = useRef(newFeedbackRequestKey())

  const selected = useMemo(() => feedbacks.find((item) => item.id === selectedId), [feedbacks, selectedId])

  useEffect(() => {
    const syncHash = () => {
      if (window.location.hash === '#updates') setTab('changelog')
    }
    syncHash()
    window.addEventListener('hashchange', syncHash)
    return () => window.removeEventListener('hashchange', syncHash)
  }, [])

  useEffect(() => {
    loadFeedbacks()
    loadChangelogs()
  }, [])

  useEffect(() => {
    if (selectedId) loadDetail(selectedId, preserveSiblingNotifications)
  }, [selectedId, preserveSiblingNotifications])

  useEffect(() => {
    const onRealtimeEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ changed?: string[]; source?: string }>).detail
      if (detail?.source !== 'fallback' && !detail?.changed?.includes('feedback')) return
      void loadFeedbacks()
      if (selectedId) void loadDetail(selectedId, preserveSiblingNotifications)
    }
    window.addEventListener('realtime:event', onRealtimeEvent)
    return () => window.removeEventListener('realtime:event', onRealtimeEvent)
  }, [selectedId, preserveSiblingNotifications])

  async function requestJson(url: string, init?: RequestInit) {
    const response = await fetch(url, init)
    const data = await response.json().catch(() => null)
    if (!response.ok) throw new Error(data?.message || data?.error || '操作失败，请稍后重试')
    return data
  }

  async function loadFeedbacks() {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (statusFilter) params.set('status', statusFilter)
      const data = await requestJson(`/api/feedback?${params.toString()}`)
      setFeedbacks(data.feedbacks || [])
      if (!selectedId && data.feedbacks?.[0]) setSelectedId(data.feedbacks[0].id)
    } catch (err) {
      setError(err instanceof Error ? err.message : '反馈列表加载失败')
    } finally {
      setLoading(false)
    }
  }

  async function loadDetail(id: string, preserveNotifications: boolean) {
    try {
      const query = preserveNotifications ? '?notificationEntry=1' : ''
      const data = await requestJson(`/api/feedback/${encodeURIComponent(id)}${query}`)
      setDetail(data.feedback)
      setFeedbacks((current) => current.map((item) => (item.id === id ? { ...item, ...data.feedback } : item)))
      window.dispatchEvent(new Event('unread-summary:refresh'))
    } catch (err) {
      setError(err instanceof Error ? err.message : '反馈详情加载失败')
    }
  }

  async function loadChangelogs() {
    try {
      const data = await requestJson('/api/changelog')
      setChangelogs(data.changelogs || [])
    } catch {
      setChangelogs([])
    }
  }

  async function submitFeedback(event: FormEvent) {
    event.preventDefault()
    if (createSubmitBusyRef.current || createUploadBusyRef.current) return
    const selectedAttachments = createAttachmentsRef.current
    setFieldErrors({})
    if (form.description.length > FEEDBACK_DESCRIPTION_MAX_LENGTH) {
      const message = '反馈内容过长，请减少部分文字后再提交'
      setFieldErrors({ description: message })
      setError(message)
      descriptionRef.current?.focus()
      return
    }
    if (!form.title.trim()) {
      setFieldErrors({ title: '请填写反馈标题' })
      setError('请填写反馈标题')
      return
    }
    if (form.description.trim().length < FEEDBACK_DESCRIPTION_MIN_LENGTH && !selectedAttachments.length) {
      setFieldErrors({ description: `反馈描述至少需要 ${FEEDBACK_DESCRIPTION_MIN_LENGTH} 个字` })
      setError(`反馈描述至少需要 ${FEEDBACK_DESCRIPTION_MIN_LENGTH} 个字`)
      return
    }
    createSubmitBusyRef.current = true
    setSubmitting(true)
    setError('')
    setMessage('')
    try {
      if (!feedbackIdempotencyKey.current) feedbackIdempotencyKey.current = newFeedbackRequestKey()
      if (!feedbackIdempotencyKey.current) throw new Error('暂时无法完成操作，请稍后重试。')
      const data = await requestJson('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': feedbackIdempotencyKey.current },
        body: JSON.stringify({ ...form, attachments: selectedAttachments }),
      })
      setFeedbacks((items) => [data.feedback, ...items])
      setSelectedId(data.feedback.id)
      setDetail(data.feedback)
      setForm({ title: '', type: 'BUG', description: '', contact: '' })
      createAttachmentsRef.current = []
      setAttachments([])
      setUploadReset((value) => value + 1)
      feedbackIdempotencyKey.current = newFeedbackRequestKey()
      setMessage('反馈已提交')
      router.replace(`/feedback/${data.feedback.id}`)
    } catch (err) {
      if (err instanceof Error && err.message === FEEDBACK_DESCRIPTION_TOO_LONG_ERROR) {
        const message = '反馈内容过长，请修改后重新提交'
        setFieldErrors({ description: message })
        setError(message)
        descriptionRef.current?.focus()
      } else {
        setError(err instanceof Error ? err.message : '提交失败')
      }
    } finally {
      createSubmitBusyRef.current = false
      setSubmitting(false)
    }
  }

  async function submitReply(event: FormEvent) {
    event.preventDefault()
    if (!detail || replying || uploadingReply) return
    const replyLength = getReplyLengthMetrics(reply)
    if (replyLength.exceededBy > 0) {
      setError(replyTooLongMessage(replyLength))
      return
    }
    setReplying(true)
    setError('')
    setMessage('')
    try {
      const data = await requestJson(`/api/feedback/${detail.id}/replies`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: reply, attachments: replyAttachments }),
      })
      setDetail(data.feedback)
      setFeedbacks((items) => items.map((item) => (item.id === data.feedback.id ? { ...item, ...data.feedback } : item)))
      setReply('')
      setReplyAttachments([])
      setUploadReset((value) => value + 1)
      setMessage('回复已发送')
    } catch (err) {
      setError(err instanceof Error ? err.message : '回复失败')
    } finally {
      setReplying(false)
    }
  }

  return (
    <main className="site-page-main flat-page mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-5 sm:py-8">
      {initialFeedbackId ? <BackButton fallbackHref="/feedback" /> : null}
      <section className="rounded-[28px] border border-sky-100 bg-white/85 p-5 shadow-sm sm:p-7">
        <p className="text-sm font-black uppercase tracking-[0.18em] text-brand-700">Feedback</p>
        <h1 className="mt-2 text-3xl font-black text-brand-950">反馈与更新</h1>
        <div className="mt-5 flex gap-2">
          <button onClick={() => { setTab('feedback'); router.replace('/feedback') }} className={`rounded-none border-b-2 px-4 py-2 text-sm font-black ${tab === 'feedback' ? 'border-brand-700 text-brand-700' : 'border-transparent text-slate-500'}`}>意见反馈</button>
          <button onClick={() => { setTab('changelog'); router.replace('/feedback?tab=updates') }} className={`rounded-none border-b-2 px-4 py-2 text-sm font-black ${tab === 'changelog' ? 'border-brand-700 text-brand-700' : 'border-transparent text-slate-500'}`}>更新日志</button>
          <button onClick={() => document.getElementById('feedback-create-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' })} className="rounded-sm bg-brand-700 px-4 py-2 text-sm font-black text-white">提交反馈</button>
        </div>
      </section>

      {message ? <p className="rounded-2xl bg-emerald-50 px-4 py-2 text-sm font-black text-emerald-700">{message}</p> : null}
      {error ? <p className="rounded-2xl bg-red-50 px-4 py-2 text-sm font-black text-red-600">{error}</p> : null}

      {tab === 'feedback' ? (
        <section className="grid gap-5 md:grid-cols-[360px_1fr]">
          <div className="space-y-4">
            <form id="feedback-create-form" onSubmit={submitFeedback} className="rounded-[24px] border border-sky-100 bg-white/88 p-5 shadow-sm">
              <h2 className="text-xl font-black text-brand-950">新建反馈</h2>
              <input value={form.title} maxLength={80} required onChange={(e) => setForm({ ...form, title: e.target.value })} className="mt-4 w-full rounded-2xl border border-sky-100 px-4 py-2 text-sm font-bold outline-none" placeholder="标题" />
              {fieldErrors.title ? <p className="mt-1 text-xs font-bold text-red-600">{fieldErrors.title}</p> : null}
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="mt-3 w-full rounded-2xl border border-sky-100 px-4 py-2 text-sm font-bold outline-none">
                {typeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <textarea ref={descriptionRef} value={form.description} maxLength={FEEDBACK_DESCRIPTION_MAX_LENGTH} required={!attachments.length} onChange={(e) => setForm({ ...form, description: e.target.value })} className="mt-3 min-h-32 w-full rounded-2xl border border-sky-100 px-4 py-2 text-sm font-bold outline-none" placeholder="详细描述" />
              <p aria-live="polite" className={`mt-1 text-xs font-bold ${form.description.length > FEEDBACK_DESCRIPTION_MAX_LENGTH ? 'text-red-600' : form.description.trim().length < FEEDBACK_DESCRIPTION_MIN_LENGTH ? 'text-orange-600' : 'text-emerald-600'}`}>{form.description.length} / {FEEDBACK_DESCRIPTION_MAX_LENGTH} 字<span className="ml-2">{attachments.length ? '可只提交图片' : `至少 ${FEEDBACK_DESCRIPTION_MIN_LENGTH} 字，或添加图片`}</span></p>
              {fieldErrors.description ? <p className="mt-1 text-xs font-bold text-red-600">{fieldErrors.description}</p> : null}
              <input value={form.contact} maxLength={120} onChange={(e) => setForm({ ...form, contact: e.target.value })} className="mt-3 w-full rounded-2xl border border-sky-100 px-4 py-2 text-sm font-bold outline-none" placeholder="联系方式（选填，仅本人和管理员可见）" />
              <div className="mt-3"><FeedbackImageUploader key={`create-${uploadReset}`} disabled={submitting} onChange={(items) => { createAttachmentsRef.current = items; setAttachments(items) }} onBusyChange={(busy) => { createUploadBusyRef.current = busy; setUploadingCreate(busy) }} /></div>
              <button disabled={submitting || uploadingCreate || !form.title.trim() || (form.description.trim().length < FEEDBACK_DESCRIPTION_MIN_LENGTH && !attachments.length)} className="mt-4 w-full rounded-full bg-brand-950 px-4 py-2 text-sm font-black text-white disabled:opacity-60">{submitting ? '提交中...' : uploadingCreate ? '请等待图片上传完成' : '提交反馈'}</button>
            </form>

            <div className="rounded-[24px] border border-sky-100 bg-white/88 p-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2">
                <h2 className="text-lg font-black text-brand-950">我的反馈</h2>
                <button onClick={loadFeedbacks} className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-black text-brand-700">重新加载</button>
              </div>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="mb-3 w-full rounded-2xl border border-sky-100 px-4 py-2 text-sm font-bold outline-none">
                {statusOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <button onClick={loadFeedbacks} className="mb-3 w-full rounded-full bg-brand-950 px-4 py-2 text-sm font-black text-white">筛选反馈</button>
              {loading ? <p className="p-3 text-sm font-bold text-slate-500">加载中...</p> : null}
              {!loading && !feedbacks.length ? <p className="rounded-2xl bg-sky-50 p-4 text-sm font-bold text-slate-500">还没有反馈。遇到问题或有好点子时，可以从上方提交给管理员。</p> : null}
              {feedbacks.map((item) => (
                <button key={item.id} onClick={() => { setNotificationEntryTicket(undefined); setSelectedId(item.id) }} className={`mb-2 w-full rounded-2xl p-3 text-left transition ${selectedId === item.id ? 'bg-sky-100' : 'bg-sky-50/70 hover:bg-sky-50'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-black text-brand-950">{item.title}</p>
                    {item.userUnread ? <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-500" /> : null}
                  </div>
                  <p className="mt-1 text-xs font-bold text-slate-500">{item.typeLabel} · {item.statusLabel}</p>
                  <p className="mt-1 text-xs font-bold text-slate-400">创建：{formatTime(item.createdAt)}</p>
                  <p className="mt-1 text-xs font-bold text-slate-400">更新：{formatTime(item.updatedAt)}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-[24px] border border-sky-100 bg-white/88 p-5 shadow-sm">
            {detail || selected ? (
              <FeedbackThread detail={detail || selected!} focusId={initialFocusId} reply={reply} setReply={setReply} setReplyAttachments={setReplyAttachments} setUploadingReply={setUploadingReply} uploadReset={uploadReset} submitReply={submitReply} replying={replying} uploadingReply={uploadingReply} />
            ) : (
              <div className="grid min-h-80 place-items-center text-sm font-bold text-slate-500">选择一条反馈查看详情</div>
            )}
          </div>
        </section>
      ) : (
        <section className="space-y-4">
          {changelogs.length === 0 ? <p className="rounded-2xl bg-white/85 p-6 text-sm font-bold text-slate-500">暂无已发布更新日志。</p> : null}
          {changelogs.map((item) => (
            <article key={item.id} className="rounded-[24px] border border-sky-100 bg-white/88 p-5 shadow-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-brand-950 px-3 py-1 text-xs font-black text-white">{item.version}</span>
                <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-black text-brand-700">{item.typeLabel}</span>
                {item.isMajor ? <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-black text-amber-700">重大更新</span> : null}
              </div>
              <h2 className="mt-3 text-2xl font-black text-brand-950">{item.title}</h2>
              <p className="mt-1 text-xs font-bold text-slate-400">{formatTime(item.publishedAt)}</p>
              <div className="mt-4 whitespace-pre-wrap text-sm font-bold leading-7 text-slate-600">{item.content}</div>
            </article>
          ))}
        </section>
      )}
    </main>
  )
}

function FeedbackThread({
  detail,
  focusId,
  reply,
  setReply,
  setReplyAttachments,
  setUploadingReply,
  uploadReset,
  submitReply,
  replying,
  uploadingReply,
}: {
  detail: FeedbackItem
  focusId?: string
  reply: string
  setReply: (value: string) => void
  setReplyAttachments: (attachments: UploadedFeedbackAttachment[]) => void
  setUploadingReply: (busy: boolean) => void
  uploadReset: number
  submitReply: (event: FormEvent) => Promise<void>
  replying: boolean
  uploadingReply: boolean
}) {
  const isClosed = detail.status === 'RESOLVED' || detail.status === 'CLOSED'
  const replyLength = getReplyLengthMetrics(reply)
  const focusMissing = Boolean(focusId && !(detail.replies || []).some((item) => item.id === focusId))
  useEffect(() => {
    if (!focusId || focusMissing) return
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(`feedback-reply-${focusId}`)
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      target?.classList.add('notification-focus-target')
    })
    const timer = window.setTimeout(() => document.getElementById(`feedback-reply-${focusId}`)?.classList.remove('notification-focus-target'), 2600)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [focusId, focusMissing])
  return (
    <div className="space-y-5">
      <div className="border-b border-sky-100 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-sky-50 px-3 py-1 text-xs font-black text-brand-700">{detail.typeLabel}</span>
          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-black text-slate-600">{detail.statusLabel}</span>
        </div>
        <h2 className="mt-3 text-2xl font-black text-brand-950">{detail.title}</h2>
        <p className="mt-2 text-xs font-bold text-slate-500">创建：{formatTime(detail.createdAt)} · 更新：{formatTime(detail.updatedAt)}</p>
        {detail.contact ? <p className="mt-3 rounded-2xl bg-sky-50 px-4 py-2 text-xs font-black text-brand-700">联系方式：{detail.contact}</p> : null}
      </div>

      <div className="space-y-3">
        {focusMissing ? <p className="rounded-sm border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-black text-amber-800">该内容已被删除或无法查看</p> : null}
        {(detail.replies || []).map((item) => (
          <div key={item.id} id={`feedback-reply-${item.id}`} className={`scroll-mt-20 rounded-2xl p-4 ${item.authorRole === 'ADMIN' ? 'bg-brand-50' : 'bg-sky-50/70'}`}>
            <div className="flex items-center gap-2 text-xs font-black text-slate-500">
              <Avatar user={item.author} />
              <span>{item.author.nickname}</span>
              <span>UID {String(item.author.uid).padStart(5, '0')}</span>
              <span>{item.authorRole === 'ADMIN' ? '管理员' : '用户'}</span>
              <span>{formatTime(item.createdAt)}</span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm font-bold leading-7 text-slate-700">{item.content}</p>
            <AttachmentGrid attachments={item.attachments} />
          </div>
        ))}
      </div>

      {!isClosed ? (
        <form onSubmit={submitReply} className="space-y-3">
          <textarea value={reply} onChange={(e) => setReply(e.target.value)} className="min-h-28 w-full rounded-2xl border border-sky-100 px-4 py-2 text-sm font-bold outline-none" placeholder="继续补充说明或回复管理员" />
          <ReplyLengthCounter value={reply} />
          <FeedbackImageUploader key={`reply-${uploadReset}-${detail.id}`} onChange={setReplyAttachments} onBusyChange={setUploadingReply} />
          <button disabled={replying || uploadingReply || replyLength.exceededBy > 0 || !reply.trim()} className="rounded-full bg-brand-950 px-5 py-2 text-sm font-black text-white disabled:opacity-60">{replying ? '发送中...' : uploadingReply ? '请等待图片上传完成' : '发送回复'}</button>
        </form>
      ) : (
        <p className="rounded-2xl bg-slate-50 px-4 py-2 text-sm font-black text-slate-500">该反馈已完成，不能继续追加。如需继续沟通，请提交新的反馈。</p>
      )}
    </div>
  )
}

function Avatar({ user }: { user: { uid: number; nickname: string; avatarUrl?: string | null } }) {
  const avatarUrl = publicImageVariantUrl(user.avatarUrl, 'avatar-md') || user.avatarUrl
  return (
    <span className="grid h-7 w-7 place-items-center overflow-hidden rounded-full bg-brand-950 text-[10px] text-white">
      {avatarUrl ? <img src={avatarUrl} alt={user.nickname} className="h-full w-full object-cover" loading="lazy" /> : String(user.uid).padStart(5, '0').slice(0, 1)}
    </span>
  )
}

function AttachmentGrid({ attachments }: { attachments: Attachment[] }) {
  const visible = attachments.filter((item) => item.url).map((item) => ({ ...item, url: toPublicMediaUrl(item.url) || item.url }))
  if (!visible.length) return null
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
      {visible.map((item) => (
        <Link key={item.id || item.url} href={item.url} target="_blank" className="block overflow-hidden rounded-2xl bg-white">
          <img src={publicImageVariantUrl(item.url, 'card') || item.url} alt="反馈附件" className="h-28 w-full object-cover" loading="lazy" />
        </Link>
      ))}
    </div>
  )
}
