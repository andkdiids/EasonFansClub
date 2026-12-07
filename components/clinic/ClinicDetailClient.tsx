'use client'

import { useClinicSubmission } from './useClinicSubmission'

import Link from 'next/link'
import { clinicReadingBody, clinicReadingTitle } from './clinicReadingTitle'
import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { UiIcon } from '@/components/UiIcon'
import { confirmSessionForAction } from '@/lib/client-auth'
import { parseClinicIdentityMode } from '@/lib/clinic-config'
import { ShareButton } from '@/components/share/ShareButton'
import { canonicalShareUrl, type ShareCardData } from '@/lib/share-card'
import { appendAspirinClinicListRestoreParam, updateAspirinClinicListHistoryState } from '@/lib/clinic-scroll-state'
import { countReplyCharacters, getReplyLengthMetrics, replyTooLongMessage, REPLY_MAX_LENGTH } from '@/lib/reply-length'
import { ASPIRIN_MIN_LENGTH } from '@/lib/aspirin-badge-config'
import { getAspirinConsultationLength } from '@/lib/aspirin-consultation'
import type { ClinicPublicConsultation, ClinicPublicRecordDetail } from '@/lib/clinic-service'
import { EmojiPicker } from '@/components/EmojiPicker'
import { ReplyLengthCounter } from '@/components/ReplyLengthCounter'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { ClinicIdentityBadge } from './ClinicIdentityBadge'
import { ClinicEditForm } from './ClinicEditForm'
import { ClinicItemMenu } from './ClinicItemMenu'
import { ClinicReportDialog } from './ClinicReportDialog'
import { ClinicTime } from './ClinicTime'
import { clinicWebDisplayHeaders } from '@/lib/clinic-display'

function updateConsultation(items: ClinicPublicConsultation[], id: string, update: (item: ClinicPublicConsultation) => ClinicPublicConsultation): ClinicPublicConsultation[] {
  return items.map((item) => item.id === id ? update(item) : { ...item, replies: updateConsultation(item.replies, id, update) })
}

function findConsultation(items: ClinicPublicConsultation[], id: string): ClinicPublicConsultation | null {
  for (const item of items) {
    if (item.id === id) return item
    const nested = findConsultation(item.replies, id)
    if (nested) return nested
  }
  return null
}

function findParentName(items: ClinicPublicConsultation[], id: string) {
  const item = findConsultation(items, id)
  return item?.author?.displayName || '这位医师'
}

function scrollToConsultationComposer() {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  document.getElementById('clinic-consultation-composer')?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth', block: 'center' })
}

function notifyAspirinBadgeProgressChanged() {
  window.dispatchEvent(new Event('eason-badge-progress-updated'))
}

