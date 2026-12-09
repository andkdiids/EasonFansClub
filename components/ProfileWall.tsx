'use client'

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { LikeAvatars, type LikeAvatarUser } from '@/components/LikeAvatars'
import { IpRegionLabel } from '@/components/IpRegionLabel'
import { SafeAvatar } from '@/components/SafeAvatar'
import { Pagination } from '@/components/ui/Pagination'
import { profileImageUrl } from '@/lib/images'
import { formatUid } from '@/lib/uid'
import { UserDisplayName } from '@/components/UserDisplayName'
import type { EquippedBadgeView } from '@/lib/badge-types'
import { getReplyLengthMetrics, replyTooLongMessage } from '@/lib/reply-length'
import { ReplyLengthCounter } from '@/components/ReplyLengthCounter'

type WallSender = {
  uid: number
  nickname: string
  avatarUrl: string | null
  equippedBadges?: EquippedBadgeView[]
  equippedBadge?: EquippedBadgeView | null
  profile: { displayName: string | null; avatarUrl: string | null } | null
}

type WallMessage = {
  id: string
  parentId: string | null
  content: string
  createdAt: string
  updatedAt?: string
  ipRegion?: string | null
  canDelete: boolean
  liked: boolean
  likeCount: number
  likers?: LikeAvatarUser[]
  commentCount: number
  sender: WallSender
  children?: WallMessage[]
}

type WallPagination = {
  page: number
  pageSize: number
  total: number
  totalPages: number
  hasPrevious: boolean
  hasNext: boolean
}

type WallReplyTarget = {
  id: string
  name: string
}

const EMPTY_WALL_PAGINATION: WallPagination = {
  page: 1,
  pageSize: 10,
  total: 0,
  totalPages: 1,
  hasPrevious: false,
  hasNext: false,
}

function parseWallPage(value: string | null) {
  const page = Number(value)
  return Number.isSafeInteger(page) && page > 0 ? page : 1
}

function findWallMessage(messages: WallMessage[], id: string): WallMessage | null {
  for (const message of messages) {
    if (message.id === id) return message
    const child = findWallMessage(message.children || [], id)
    if (child) return child
  }
  return null
}

function findRootId(messages: WallMessage[], id: string): string | null {
  for (const root of messages) {
    if (root.id === id) return root.id
    if (findWallMessage(root.children || [], id)) return root.id
  }
  return null
}

// 返回从根到目标 id（不含自身）的所有祖先 id，用于自动展开楼中楼回复的全部层级。
function collectWallAncestorIds(messages: WallMessage[], id: string, trail: string[] = []): string[] | null {
  for (const message of messages) {
    const nextTrail = [...trail, message.id]
    if (message.id === id) return trail
    const found = collectWallAncestorIds(message.children || [], id, nextTrail)
    if (found) return found
  }
  return null
}

function insertWallMessage(messages: WallMessage[], created: WallMessage) {
  if (!created.parentId) return { messages: [created, ...messages], inserted: true, rootId: created.id }

  let inserted = false
  const insert = (items: WallMessage[]): WallMessage[] => items.map((item) => {
    if (item.id === created.parentId) {
      inserted = true
      return { ...item, children: [...(item.children || []), created], commentCount: item.commentCount + 1 }
    }
    const children = insert(item.children || [])
    return children === (item.children || []) ? item : { ...item, children }
  })
  const nextMessages = insert(messages)
  const withCommentCounts = (items: WallMessage[]): WallMessage[] => items.map((item) => {
    const children = withCommentCounts(item.children || [])
    return {
      ...item,
      children,
      commentCount: children.reduce((total, child) => total + 1 + child.commentCount, 0),
    }
  })
  const normalizedMessages = withCommentCounts(nextMessages)
  return { messages: normalizedMessages, inserted, rootId: inserted ? findRootId(normalizedMessages, created.id) : null }
}

