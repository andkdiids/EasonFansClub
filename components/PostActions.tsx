'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { PostFeatureConfirmDialog } from '@/components/PostFeatureConfirmDialog'
import { redirectToLoginAfterConfirmedSessionInvalid } from '@/lib/client-auth'
import { notifyForumDiscoveryFeedChanged, notifyForumDiscoveryPostDeleted } from '@/lib/forum-discovery-session'
import { postEditHref } from '@/lib/post-navigation'
import { createLikeIntentQueue } from '@/lib/post-like-intent'
import { markPostDeleted, removePostFromProfileWorksCaches, updatePostInProfileWorksCaches } from '@/lib/profile-works-cache'

export type PostInteractionLiker = {
  id: string
  uid: number
  avatarUrl?: string | null
}

type PostInteractionDetail = {
  postId?: string
  isLiked?: boolean
  likeCount?: number
  isFavorited?: boolean
  favoriteCount?: number
  liker?: PostInteractionLiker | null
}

function emitPostInteraction(detail: PostInteractionDetail) {
  window.dispatchEvent(new CustomEvent('ecfc:post-interaction', { detail }))
  try {
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index)
      if (!key?.startsWith('forum-discovery-session:')) continue
      const raw = window.sessionStorage.getItem(key)
      if (!raw) continue
      const session = JSON.parse(raw) as { posts?: Array<Record<string, unknown>> }
      if (!Array.isArray(session.posts)) continue
      const posts = session.posts.map((post) => post.id === detail.postId
        ? { ...post, ...(typeof detail.isLiked === 'boolean' ? { likedByMe: detail.isLiked } : {}), ...(typeof detail.likeCount === 'number' ? { likeCount: detail.likeCount } : {}), ...(typeof detail.isFavorited === 'boolean' ? { favoritedByMe: detail.isFavorited } : {}), ...(typeof detail.favoriteCount === 'number' ? { favoriteCount: detail.favoriteCount } : {}) }
        : post)
      window.sessionStorage.setItem(key, JSON.stringify({ ...session, posts }))
    }
  } catch {
    // Interaction state still updates in mounted components if storage is unavailable.
  }
}

export function LikeButton({
  postId,
  initialLiked,
  initialCount,
  className,
  refreshOnSuccess = true,
  currentUserLiker = null,
}: Readonly<{ postId: string; initialLiked: boolean; initialCount: number; className?: string; refreshOnSuccess?: boolean; currentUserLiker?: PostInteractionLiker | null }>) {
  const router = useRouter()
  const [liked, setLiked] = useState(initialLiked)
  const [count, setCount] = useState(Math.max(initialCount, 0))
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const initialState = useRef({ liked: initialLiked, count: Math.max(initialCount, 0) })
  initialState.current = { liked: initialLiked, count: Math.max(initialCount, 0) }
  const settings = useRef({ refreshOnSuccess, currentUserLiker })
  settings.current = { refreshOnSuccess, currentUserLiker }
  const queue = useRef<ReturnType<typeof createLikeIntentQueue> | null>(null)
  useEffect(() => {
    const controller = createLikeIntentQueue({
      initial: initialState.current,
      render: (value, pending, message) => {
        if (queue.current !== controller) return
        setLiked(value.liked)
        setCount(value.count)
        setIsSubmitting(pending)
        setError(message ?? '')
      },
      submit: async (desired) => {
        const url = '/api/posts/' + encodeURIComponent(postId) + '/like'
        const response = await fetch(url, { method: desired ? 'POST' : 'DELETE', cache: 'no-store' })
        const data = await response.json().catch(() => ({}))
        if (response.status === 401) await redirectToLoginAfterConfirmedSessionInvalid(response, url)
        if (!response.ok) throw new Error(response.status === 401 ? '登录状态暂时无法确认，请稍后重试' : data.message || '操作失败，请稍后重试')
        if (desired) window.dispatchEvent(new Event('growth:forum-like'))
        return { liked: Boolean(data.isLiked), count: Math.max(Number(data.likeCount || 0), 0) }
      },
      settled: value => {
        emitPostInteraction({ postId, isLiked: value.liked, likeCount: value.count, liker: settings.current.currentUserLiker })
        if (queue.current === controller && settings.current.refreshOnSuccess) router.refresh()
      },
    })
    queue.current = controller
    controller.sync(initialState.current)
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<PostInteractionDetail>).detail
      if (detail?.postId === postId && typeof detail.isLiked === 'boolean' && typeof detail.likeCount === 'number')
        controller.sync({ liked: detail.isLiked, count: detail.likeCount })
    }
    window.addEventListener('ecfc:post-interaction', sync)
    return () => {
      window.removeEventListener('ecfc:post-interaction', sync)
      if (queue.current === controller) queue.current = null
    }
  }, [postId, router]) // Keep the per-post intent queue stable while a parent fetch refreshes.

  return (
    <div>
      <button
        type="button"
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); void queue.current?.toggle() }}
        aria-busy={isSubmitting}
        aria-pressed={liked}
        data-liked={liked}
        className={className || `interaction-button rounded-full px-4 py-2 font-black transition disabled:opacity-60 ${
          liked ? 'bg-red-50 text-red-600' : 'bg-sky-50 text-brand-700'
        }`}
      >
        {liked ? '♥' : '♡'} {count}
      </button>
      {error ? <p className="mt-2 text-sm font-bold text-red-600">{error}</p> : null}
    </div>
  )
}