export function ClinicDetailClient({ record: initialRecord, isAuthenticated, initialFocusId, returnHref }: Readonly<{ record: ClinicPublicRecordDetail; isAuthenticated: boolean; initialFocusId?: string | null; returnHref?: string | null }>) {
  const submission = useClinicSubmission()
  const router = useRouter()
  const [record, setRecord] = useState(initialRecord)
  const [identityMode, setIdentityMode] = useState<'PUBLIC' | 'ANONYMOUS'>('PUBLIC')
  const [draft, setDraft] = useState('')
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [pending, setPending] = useState<Set<string>>(new Set())
  const [reaction, setReaction] = useState<{ key: string; sequence: number } | null>(null)
  const reactionSequence = useRef(0)
  const mutationLock = useRef<string | null>(null)
  const [newId, setNewId] = useState('')
  const [jumpId, setJumpId] = useState('')
  const [editingRecord, setEditingRecord] = useState(false)
  const [composerError, setComposerError] = useState('')
  const [actionError, setActionError] = useState('')
  const [sendFeedback, setSendFeedback] = useState('')
  const [reportTarget, setReportTarget] = useState<{ recordId: string } | { consultationId: string } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<{ type: 'record' } | { type: 'consultation'; item: ClinicPublicConsultation } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const focusId = useMemo(() => jumpId || initialFocusId || '', [initialFocusId, jumpId])
  const returnLinkHref = returnHref ? appendAspirinClinicListRestoreParam(returnHref) : '/clinic'

  useEffect(() => {
    // Do not let a custom list state copied by a router implementation leak into
    // the detail history entry or into a later fresh visit to /clinic.
    window.history.replaceState(updateAspirinClinicListHistoryState(window.history.state, null), '', window.location.href)
    document.documentElement.dataset.clinicDetailV3 = 'true'
    return () => { delete document.documentElement.dataset.clinicDetailV3 }
  }, [])

  useEffect(() => {
    if (!focusId) return
    const frame = window.requestAnimationFrame(() => document.getElementById(`clinic-consultation-${focusId}`)?.scrollIntoView({ block: 'center' }))
    return () => window.cancelAnimationFrame(frame)
  }, [focusId])

  function focusConsultationComposer() {
    scrollToConsultationComposer()
    composerRef.current?.focus({ preventScroll: true })
  }

  function handleReturnToClinic(event: MouseEvent<HTMLAnchorElement>) {
    if (!returnHref || window.history.length <= 1 || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    router.back()
  }

  async function requireLogin() {
    if (isAuthenticated) return true
    return confirmSessionForAction('clinic.detail.action', window.location.pathname)
  }

  function reserveAction(key: string) {
    if (mutationLock.current) return false
    mutationLock.current = key
    setPending(new Set([key]))
    setActionError('')
    return true
  }

  function releaseAction() {
    mutationLock.current = null
    setPending(new Set())
  }

  async function toggleRecordAspirin() {
    const key = 'record-aspirin'
    if (!reserveAction(key)) return
    const active = record.viewerHasAspirin
    try {
      if (!(await requireLogin())) return
      const response = await fetch(`/api/clinic/${record.id}/aspirin`, { method: active ? 'DELETE' : 'POST' })
      const body = await response.json().catch(() => null) as { ok?: boolean; data?: { count?: number }; message?: string }
      if (!response.ok || !body?.ok) throw new Error(body?.message || '药效没有记录下来，稍后再试。')
      const count = body.data?.count
      setRecord(current => ({ ...current, viewerHasAspirin: !active, aspirinCount: typeof count === 'number' ? count : Math.max(0, current.aspirinCount + (active ? -1 : 1)) }))
      setReaction({ key, sequence: ++reactionSequence.current })
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '药效没有记录下来，稍后再试。')
    } finally {
      releaseAction()
    }
  }

  async function toggleConsultationReaction(item: ClinicPublicConsultation, type: 'aspirin' | 'mouthpiece') {
    const key = type + ':' + item.id
    if (!reserveAction(key)) return
    const active = type === 'aspirin' ? item.viewerHasAspirin : item.viewerHasMouthpiece
    const fallback = type === 'aspirin' ? '药效没有记录下来，稍后再试。' : '认同没有记录下来，稍后再试。'
    try {
      if (!(await requireLogin())) return
      const response = await fetch('/api/clinic/consultations/' + item.id + '/' + type, { method: active ? 'DELETE' : 'POST' })
      const body = await response.json().catch(() => null) as { ok?: boolean; data?: { count?: number; recordCount?: number }; message?: string }
      if (!response.ok || !body?.ok) throw new Error(body?.message || fallback)
      const { count, recordCount } = body.data || {}
      const nextCount = (value: number) => typeof count === 'number' ? count : Math.max(0, value + (active ? -1 : 1))
      setRecord(current => ({
        ...current,
        mouthpieceCount: type === 'mouthpiece' ? (typeof recordCount === 'number' ? recordCount : Math.max(0, current.mouthpieceCount + (active ? -1 : 1))) : current.mouthpieceCount,
        consultations: updateConsultation(current.consultations, item.id, value => type === 'aspirin'
          ? { ...value, viewerHasAspirin: !active, aspirinCount: nextCount(value.aspirinCount) }
          : { ...value, viewerHasMouthpiece: !active, mouthpieceCount: nextCount(value.mouthpieceCount) }),
      }))
      setReaction({ key, sequence: ++reactionSequence.current })
      if (type === 'mouthpiece') {
        // Read the server's official best reply; never reproduce ranking in the UI.
        const latest = await fetch('/api/clinic/' + encodeURIComponent(record.id), { cache: 'no-store', headers: clinicWebDisplayHeaders }).then(r => r.ok ? r.json() : null).catch(() => null)
        if (latest?.data?.record && !('unavailable' in latest.data.record)) {
          setRecord(current => ({ ...current, bestMouthpiece: latest.data.record.bestMouthpiece }))
        }
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : fallback)
    } finally {
      releaseAction()
    }
  }

  async function submitConsultation() {
    if (mutationLock.current) return
    setSendFeedback('')
    setComposerError('')
    const length = getReplyLengthMetrics(draft)
    if (length.exceededBy > 0) {
      setComposerError(replyTooLongMessage(length, '会诊内容'))
      return
    }
    const isAspirinConsultation = record.category === 'ASK_DOCTORS'
    const actualLength = isAspirinConsultation
      ? getAspirinConsultationLength(draft)
      : length.content.replace(/\s/gu, '').length
    if (isAspirinConsultation && actualLength < ASPIRIN_MIN_LENGTH) {
      setComposerError(`阿士匹灵有效会诊至少需要 ${ASPIRIN_MIN_LENGTH} 个有效字符。`)
      return
    }
    if (!isAspirinConsultation && actualLength < 2) {
      setComposerError('会诊内容至少需要 2 个有效字符。')
      return
    }
    if (!reserveAction('send')) return
    setSending(true)
    try {
      if (!(await requireLogin())) return
      const payload = JSON.stringify({ content: draft, identityMode, parentId: replyTo })
      const response = await fetch(`/api/clinic/${record.id}/consultations`, {
        method: 'POST',
        headers: { ...submission.headersFor(payload), ...clinicWebDisplayHeaders },
        body: payload,
      })
      const body = await response.json().catch(() => null) as { ok?: boolean; data?: { record?: ClinicPublicRecordDetail; consultationId?: string }; message?: string }
      if (!response.ok || !body?.ok || !body.data?.record || 'unavailable' in body.data.record) throw new Error(body?.message || '会诊提交失败，请稍后再试。')
      submission.clear()
      setNewId(body.data.consultationId || '')
      setRecord(body.data.record)
      // The response is committed on the server before this signal is emitted;
      // badge details use their no-store endpoint to read the live clinic stream.
      notifyAspirinBadgeProgressChanged()
      setSendFeedback(replyTo ? '回复已发送。' : '会诊已发送。')
      setDraft('')
      setReplyTo(null)
    } catch (error) {
      setComposerError(error instanceof Error ? error.message : '会诊提交失败，请稍后再试。')
    } finally {
      setSending(false)
      releaseAction()
    }
  }

  async function performDeleteRecord() {
    if (!reserveAction('delete')) return
    setDeleting(true)
    setActionError('')
    try {
      const response = await fetch(`/api/clinic/${record.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: record.canModerateDelete ? '管理员删除违规病历' : undefined }),
      })
      const body = await response.json().catch(() => null) as { ok?: boolean; message?: string }
      if (!response.ok || !body?.ok) throw new Error(body?.message || '病历删除失败，请稍后再试。')
      setDeleteTarget(null)
      // Return to the clinic list (preserving the caller's page/filter state)
      // instead of reloading the now-unavailable detail URL.
      window.location.assign(returnLinkHref)
    } catch (error) {
      setDeleteTarget(null)
      setActionError(error instanceof Error ? error.message : '病历删除失败，请稍后再试。')
      setDeleting(false)
      releaseAction()
    }
  }

  async function performDeleteConsultation(item: ClinicPublicConsultation) {
    if (!reserveAction('delete')) return
    setDeleting(true)
    setActionError('')
    try {
      const response = await fetch(`/api/clinic/consultations/${item.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: item.canModerateDelete ? '管理员删除违规问诊回复' : undefined }),
      })
      const body = await response.json().catch(() => null) as { ok?: boolean; message?: string }
      if (!response.ok || !body?.ok) throw new Error(body?.message || '会诊删除失败，请稍后再试。')
      // Instant local removal so the row disappears without a round-trip.
      setRecord((current) => ({
        ...current,
        consultationCount: Math.max(0, current.consultationCount - (item.isDeleted ? 0 : 1)),
        consultations: updateConsultation(current.consultations, item.id, (value) => ({
          ...value, isDeleted: true, author: null, content: '这条会诊已被删除。', canDelete: false, canModerateDelete: false,
        })),
      }))
      setDeleteTarget(null)
      notifyAspirinBadgeProgressChanged()
      const latest = await fetch('/api/clinic/' + encodeURIComponent(record.id), { cache: 'no-store', headers: clinicWebDisplayHeaders }).then(r => r.ok ? r.json() : null).catch(() => null)
      if (latest?.data?.record && !('unavailable' in latest.data.record)) setRecord(latest.data.record)
      // Re-read server state so the case counter and any dependent figure the page
      // renders match the database (the leaderboard itself is always live-queried).
      router.refresh()
    } catch (error) {
      setActionError(error instanceof Error ? error.message : '会诊删除失败，请稍后再试。')
    } finally {
      setDeleting(false)
      releaseAction()
    }
  }

  function askDeleteRecord() {
    if (record.canModerateDelete) {
      setActionError('')
      setDeleteTarget({ type: 'record' })
      return
    }
    void (async () => {
      if (!(await requireLogin())) return
      setActionError('')
      setDeleteTarget({ type: 'record' })
    })()
  }

  function askDeleteConsultation(item: ClinicPublicConsultation) {
    void (async () => {
      if (!(await requireLogin())) return
      setActionError('')
      setDeleteTarget({ type: 'consultation', item })
    })()
  }

  async function openReply(item: ClinicPublicConsultation) {
    if (!isAuthenticated && !(await requireLogin())) return
    setComposerError('')
    setReplyTo(item.id)
    scrollToConsultationComposer()
    composerRef.current?.focus({ preventScroll: true })
  }

  async function openReport(target: { recordId: string } | { consultationId: string }) {
    if (await requireLogin()) setReportTarget(target)
  }

  async function refreshEditedRecord() {
    const response = await fetch('/api/clinic/' + encodeURIComponent(record.id), { cache: 'no-store', headers: clinicWebDisplayHeaders })
    const body = await response.json()
    if (!response.ok || !body.data?.record) throw new Error('修改已保存，请刷新查看。')
    setRecord(body.data.record)
    notifyAspirinBadgeProgressChanged()
    router.refresh()
  }

  const best = record.bestMouthpiece
  const matches = best ? record.consultations.filter(item => !item.isDeleted && item.content === best.content && item.mouthpieceCount === best.mouthpieceCount) : []
  const bestId = matches.length === 1 ? matches[0].id : null

  const clinicShareCardData: ShareCardData = {
    type: 'clinic',
    contentId: record.id,
    title: `${record.categoryLabel} · ${record.needLabel}`,
    description: record.content,
    image: null,
    url: canonicalShareUrl(`/clinic/${record.id}`),
    author: record.author.displayName,
    authorAvatar: record.author.type === 'public' ? record.author.avatarUrl : null,
    date: new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(record.createdAt)),
    meta: [
      { label: '分类', value: record.categoryLabel },
      { label: '诉求', value: record.needLabel },
    ],
  }

  return (
    <main className="clinic-page-shell clinic-detail-page clinic-detail-v3">
      <div className="clinic-detail-back"><Link href={returnLinkHref} onClick={handleReturnToClinic}>← 返回候诊大厅</Link></div>
      <article className="clinic-detail-record">
        <header className="clinic-detail-header"><div><span className="clinic-category-label">{record.categoryLabel}</span><span className="clinic-record-time"><ClinicTime value={record.createdAt} /></span></div><div className="clinic-detail-header-actions"><ClinicItemMenu ariaLabel="病历更多操作" canDelete={record.canDelete} deleteLabel={record.canModerateDelete ? '删除该病例（管理员）' : '烧掉这份病历'} onReport={() => { void openReport({ recordId: record.id }) }} onDelete={askDeleteRecord} onEdit={record.canEdit ? () => setEditingRecord(true) : undefined} /></div></header>
        <h1 className="clinic-detail-title">{clinicReadingTitle(record.content, record.categoryLabel)}</h1>
        <div className="clinic-detail-author"><ClinicIdentityBadge identity={record.author} showUid /></div>
        <p className="clinic-detail-need">患者诉求：{record.needLabel}</p>
        {clinicReadingBody(record.content) ? <p className="clinic-detail-content">{clinicReadingBody(record.content)}</p> : null}
        {record.canEdit && editingRecord ? <ClinicEditForm endpoint={'/api/clinic/' + encodeURIComponent(record.id)} onSaved={refreshEditedRecord} onClose={() => setEditingRecord(false)} /> : null}
        <footer className="clinic-detail-actions">
          <button type="button" className={`clinic-action-button ${record.viewerHasAspirin ? 'is-active' : ''} ${reaction?.key === 'record-aspirin' ? 'clinic-reaction-motion is-aspirin' : ''}`} onClick={() => void toggleRecordAspirin()} disabled={pending.size > 0} aria-pressed={record.viewerHasAspirin} aria-label={record.viewerHasAspirin ? '取消阿士匹灵' : '给颗阿士匹灵'}><UiIcon key={reaction?.key === 'record-aspirin' ? reaction.sequence : 0} name="pill" /><span>阿士匹灵</span><b>{record.aspirinCount}</b></button>
          <button type="button" className="clinic-action-button" onClick={focusConsultationComposer}><UiIcon name="stethoscope" /><span>参与会诊</span><b>{record.consultationCount}</b></button>
          <ShareButton data={clinicShareCardData} linkTitle={clinicShareCardData.title} linkText={record.content} label="分享病历" triggerClassName="clinic-action-button" messageClassName="clinic-inline-message" />
        </footer>
      </article>

      <section id="consultations" className="clinic-consultations-section" aria-labelledby="clinic-consultations-title">
        <header className="clinic-section-heading"><div><h2 id="clinic-consultations-title">病友会诊</h2></div><span>{record.consultationCount} 次会诊</span></header>
        {best ? <blockquote className="clinic-best-mouthpiece clinic-detail-best">
          {bestId ? <button type="button" onClick={() => { if (focusId === bestId && document.getElementById('clinic-consultation-' + bestId)) document.getElementById('clinic-consultation-' + bestId)?.scrollIntoView({ block: 'center' }); else setJumpId(bestId) }}><ClinicActionIcon kind="mouthpiece" />本楼最佳嘴替</button> : <span><ClinicActionIcon kind="mouthpiece" />本楼最佳嘴替</span>}
          <div>{best.content}</div><small>{best.mouthpieceCount} 次认同</small>
        </blockquote> : null}
        {!record.consultations.length ? <p className="clinic-empty-consultation">暂时还没有病友会诊。</p> : (
          <div className="clinic-consultation-list">
            {record.consultations.map(item => <ClinicConsultationThread key={item.id} item={item} focusId={focusId} newId={newId} pending={pending} reaction={reaction} onEdited={refreshEditedRecord}
              onAspirin={id => { const target = findConsultation(record.consultations, id); if (target) void toggleConsultationReaction(target, 'aspirin') }}
              onMouthpiece={id => { const target = findConsultation(record.consultations, id); if (target) void toggleConsultationReaction(target, 'mouthpiece') }}
              onReply={(id) => { const target = findConsultation(record.consultations, id); if (target) void openReply(target) }}
              onDelete={id => { const target = findConsultation(record.consultations, id); if (target) askDeleteConsultation(target) }}
              onReport={id => { void openReport({ consultationId: id }) }} />)}
          </div>
        )}
      </section>

      <section id="clinic-consultation-composer" className="clinic-composer-section">
        <div className={'clinic-composer-heading' + (replyTo ? ' is-replying' : '')}><div><h2>{replyTo ? `回复 @${findParentName(record.consultations, replyTo)}` : '各位医师点睇？'}</h2></div>{replyTo ? <button type="button" className="clinic-text-link" onClick={() => setReplyTo(null)}>取消回复</button> : null}</div>
        <div className="clinic-identity-switch" role="group" aria-label="会诊身份"><button type="button" className={identityMode === 'PUBLIC' ? 'is-active' : ''} onClick={() => setIdentityMode(parseClinicIdentityMode('PUBLIC'))}>用自己的身份</button><button type="button" className={identityMode === 'ANONYMOUS' ? 'is-active' : ''} onClick={() => setIdentityMode(parseClinicIdentityMode('ANONYMOUS'))}>匿名会诊</button></div>
        <textarea ref={composerRef} rows={3} disabled={sending} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="跟患者说点什么……" aria-label="会诊内容" />
        <div className="clinic-composer-footer"><span>{record.category === 'ASK_DOCTORS' ? `要计入阿士匹灵进度，请填写至少 ${ASPIRIN_MIN_LENGTH} 个有效字符。` : '普通病友无法看到匿名医师的真实身份。'}</span><div className="clinic-composer-submit"><EmojiPicker textareaRef={composerRef} value={draft} onChange={setDraft} disabled={sending} /><ReplyLengthCounter value={draft} /><button type="button" className="clinic-primary-button" disabled={pending.size > 0 || countReplyCharacters(draft) > REPLY_MAX_LENGTH} onClick={() => void submitConsultation()}>{sending ? '提交中…' : '参与会诊'}</button></div></div>
        {composerError ? <p className="clinic-inline-message" role="alert">{composerError}</p> : null}
        {sendFeedback ? <p className="clinic-studio-success" role="status">{sendFeedback}</p> : null}
      </section>

      {actionError ? <p className="clinic-inline-message" role="status">{actionError}</p> : null}
      <footer className="clinic-disclaimer">阿士匹灵门诊部是病友交流与情绪树洞，不提供专业医疗或心理诊断。如遇真实身体或心理健康问题，请及时寻求专业帮助。</footer>
      {reportTarget ? <ClinicReportDialog target={reportTarget} onClose={() => setReportTarget(null)} /> : null}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteTarget?.type === 'record'
          ? (record.canModerateDelete ? '删除该病例（管理员）' : '烧掉这份病历')
          : (deleteTarget && deleteTarget.item.canModerateDelete ? '删除该问诊回复（管理员）' : '删除问诊回复')}
        description={deleteTarget?.type === 'record'
          ? '确定删除该病例吗？该病例及其关联问诊回复将不再公开展示。'
          : '确定删除该条问诊回复吗？'}
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => {
          if (!deleteTarget) return
          if (deleteTarget.type === 'record') void performDeleteRecord()
          else void performDeleteConsultation(deleteTarget.item)
        }}
        onCancel={() => { if (!deleting) setDeleteTarget(null) }}
      />
    </main>
  )
}