function flattenReplies(children: WallMessage[], parentName: string) {
  const flattened: Array<{ message: WallMessage; replyToName: string }> = []
  for (const child of children) {
    const childName = child.sender.nickname || 'E院用户'
    flattened.push({ message: child, replyToName: parentName })
    flattened.push(...flattenReplies(child.children || [], childName))
  }
  return flattened
}

export function ProfileWall({ receiverUid, focusId, isOwner = false, compact = false, focusComposer = false }: { receiverUid: number; focusId?: string; isOwner?: boolean; compact?: boolean; focusComposer?: boolean }) {
  const pathname = usePathname()
  const router = useRouter()
  const searchParams = useSearchParams()
  const wallRef = useRef<HTMLElement | null>(null)
  const wallPage = parseWallPage(searchParams.get('wallPage'))
  const [messages, setMessages] = useState<WallMessage[]>([])
  const [content, setContent] = useState('')
  const [replyTarget, setReplyTarget] = useState<WallReplyTarget | null>(null)
  const [replyContent, setReplyContent] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [canPost, setCanPost] = useState(false)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [replySubmitting, setReplySubmitting] = useState(false)
  const [error, setError] = useState('')
  // 新版个人主页把留言墙做成独立板块：输入框收在「写留言」后面，展开后仍是同一个组件。
  const [composerOpen, setComposerOpen] = useState(!compact)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const [pagination, setPagination] = useState<WallPagination>(EMPTY_WALL_PAGINATION)
  const replyComposerRef = useRef<HTMLTextAreaElement | null>(null)
  const contentLength = getReplyLengthMetrics(content)
  const replyContentLength = getReplyLengthMetrics(replyContent)

  // 「去留言」直达：展开输入框并聚焦，不滚动整页。
  useEffect(() => {
    if (!focusComposer) return undefined
    setComposerOpen(true)
    const timer = window.setTimeout(() => composerRef.current?.focus(), 80)
    return () => window.clearTimeout(timer)
  }, [focusComposer])

  const replaceWallPage = useCallback((nextPage: number, clearFocus = false) => {
    const safePage = Math.max(1, Math.trunc(nextPage) || 1)
    const params = new URLSearchParams(searchParams.toString())
    if (safePage === 1) params.delete('wallPage')
    else params.set('wallPage', String(safePage))
    if (clearFocus) params.delete('focus')
    const query = params.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    wallRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [pathname, router, searchParams])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const params = new URLSearchParams({ receiverUid: String(receiverUid), wallPage: String(wallPage) })
      if (focusId) params.set('focusId', focusId)
      const response = await fetch(`/api/profile-wall?${params.toString()}`, { cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.message || '留言墙加载失败')
      setMessages(Array.isArray(data.messages) ? data.messages : [])
      setCanPost(Boolean(data.canPost))
      if (data.pagination) {
        setPagination(data.pagination as WallPagination)
        if (data.pagination.page !== wallPage) replaceWallPage(data.pagination.page)
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : '留言墙加载失败')
    } finally {
      setLoading(false)
    }
  }, [focusId, receiverUid, replaceWallPage, wallPage])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!focusId || loading) return
    const rootId = findRootId(messages, focusId)
    if (!rootId) {
      setError('该内容已被删除或无法查看')
      return
    }
    // 自动展开从根留言到目标回复的全部祖先层级，确保被折叠的楼中楼回复也能显示。
    const ancestorIds = collectWallAncestorIds(messages, focusId) ?? []
    if (ancestorIds.length) {
      setExpanded((current) => {
        const next = { ...current }
        for (const id of ancestorIds) next[id] = true
        return next
      })
    }
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(`wall-message-${focusId}`)
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      target?.classList.add('notification-focus-target')
    })
    const timer = window.setTimeout(() => document.getElementById(`wall-message-${focusId}`)?.classList.remove('notification-focus-target'), 2600)
    return () => {
      window.cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
  }, [focusId, loading, messages])

  useEffect(() => {
    if (!replyTarget) return
    const frame = window.requestAnimationFrame(() => replyComposerRef.current?.focus({ preventScroll: true }))
    return () => window.cancelAnimationFrame(frame)
  }, [replyTarget])

  function handleReply(target: WallReplyTarget) {
    if (replyTarget?.id === target.id) {
      setReplyTarget(null)
      setReplyContent('')
      return
    }

    setReplyTarget(target)
    setReplyContent('')
    const rootId = findRootId(messages, target.id)
    if (rootId) setExpanded((current) => ({ ...current, [rootId]: true }))
  }

  function cancelReply() {
    setReplyTarget(null)
    setReplyContent('')
  }

  async function submitRoot() {
    if (submitting) return
    if (contentLength.exceededBy > 0) {
      setError(replyTooLongMessage(contentLength, '留言'))
      return
    }
    if (!content.trim()) return
    setSubmitting(true)
    setError('')
    try {
      const response = await fetch('/api/profile-wall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiverUid, content, parentId: null }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.message || '留言发布失败')
      const created = data.wallMessage as WallMessage | undefined
      setContent('')
      if (!created?.id) {
        if (wallPage === 1) await load()
        else replaceWallPage(1)
      } else if (!created.parentId) {
        if (wallPage === 1) await load()
        else replaceWallPage(1)
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '留言发布失败')
    } finally {
      setSubmitting(false)
    }
  }

  async function submitReply() {
    if (replySubmitting || !replyTarget) return
    if (replyContentLength.exceededBy > 0) {
      setError(replyTooLongMessage(replyContentLength))
      return
    }
    if (!replyContent.trim()) return
    setReplySubmitting(true)
    setError('')
    const parentId = replyTarget.id
    try {
      const response = await fetch('/api/profile-wall', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ receiverUid, content: replyContent, parentId }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.message || '回复发布失败')
      const created = data.wallMessage as WallMessage | undefined
      if (!created?.id) throw new Error('回复已保存，但暂时无法更新当前线程')

      setMessages((current) => {
        const result = insertWallMessage(current, created)
        if (result.inserted && result.rootId) setExpanded((expandedState) => ({ ...expandedState, [result.rootId!]: true }))
        return result.inserted ? result.messages : current
      })
      setReplyContent('')
      setReplyTarget(null)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : '回复发布失败')
    } finally {
      setReplySubmitting(false)
    }
  }

  async function remove(messageId: string) {
    const response = await fetch(`/api/profile-wall/${messageId}`, { method: 'DELETE' })
    if (response.ok) await load()
  }

  async function toggleLike(messageId: string) {
    const response = await fetch(`/api/profile-wall/${messageId}/like`, { method: 'POST' })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      setError(data.message || '点赞失败')
      return
    }
    const update = (items: WallMessage[]): WallMessage[] => items.map((item) => item.id === messageId
      ? { ...item, liked: Boolean(data.liked), likeCount: Number(data.likeCount) || 0 }
      : { ...item, children: update(item.children || []) })
    setMessages(update)
  }

  return (
    <section ref={wallRef} className={compact ? 'min-w-0' : 'rounded-none border border-[var(--border)] bg-[var(--surface)] p-4 shadow-none sm:p-5'}>
      {compact ? null : (
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-brand-700">留言墙</p>
            <h2 className="mt-1 text-2xl font-black text-brand-950">个人留言墙</h2>
          </div>
        </div>
      )}

      {canPost && compact && !composerOpen ? (
        <button
          type="button"
          data-profile-wall-compose
          onClick={() => {
            setComposerOpen(true)
            window.requestAnimationFrame(() => composerRef.current?.focus())
          }}
          className="mb-3 flex w-full items-center gap-2 rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-left text-sm font-bold text-[var(--foreground-muted)]"
        >
          <span className="grid h-7 w-7 place-items-center rounded-full bg-[var(--surface-subtle)] text-base text-[var(--primary)]" aria-hidden>＋</span>
          写留言…
        </button>
      ) : null}

      {canPost && composerOpen ? (
        <div className={compact ? 'mb-3 rounded-sm border border-[var(--border)] bg-[var(--surface)] p-3' : 'mt-4 rounded-none border border-[var(--border)] bg-[var(--surface-subtle)] p-3'}>
          <textarea
            ref={composerRef}
            value={content}
            onChange={(event) => setContent(event.target.value)}
            className="min-h-20 w-full resize-none rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold leading-6 outline-none"
            placeholder="发表新的一级留言..."
          />
          <div className="mt-2 flex items-center justify-between gap-3">
            <ReplyLengthCounter value={content} />
            <div className="flex items-center gap-2">
              {compact ? <button onClick={() => { setComposerOpen(false); setContent('') }} className="rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs font-black text-[var(--foreground)]" type="button">取消</button> : null}
              <button onClick={submitRoot} disabled={submitting || contentLength.exceededBy > 0 || !content.trim()} className="rounded-sm border border-[var(--primary)] bg-[var(--primary)] px-4 py-2 text-xs font-black text-[var(--primary-foreground)] disabled:opacity-50" type="button">
                {submitting ? '发布中...' : '发布'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {error ? <p className="mt-3 rounded-sm border border-[var(--danger)] bg-[var(--surface-subtle)] px-3 py-2 text-sm font-bold text-[var(--danger)]">{error}</p> : null}
      {loading ? <p className="mt-4 rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-6 text-center text-sm font-black text-[var(--foreground-muted)]">留言墙加载中...</p> : null}
      {!loading && !messages.length ? <p className="mt-4 rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-6 text-center text-sm font-black text-[var(--foreground-muted)]">暂无留言</p> : null}

      <div className="mt-4 space-y-3">
        {messages.map((message) => <WallMessageCard key={message.id} message={message} expanded={expanded} isOwner={isOwner} canReply={canPost} replyTarget={replyTarget} replyContent={replyContent} replySubmitting={replySubmitting} replyComposerRef={replyComposerRef} onToggleComments={(id) => setExpanded((value) => ({ ...value, [id]: !value[id] }))} onLike={toggleLike} onReply={handleReply} onReplyChange={setReplyContent} onReplySubmit={submitReply} onReplyCancel={cancelReply} onDelete={remove} />)}
      </div>
      {pagination.totalPages > 1 ? (
        <Pagination
          currentPage={pagination.page}
          totalPages={pagination.totalPages}
          onPageChange={(nextPage) => replaceWallPage(nextPage, true)}
          disabled={loading || submitting || replySubmitting}
          ariaLabel="留言墙分页"
          className="mt-4"
        />
      ) : null}
    </section>
  )
}

function WallInlineReplyComposer({ target, value, submitting, textareaRef, onChange, onSubmit, onCancel }: { target: WallReplyTarget; value: string; submitting: boolean; textareaRef: RefObject<HTMLTextAreaElement | null>; onChange: (value: string) => void; onSubmit: () => void; onCancel: () => void }) {
  const length = getReplyLengthMetrics(value)
  return (
    <div className="mt-3 rounded-none border border-[var(--border)] bg-[var(--surface-subtle)] p-3">
      <p className="text-xs font-black text-brand-700">回复 @{target.name}</p>
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="mt-2 min-h-20 w-full resize-none rounded-sm border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold leading-6 outline-none placeholder:text-slate-400"
        placeholder="请输入回复内容..."
        aria-label={`回复 @${target.name}`}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <ReplyLengthCounter value={value} />
        <div className="flex items-center gap-2">
          <button onClick={onCancel} className="rounded-sm border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-black text-[var(--foreground)]" type="button">取消</button>
          <button onClick={onSubmit} disabled={submitting || length.exceededBy > 0 || !value.trim()} className="rounded-sm border border-[var(--primary)] bg-[var(--primary)] px-4 py-2 text-xs font-black text-[var(--primary-foreground)] disabled:opacity-50" type="button">
            {submitting ? '发送中...' : '发送'}
          </button>
        </div>
      </div>
    </div>
  )
}

function WallMessageCard({ message, expanded, isOwner = false, canReply, replyTarget, replyContent, replySubmitting, replyComposerRef, onToggleComments, onLike, onReply, onReplyChange, onReplySubmit, onReplyCancel, onDelete }: { message: WallMessage; expanded: Record<string, boolean>; isOwner?: boolean; canReply: boolean; replyTarget: WallReplyTarget | null; replyContent: string; replySubmitting: boolean; replyComposerRef: RefObject<HTMLTextAreaElement | null>; onToggleComments: (id: string) => void; onLike: (id: string) => void; onReply: (target: WallReplyTarget) => void; onReplyChange: (value: string) => void; onReplySubmit: () => void; onReplyCancel: () => void; onDelete: (id: string) => void }) {
  const name = message.sender.nickname || 'E院用户'
  const avatar = profileImageUrl(message.sender.profile?.avatarUrl || message.sender.avatarUrl)
  const children = message.children || []
  const replyCount = message.commentCount || children.length

  return (
    <article id={`wall-message-${message.id}`} className="scroll-mt-20 rounded-none border border-[var(--border)] bg-[var(--surface)] p-3 shadow-none">
      <div className="flex gap-3">
        <a href={`/user/${formatUid(message.sender.uid)}`} className="avatar-frame-fit-slot grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-sm bg-[var(--surface-subtle)]">
          <SafeAvatar src={avatar} name={name} uid={message.sender.uid} className="h-full w-full" frameOutset={4} />
        </a>
        <div className="min-w-0 flex-1">
          <WallMessageHeader message={message} name={name} />
          <p className="mt-2 whitespace-pre-wrap text-sm font-bold leading-6 text-slate-700">{message.content}</p>
          <WallMessageActions message={message} replyCount={replyCount} expanded={Boolean(expanded[message.id])} onToggleComments={onToggleComments} onLike={onLike} onReply={onReply} onDelete={onDelete} />
          {isOwner ? <LikeAvatars likers={message.likers || []} totalCount={message.likeCount} listUrl={`/api/profile-wall/${message.id}/like`} className="mt-1.5" /> : null}
          {canReply && replyTarget?.id === message.id ? <WallInlineReplyComposer target={replyTarget} value={replyContent} submitting={replySubmitting} textareaRef={replyComposerRef} onChange={onReplyChange} onSubmit={onReplySubmit} onCancel={onReplyCancel} /> : null}
          {children.length && expanded[message.id] ? (
            <div className="mt-3 space-y-2 border-l-2 border-sky-100 pl-3">
              {flattenReplies(children, name).map(({ message: child, replyToName }) => <WallReplyCard key={child.id} message={child} replyToName={replyToName} isOwner={isOwner} canReply={canReply} replyTarget={replyTarget} replyContent={replyContent} replySubmitting={replySubmitting} replyComposerRef={replyComposerRef} onLike={onLike} onReply={onReply} onReplyChange={onReplyChange} onReplySubmit={onReplySubmit} onReplyCancel={onReplyCancel} onDelete={onDelete} />)}
            </div>
          ) : null}
        </div>
      </div>
    </article>
  )
}

function WallMessageHeader({ message, name }: { message: WallMessage; name: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a href={`/user/${formatUid(message.sender.uid)}`} className="font-black text-brand-950"><UserDisplayName name={name} uid={message.sender.uid} badges={message.sender.equippedBadges} badge={message.sender.equippedBadge} maxDisplay={7} compact /></a>
      <span className="rounded-sm bg-sky-50 px-2 py-1 text-xs font-black text-brand-700">UID {formatUid(message.sender.uid)}</span>
      <span className="text-xs font-bold text-slate-400">{new Date(message.createdAt).toLocaleString('zh-CN')}</span>
      <IpRegionLabel ipRegion={message.ipRegion} />
    </div>
  )
}

function WallMessageActions({ message, replyCount, expanded, onToggleComments, onLike, onReply, onDelete }: { message: WallMessage; replyCount: number; expanded: boolean; onToggleComments: (id: string) => void; onLike: (id: string) => void; onReply: (target: WallReplyTarget) => void; onDelete: (id: string) => void }) {
  const name = message.sender.nickname || 'E院用户'
  return (
    <div className="mt-2 flex flex-wrap gap-3">
      <button onClick={() => void onLike(message.id)} className="text-xs font-black text-brand-700" type="button">{message.liked ? '取消点赞' : '点赞'} {message.likeCount}</button>
      {replyCount > 0 ? <button onClick={() => onToggleComments(message.id)} className="text-xs font-black text-brand-700" type="button">{expanded ? '收起回复' : `查看 ${replyCount} 条回复`}</button> : null}
      <button onClick={() => onReply({ id: message.id, name })} className="text-xs font-black text-brand-700" type="button">回复</button>
      {message.canDelete ? <button onClick={() => onDelete(message.id)} className="text-xs font-black text-red-600" type="button">删除</button> : null}
    </div>
  )
}

function WallReplyCard({ message, replyToName, isOwner, canReply, replyTarget, replyContent, replySubmitting, replyComposerRef, onLike, onReply, onReplyChange, onReplySubmit, onReplyCancel, onDelete }: { message: WallMessage; replyToName: string; isOwner: boolean; canReply: boolean; replyTarget: WallReplyTarget | null; replyContent: string; replySubmitting: boolean; replyComposerRef: RefObject<HTMLTextAreaElement | null>; onLike: (id: string) => void; onReply: (target: WallReplyTarget) => void; onReplyChange: (value: string) => void; onReplySubmit: () => void; onReplyCancel: () => void; onDelete: (id: string) => void }) {
  const name = message.sender.nickname || 'E院用户'
  const avatar = profileImageUrl(message.sender.profile?.avatarUrl || message.sender.avatarUrl)
  return (
    <article id={`wall-message-${message.id}`} className="rounded-sm border border-[var(--border)] bg-[var(--surface-subtle)] p-2.5">
      <div className="flex gap-2.5">
        <a href={`/user/${formatUid(message.sender.uid)}`} className="avatar-frame-fit-slot grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-sm bg-[var(--surface)]">
          <SafeAvatar src={avatar} name={name} uid={message.sender.uid} className="h-full w-full" frameOutset={4} />
        </a>
        <div className="min-w-0 flex-1">
          <WallMessageHeader message={message} name={name} />
          <p className="mt-1 text-xs font-bold text-brand-700">回复 @{replyToName}</p>
          <p className="mt-1 whitespace-pre-wrap text-sm font-bold leading-6 text-slate-700">{message.content}</p>
          <div className="mt-2 flex flex-wrap gap-3">
            <button onClick={() => void onLike(message.id)} className="text-xs font-black text-brand-700" type="button">{message.liked ? '取消点赞' : '点赞'} {message.likeCount}</button>
            <button onClick={() => onReply({ id: message.id, name })} className="text-xs font-black text-brand-700" type="button">回复</button>
            {message.canDelete ? <button onClick={() => onDelete(message.id)} className="text-xs font-black text-red-600" type="button">删除</button> : null}
          </div>
          {isOwner ? <LikeAvatars likers={message.likers || []} totalCount={message.likeCount} listUrl={`/api/profile-wall/${message.id}/like`} className="mt-1.5" /> : null}
          {canReply && replyTarget?.id === message.id ? <WallInlineReplyComposer target={replyTarget} value={replyContent} submitting={replySubmitting} textareaRef={replyComposerRef} onChange={onReplyChange} onSubmit={onReplySubmit} onCancel={onReplyCancel} /> : null}
        </div>
      </div>
    </article>
  )
}