export function FavoriteButton({
  postId,
  initialFavorited,
  initialCount,
  className,
  refreshOnSuccess = true,
}: Readonly<{ postId: string; initialFavorited: boolean; initialCount: number; className?: string; refreshOnSuccess?: boolean }>) {
  const router = useRouter()
  const [favorited, setFavorited] = useState(initialFavorited)
  const [count, setCount] = useState(Math.max(initialCount, 0))
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  useEffect(() => {
    const syncInteraction = (event: Event) => {
      const detail = (event as CustomEvent<PostInteractionDetail>).detail
      if (detail?.postId !== postId || typeof detail.isFavorited !== 'boolean') return
      setFavorited(detail.isFavorited)
      if (typeof detail.favoriteCount === 'number') setCount(Math.max(detail.favoriteCount, 0))
    }
    window.addEventListener('ecfc:post-interaction', syncInteraction)
    return () => window.removeEventListener('ecfc:post-interaction', syncInteraction)
  }, [postId])

  async function toggleFavorite() {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    const nextFavorited = !favorited
    try {
      const response = await fetch(`/api/posts/${postId}/favorite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isFavorited: nextFavorited }),
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        if (response.status === 401 && await redirectToLoginAfterConfirmedSessionInvalid(response, `/api/posts/${postId}/favorite`)) return
        setError(response.status === 401 ? '登录状态暂时无法确认，请稍后重试' : data.message || '操作失败，请稍后重试')
        return
      }

      setFavorited(Boolean(data.isFavorited))
      setCount(Math.max(Number(data.favoriteCount || 0), 0))
      emitPostInteraction({ postId, isFavorited: Boolean(data.isFavorited), favoriteCount: Number(data.favoriteCount || 0) })
      if (refreshOnSuccess) router.refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div>
      <button
        onClick={toggleFavorite}
        disabled={isSubmitting}
        aria-pressed={favorited}
        data-favorited={favorited}
        className={className || `interaction-button rounded-full px-4 py-2 font-black transition disabled:opacity-60 ${
          favorited ? 'bg-amber-50 text-amber-700' : 'bg-sky-50 text-brand-700'
        }`}
      >
        {favorited ? '★' : '☆'} {count}
      </button>
      {error ? <p className="mt-2 text-sm font-bold text-red-600">{error}</p> : null}
    </div>
  )
}

export function PostManagementMenu({
  postId,
  initialIsPinned,
  initialIsFeatured,
  initialIsProfilePinned = false,
  initialVisibility = 'PUBLIC',
  canManage,
  canProfilePin = false,
  canDelete,
  canEdit,
  returnTo = null,
  redirectTo = '/forum',
  trigger = 'dots',
  leadingItem = null,
}: Readonly<{
  postId: string
  initialIsPinned: boolean
  initialIsFeatured: boolean
  initialIsProfilePinned?: boolean
  initialVisibility?: 'PUBLIC' | 'PRIVATE'
  canManage: boolean
  canProfilePin?: boolean
  canDelete: boolean
  canEdit: boolean
  returnTo?: string | null
  redirectTo?: string
  /** Detail page uses the paper-plane entry; list surfaces keep the dots. */
  trigger?: 'dots' | 'paper-plane'
  /** Pinned first item (the detail page puts sharing here) plus a divider. */
  leadingItem?: { label: string; onSelect: () => void } | null
}>) {
  const router = useRouter()
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [isPinned, setIsPinned] = useState(initialIsPinned)
  const [isFeatured, setIsFeatured] = useState(initialIsFeatured)
  const [isProfilePinned, setIsProfilePinned] = useState(initialIsProfilePinned)
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>(initialVisibility)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [featureConfirm, setFeatureConfirm] = useState<boolean | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!menuOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  if (!canManage && !canProfilePin && !canDelete && !canEdit && !leadingItem) return null

  async function updatePost(payload: { isPinned?: boolean; isFeatured?: boolean; isDeleted?: boolean }) {
    if (isSubmitting) return
    const previousPinned = isPinned
    const previousFeatured = isFeatured
    if (typeof payload.isPinned === 'boolean') setIsPinned(payload.isPinned)
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/posts/${postId}`, payload.isDeleted
        ? { method: 'DELETE', cache: 'no-store' }
        : {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '\u64cd\u4f5c\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5')
      if (typeof data.post?.isPinned === 'boolean') setIsPinned(data.post.isPinned)
      if (typeof data.post?.isFeatured === 'boolean') setIsFeatured(data.post.isFeatured)
      if (payload.isDeleted) {
        setConfirmDelete(false)
        markPostDeleted(postId)
        removePostFromProfileWorksCaches(postId)
        notifyForumDiscoveryPostDeleted(postId)
        router.replace(redirectTo)
        return
      }
      if (typeof payload.isFeatured === 'boolean') setFeatureConfirm(null)
      setMenuOpen(false)
      router.refresh()
    } catch (reason) {
      if (typeof payload.isPinned === 'boolean') setIsPinned(previousPinned)
      if (typeof payload.isFeatured === 'boolean') setIsFeatured(previousFeatured)
      setError(reason instanceof Error ? reason.message : '\u64cd\u4f5c\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function updateProfilePin(nextIsPinned: boolean) {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/posts/${postId}/profile-pin`, {
        method: nextIsPinned ? 'POST' : 'DELETE',
        cache: 'no-store',
      })
      const data = await response.json().catch(() => ({})) as { isProfilePinned?: unknown; message?: unknown }
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '操作失败，请稍后重试')
      const nextPinned = Boolean(data.isProfilePinned)
      setIsProfilePinned(nextPinned)
      updatePostInProfileWorksCaches(postId, { isProfilePinned: nextPinned })
      setMenuOpen(false)
      router.refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function updateVisibility(nextVisibility: 'PUBLIC' | 'PRIVATE') {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/posts/${postId}/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility: nextVisibility }),
      })
      const data = await response.json().catch(() => ({})) as { visibility?: unknown; message?: unknown }
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '操作失败，请稍后重试')
      const appliedVisibility = data.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC'
      setVisibility(appliedVisibility)
      updatePostInProfileWorksCaches(postId, { visibility: appliedVisibility, isPrivate: appliedVisibility === 'PRIVATE' })
      notifyForumDiscoveryFeedChanged({ postId, allBoards: true })
      setMenuOpen(false)
      router.refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  function requestFeatureChange(nextIsFeatured: boolean) {
    if (isSubmitting) return
    setError('')
    setMenuOpen(false)
    setFeatureConfirm(nextIsFeatured)
  }

  return (
    <div ref={menuRef} className="post-management-menu">
      <button
        type="button"
        className={`post-management-menu-trigger${trigger === 'paper-plane' ? ' is-paper-plane' : ''}`}
        aria-label={'\u5e16\u5b50\u64cd\u4f5c'}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((value) => !value)}
      >
        {trigger === 'paper-plane' ? (
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" width="21" height="21">
            <path d="M21.3 3.2 2.9 10.4c-.9.4-.9 1.7.1 2l4.6 1.5 1.7 5.1c.3.9 1.5 1 2 .2l2.3-3 4.1 3.1c.7.5 1.7.1 1.9-.7l3-13.9c.2-.9-.6-1.6-1.3-1.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M8.2 13.6 20 4.4l-8.6 10.5-.2 3.3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
          </svg>
        ) : '\u22ef'}
      </button>
      {menuOpen ? (
        <div className="post-management-menu-panel" role="menu">
          {leadingItem ? (
            <>
              <button
                type="button"
                role="menuitem"
                className="is-leading"
                onClick={() => { setMenuOpen(false); leadingItem.onSelect() }}
              >
                {leadingItem.label}
              </button>
              <span className="post-management-menu-divider" role="separator" />
            </>
          ) : null}
          {canEdit ? (
            <button
              type="button"
              role="menuitem"
              disabled={isSubmitting}
              onClick={() => { setMenuOpen(false); router.push(postEditHref(postId, returnTo)) }}
            >
              编辑帖子
            </button>
          ) : null}
          {canProfilePin ? (
            <>
              <button type="button" role="menuitem" disabled={isSubmitting} onClick={() => void updateProfilePin(!isProfilePinned)}>
                {isProfilePinned ? '取消置顶笔记' : '置顶笔记'}
              </button>
              <button type="button" role="menuitem" disabled={isSubmitting} onClick={() => void updateVisibility(visibility === 'PRIVATE' ? 'PUBLIC' : 'PRIVATE')}>
                {visibility === 'PRIVATE' ? '恢复公开可见' : '仅自己可见'}
              </button>
            </>
          ) : null}
          {canManage ? (
            <>
              <button type="button" role="menuitem" disabled={isSubmitting} onClick={() => void updatePost({ isPinned: !isPinned })}>
                {isPinned ? '\u53d6\u6d88\u7f6e\u9876' : '\u7f6e\u9876\u5e16\u5b50'}
              </button>
              <button type="button" role="menuitem" disabled={isSubmitting} onClick={() => requestFeatureChange(!isFeatured)}>
                {isFeatured ? '\u53d6\u6d88\u7cbe\u534e' : '\u8bbe\u4e3a\u7cbe\u534e'}
              </button>
            </>
          ) : null}
          {canDelete ? (
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              disabled={isSubmitting}
              onClick={() => { setMenuOpen(false); setConfirmDelete(true) }}
            >
              {'\u5220\u9664\u5e16\u5b50'}
            </button>
          ) : null}
          {error ? <p role="alert">{error}</p> : null}
        </div>
      ) : null}
      {featureConfirm !== null ? (
        <PostFeatureConfirmDialog
          open
          nextIsFeatured={featureConfirm}
          loading={isSubmitting}
          error={error}
          onConfirm={() => { if (featureConfirm !== null) void updatePost({ isFeatured: featureConfirm }) }}
          onCancel={() => setFeatureConfirm(null)}
        />
      ) : null}
      {confirmDelete ? (
        <div className="post-management-menu-confirm-backdrop" role="presentation">
          <div className="post-management-menu-confirm" role="dialog" aria-modal="true" aria-labelledby={`post-delete-title-${postId}`}>
            <h2 id={`post-delete-title-${postId}`}>{'\u786e\u8ba4\u5220\u9664\u5e16\u5b50'}</h2>
            <p>{'\u5220\u9664\u540e\u5c06\u65e0\u6cd5\u6062\u590d\uff0c\u786e\u5b9a\u7ee7\u7eed\uff1f'}</p>
            <div>
              <button type="button" disabled={isSubmitting} onClick={() => setConfirmDelete(false)}>{'\u53d6\u6d88'}</button>
              <button type="button" className="is-danger" disabled={isSubmitting} onClick={() => void updatePost({ isDeleted: true })}>
                {isSubmitting ? '\u5220\u9664\u4e2d...' : '\u786e\u8ba4\u5220\u9664'}
              </button>
            </div>
          </div>
        </div>
  ) : null}
    </div>
  )
}