type ConsultationActions = Readonly<{
  focusId: string
  newId: string
  reaction: { key: string; sequence: number } | null
  pending: ReadonlySet<string>
  onEdited: () => Promise<void>
  onAspirin: (id: string) => void
  onMouthpiece: (id: string) => void
  onReply: (id: string) => void
  onDelete: (id: string) => void
  onReport: (id: string) => void
}>

function listThreadReplies(items: ClinicPublicConsultation[]): ClinicPublicConsultation[] {
  return items.flatMap(item => [item, ...listThreadReplies(item.replies)])
}

function ClinicConsultationThread({ item, ...actions }: ConsultationActions & Readonly<{ item: ClinicPublicConsultation }>) {
  const [expanded, setExpanded] = useState(false)
  const replies = listThreadReplies(item.replies)
  const target = replies.some(reply => reply.id === actions.newId) ? actions.newId : replies.some(reply => reply.id === actions.focusId) ? actions.focusId : ''
  const [handledTarget, setHandledTarget] = useState('')
  useEffect(() => {
    if (target && target !== handledTarget) { setExpanded(true); setHandledTarget(target) }
  }, [target, handledTarget])
  const visible = expanded || Boolean(target && target !== handledTarget)
  const threadId = `clinic-replies-${item.id}`
  return (
    <div className="clinic-discussion">
      <ClinicConsultationItem {...actions} item={item} />
      {replies.length ? (
        <div className="clinic-reply-v3" id={threadId}>
          {(visible ? replies : replies.slice(0, 2)).map(reply => <ClinicConsultationItem {...actions} key={reply.id} item={reply} nested />)}
        </div>
      ) : null}
      {replies.length > 2 ? (
        <button type="button" className="clinic-text-link clinic-reply-toggle" aria-controls={threadId} aria-expanded={visible} onClick={() => setExpanded(!visible)}>
          {visible ? '收起回复' : `查看全部 ${replies.length} 条回复`}
        </button>
      ) : null}
    </div>
  )
}