export function PersonalPostPinMenu({
  postId,
  initialIsPinned,
  initialVisibility = 'PUBLIC',
  onChanged,
  canDelete = true,
  onDeleted,
}: Readonly<{
  postId: string
  initialIsPinned: boolean
  initialVisibility?: 'PUBLIC' | 'PRIVATE'
  onChanged?: () => void
  /** 是否允许删除（个人主页发帖记录默认开启）。 */
  canDelete?: boolean
  /** 删除成功后的回调：个人主页场景下仅刷新列表，绝不跳转。 */
  onDeleted?: () => void
}>) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [isPinned, setIsPinned] = useState(initialIsPinned)
  const [visibility, setVisibility] = useState<'PUBLIC' | 'PRIVATE'>(initialVisibility)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!menuOpen) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  async function updateProfilePin(nextIsPinned: boolean) {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/posts/${postId}/profile-pin`, {
        method: nextIsPinned ? 'POST' : 'DELETE',
        cache: 'no-store',
      })
      const data = await response.json().catch(() => ({})) as { isProfilePinned?: unknown; message?: unknown }
      if (!response.ok) {
        throw new Error(typeof data.message === 'string' ? data.message : '操作失败，请稍后重试')
      }
      const nextPinned = Boolean(data.isProfilePinned)
      setIsPinned(nextPinned)
      updatePostInProfileWorksCaches(postId, { isProfilePinned: nextPinned })
      setMenuOpen(false)
      onChanged?.()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function updateVisibility(nextVisibility: 'PUBLIC' | 'PRIVATE') {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/posts/${postId}/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility: nextVisibility }),
      })
      const data = await response.json().catch(() => ({})) as { visibility?: unknown; message?: unknown }
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '操作失败，请稍后重试')
      const appliedVisibility = data.visibility === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC'
      setVisibility(appliedVisibility)
      updatePostInProfileWorksCaches(postId, { visibility: appliedVisibility, isPrivate: appliedVisibility === 'PRIVATE' })
      notifyForumDiscoveryFeedChanged({ postId, allBoards: true })
      setMenuOpen(false)
      onChanged?.()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '操作失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function deleteOwnPost() {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/posts/${postId}`, { method: 'DELETE', cache: 'no-store' })
      const data = await response.json().catch(() => ({})) as { message?: unknown }
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '删除失败，请稍后重试')
      setConfirmDelete(false)
      setMenuOpen(false)
      markPostDeleted(postId)
      removePostFromProfileWorksCaches(postId)
      notifyForumDiscoveryPostDeleted(postId)
      // #4 个人主页单帖删除：仅刷新列表，绝不使用路由跳转（不跳首页、不跳广场、不跳详情页）。
      onDeleted?.()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '删除失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div ref={menuRef} className="post-management-menu">
      <button
        type="button"
        className="post-management-menu-trigger"
        aria-label="个人主页帖子操作"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((value) => !value)}
      >
        ⋯
      </button>
      {menuOpen ? (
        <div className="post-management-menu-panel" role="menu">
          <button type="button" role="menuitem" disabled={isSubmitting} onClick={() => void updateProfilePin(!isPinned)}>
            {isPinned ? '取消置顶' : '置顶笔记'}
          </button>
          <button type="button" role="menuitem" disabled={isSubmitting} onClick={() => void updateVisibility(visibility === 'PRIVATE' ? 'PUBLIC' : 'PRIVATE')}>
            {visibility === 'PRIVATE' ? '恢复公开可见' : '仅自己可见'}
          </button>
          {canDelete ? (
            <button type="button" role="menuitem" className="is-danger" disabled={isSubmitting} onClick={() => setConfirmDelete(true)}>
              删除帖子
            </button>
          ) : null}
          {error ? <p role="alert">{error}</p> : null}
        </div>
      ) : null}
      {confirmDelete ? (
        <ConfirmDialog
          open
          title="删除帖子"
          description="确定要删除这篇帖子吗？删除后无法恢复，且会移除其在个人主页的展示。"
          confirmLabel="确认删除"
          cancelLabel="取消"
          loading={isSubmitting}
          onConfirm={() => void deleteOwnPost()}
          onCancel={() => { if (!isSubmitting) setConfirmDelete(false) }}
        />
      ) : null}
    </div>
  )
}