function ClinicConsultationItem({ item, nested, focusId, newId, reaction, pending, onEdited, onAspirin, onMouthpiece, onReply, onDelete, onReport }: ConsultationActions & Readonly<{ item: ClinicPublicConsultation; nested?: boolean }>) {
  const [editing, setEditing] = useState(false)
  const aspirinKey = 'aspirin:' + item.id
  const mouthpieceKey = 'mouthpiece:' + item.id
  const motion = (key: string, type: string) => reaction?.key === key ? ' clinic-reaction-motion is-' + type : ''
  const id = 'clinic-consultation-' + item.id
  const classes = 'clinic-consultation' + (nested ? ' is-reply' : '') + (focusId === item.id ? ' is-focused' : '') + (newId === item.id ? ' is-new' : '')
  if (item.isDeleted) return <article id={id} className={classes + ' is-deleted'}>这条会诊已被删除。</article>
  return (
    <article id={id} className={classes}>
      {item.author ? <span className="clinic-row-avatar"><ClinicIdentityBadge identity={item.author} part="avatar" /></span> : null}
      <div className="clinic-row-header">
        {item.author ? <ClinicIdentityBadge identity={item.author} part="name" /> : <span className="clinic-identity-name">已注销医师</span>}
        <ClinicTime value={item.createdAt} />
      </div>
      <div className="clinic-consultation-menu">
        <ClinicItemMenu ariaLabel="会诊更多操作" canDelete={item.canDelete} deleteLabel={item.canModerateDelete ? '删除该问诊回复（管理员）' : '删除我的会诊'} onReport={() => onReport(item.id)} onDelete={() => onDelete(item.id)} onEdit={item.canEdit ? () => setEditing(true) : undefined} />
      </div>
      <div className="clinic-row-copy">
        {nested ? <p className="clinic-consultation-target">{item.replyToName === '已删除会诊' ? '回复已删除会诊' : item.replyToName ? '回复 @' + item.replyToName : '回复已注销医师或不可用的会诊'}</p> : null}
        <p className="clinic-consultation-content">{item.content}</p>
        {item.canEdit && editing ? <ClinicEditForm endpoint={'/api/clinic/consultations/' + encodeURIComponent(item.id)} onSaved={onEdited} onClose={() => setEditing(false)} /> : null}
        <footer className="clinic-consultation-actions">
          <button type="button" className={'clinic-action-button' + (item.viewerHasAspirin ? ' is-active' : '') + motion(aspirinKey, 'aspirin')} disabled={pending.size > 0} onClick={() => onAspirin(item.id)} aria-pressed={item.viewerHasAspirin} aria-label={item.viewerHasAspirin ? '取消会诊阿士匹灵' : '给会诊一颗阿士匹灵'}><UiIcon key={reaction?.key === aspirinKey ? reaction.sequence : 0} name="pill" /><span>阿士匹灵</span><b>{item.aspirinCount}</b></button>
          <button type="button" className={'clinic-action-button clinic-mouthpiece-button' + (item.viewerHasMouthpiece ? ' is-active' : '') + motion(mouthpieceKey, 'mouthpiece')} disabled={pending.size > 0} onClick={() => onMouthpiece(item.id)} aria-pressed={item.viewerHasMouthpiece} aria-label={item.viewerHasMouthpiece ? '取消嘴替认同' : '你是我的嘴替'}><ClinicActionIcon key={reaction?.key === mouthpieceKey ? reaction.sequence : 0} kind="mouthpiece" /><span>嘴替</span><b>{item.mouthpieceCount}</b></button>
          <button type="button" className="clinic-action-button" onClick={() => onReply(item.id)}><ClinicActionIcon kind="reply" />回复</button>
        </footer>
      </div>
    </article>
  )
}

function ClinicActionIcon({ kind }: Readonly<{ kind: 'mouthpiece' | 'reply' }>) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'reply' ? <path d="M9 7 4 12l5 5m-5-5h10a5 5 0 0 1 5 5" /> : <path d="M5 5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 4v-4H3V7a2 2 0 0 1 2-2Zm3 5h3m3 0h3m-9 3h9" />}
  </svg>
}