export function AdminPostActions({
  postId,
  isPinned,
  isFeatured,
  redirectTo,
  onDeleted,
}: Readonly<{
  postId: string
  isPinned: boolean
  isFeatured: boolean
  redirectTo?: string
  onDeleted?: () => void
}>) {
  const router = useRouter()
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [featureConfirm, setFeatureConfirm] = useState<boolean | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function updatePost(payload: { isPinned?: boolean; isFeatured?: boolean; isDeleted?: boolean }) {
    if (isSubmitting) return
    setError('')
    setMessage('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/posts/${postId}`, payload.isDeleted
        ? { method: 'DELETE', cache: 'no-store' }
        : {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '管理员操作失败，请稍后重试')

    if (payload.isDeleted) {
      setConfirmDelete(false)
      setMessage('帖子已成功删除。')
      markPostDeleted(postId)
      removePostFromProfileWorksCaches(postId)
      notifyForumDiscoveryPostDeleted(postId)
      onDeleted?.()
      if (redirectTo) {
        setTimeout(() => {
          router.replace(redirectTo)
        }, 700)
      }
      return
    }

    if (typeof payload.isFeatured === 'boolean') setFeatureConfirm(null)
    router.refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '管理员操作失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="relative flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => updatePost({ isPinned: !isPinned })}
        disabled={isSubmitting}
        className="rounded-lg border border-sky-200 px-3 py-2 text-sm font-black disabled:opacity-60"
      >
        {isPinned ? '取消置顶' : '置顶'}
      </button>
      <button
        type="button"
        onClick={() => setFeatureConfirm(!isFeatured)}
        disabled={isSubmitting}
        className="rounded-lg border border-sky-200 px-3 py-2 text-sm font-black disabled:opacity-60"
      >
        {isFeatured ? '取消精华' : '设为精华'}
      </button>
      {featureConfirm !== null ? (
        <PostFeatureConfirmDialog
          open
          nextIsFeatured={featureConfirm}
          loading={isSubmitting}
          error={error}
          onConfirm={() => { if (featureConfirm !== null) void updatePost({ isFeatured: featureConfirm }) }}
          onCancel={() => setFeatureConfirm(null)}
        />
      ) : null}
      <button
        type="button"
        onClick={() => setConfirmDelete(true)}
        disabled={isSubmitting}
        className="rounded-lg border border-red-200 px-3 py-2 text-sm font-black text-red-600 disabled:opacity-60"
      >
        {isSubmitting ? '处理中...' : '删除'}
      </button>

      {confirmDelete ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/25 px-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-[24px] border border-sky-100 bg-white p-6 shadow-2xl shadow-sky-900/15">
            <h3 className="text-xl font-black text-brand-950">确认删除帖子</h3>
            <p className="mt-3 text-sm font-bold leading-7 text-slate-600">删除后将无法恢复，确定继续？</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                onClick={() => setConfirmDelete(false)}
                disabled={isSubmitting}
                className="rounded-full bg-sky-50 px-5 py-3 text-sm font-black text-brand-700 disabled:opacity-60"
              >
                取消
              </button>
              <button
                onClick={() => updatePost({ isDeleted: true })}
                disabled={isSubmitting}
                className="rounded-full bg-red-600 px-5 py-3 text-sm font-black text-white disabled:opacity-60"
              >
                {isSubmitting ? '删除中...' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {message ? <p className="w-full text-sm font-bold text-emerald-600">{message}</p> : null}
      {error ? <p className="w-full text-sm font-bold text-red-600">{error}</p> : null}
    </div>
  )
}

export function DeletePostButton({
  postId,
  redirectTo,
  onDeleted,
  label = '删除',
}: Readonly<{
  postId: string
  redirectTo?: string
  onDeleted?: () => void
  label?: string
}>) {
  const router = useRouter()
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  async function deletePost() {
    if (isDeleting) return
    setError('')
    setMessage('')
    setIsDeleting(true)
    try {
      const response = await fetch(`/api/posts/${postId}`, { method: 'DELETE', cache: 'no-store' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '删除帖子失败，请稍后重试')

    setConfirmDelete(false)
    setMessage('帖子已删除')
    markPostDeleted(postId)
    removePostFromProfileWorksCaches(postId)
    notifyForumDiscoveryPostDeleted(postId)
    onDeleted?.()
    if (redirectTo) {
      setTimeout(() => {
        router.replace(redirectTo)
      }, 700)
    } else {
      router.refresh()
    }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '删除帖子失败，请稍后重试')
    } finally {
      setIsDeleting(false)
    }
  }

  return (
    <div className="relative flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => setConfirmDelete(true)}
        disabled={isDeleting}
        className="rounded-lg border border-red-200 px-3 py-2 text-sm font-black text-red-600 disabled:opacity-60"
      >
        {isDeleting ? '删除中...' : label}
      </button>

      {confirmDelete ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/25 px-4 backdrop-blur-sm">
          <div className="w-full max-w-sm rounded-[24px] border border-sky-100 bg-white p-6 shadow-2xl shadow-sky-900/15">
            <h3 className="text-xl font-black text-brand-950">确认删除帖子</h3>
            <p className="mt-3 text-sm font-bold leading-7 text-slate-600">确定删除这篇帖子吗？删除后不可恢复。</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                disabled={isDeleting}
                className="rounded-full bg-sky-50 px-5 py-3 text-sm font-black text-brand-700 disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="button"
                onClick={deletePost}
                disabled={isDeleting}
                className="rounded-full bg-red-600 px-5 py-3 text-sm font-black text-white disabled:opacity-60"
              >
                {isDeleting ? '删除中...' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {message ? <p className="w-full text-sm font-bold text-emerald-600">{message}</p> : null}
      {error ? <p className="w-full text-sm font-bold text-red-600">{error}</p> : null}
    </div>
  )
}
