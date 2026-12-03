'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { formatUid } from '@/lib/uid'
import type { FriendDockUser } from '@/lib/friend-types'

/**
 * 双向关注好友机制的主页操作条：
 * - 双方未关注 → 关注
 * - 我已关注、对方未回 → 已关注（点击 = 取关确认）
 * - 对方已关注、我未回 → 回关
 * - 互相关注 → 互相关注 + 私聊入口（点击 = 取关确认）
 * 旧版申请审批与解除好友的独立入口已全部移除（详见 lib/friends.ts 兼容层）。
 */
type PairRelation = 'NONE' | 'FOLLOWING' | 'FOLLOW_BACK' | 'MUTUAL'

/**
 * V1.2 紧凑操作条：高度 30–32px、字号 12–13px、图标 14px、统一圆角与内边距。
 * 左侧「去聊天 / 修改备注」，右侧「关注 / 取消关注」；360px 窄屏保持同行。
 */
const socialButtonBase = 'inline-flex h-[31px] min-w-0 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-sm border px-2.5 text-xs font-black transition disabled:cursor-wait disabled:opacity-60'
const chatActionClass = `${socialButtonBase} border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90`
const followPrimaryClass = `${socialButtonBase} border-[var(--primary)] bg-[var(--primary)] text-[var(--primary-foreground)] hover:opacity-90`
const followMutedClass = `${socialButtonBase} border-[var(--border)] bg-[var(--surface)] text-[var(--primary)] hover:bg-[var(--surface-subtle)]`
const destructiveActionClass = `${socialButtonBase} border-[var(--danger)] bg-transparent text-[var(--danger)] hover:bg-[var(--surface-subtle)]`

function ChatIcon() {
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.2 2.8h11.6v8.1H7.6L4.1 13.4v-2.5H2.2z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
}

export function FriendProfileActions({
  targetUserId,
  targetUid,
  publicLiveCount,
  hasViewer,
  initialIsFollowed,
  followsViewer = false,
  initialIsBlocked,
  targetName,
  targetAvatarUrl = null,
  remarkEditor,
}: Readonly<{
  targetUserId: string
  targetUid: number
  publicLiveCount: number
  hasViewer: boolean
  /** 我是否已关注对方。 */
  initialIsFollowed: boolean
  /** 对方是否已关注我（决定「回关」与「互相关注」态）。 */
  followsViewer?: boolean
  initialIsBlocked: boolean
  targetName?: string
  targetAvatarUrl?: string | null
  /** 修改备注编辑器：由主页按 isFriend && !isBlocked 权限决定是否传入。 */
  remarkEditor?: React.ReactNode
}>) {
  const router = useRouter()
  const deriveRelation = (): PairRelation => {
    if (initialIsFollowed && followsViewer) return 'MUTUAL'
    if (initialIsFollowed) return 'FOLLOWING'
    if (followsViewer) return 'FOLLOW_BACK'
    return 'NONE'
  }
  const [relation, setRelation] = useState<PairRelation>(deriveRelation)
  // 确认面板用 portal 挂到 body：主页 pager 带 transform（拖拽位移），
  // 会创建堆叠上下文，把 z-[90] 的遮罩困在吸顶标签条之下导致无法点击。
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')

  const isMutual = relation === 'MUTUAL'

  function openChat() {
    // 复用好友面板的会话打开器：POST /api/direct-conversations 会复用已有会话。
    const friend: FriendDockUser = {
      id: targetUserId,
      uid: targetUid,
      nickname: targetName || `院友${targetUid}`,
      displayName: targetName || `院友${targetUid}`,
      avatarUrl: targetAvatarUrl,
      bio: null,
      isOnline: false,
      lastActiveAt: null,
      createdAt: '',
      level: 0,
      levelName: '',
      profile: null,
    }
    window.dispatchEvent(new CustomEvent('friend-dock:open', { detail: { action: 'chat', friend } }))
  }

  async function follow() {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/friends/${encodeURIComponent(targetUserId)}/follow`, {
        method: 'POST',
        credentials: 'same-origin',
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '关注失败，请稍后重试')
      setRelation(data.relation === 'MUTUAL' ? 'MUTUAL' : 'FOLLOWING')
      window.dispatchEvent(new Event('friend-dock:refresh'))
      router.refresh()
    } catch (followError) {
      setError(followError instanceof Error ? followError.message : '关注失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  async function unfollow() {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/friends/${encodeURIComponent(targetUserId)}/follow`, {
        method: 'DELETE',
        credentials: 'same-origin',
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : '取关失败，请稍后重试')
      setRelation(followsViewer ? 'FOLLOW_BACK' : 'NONE')
      setConfirmOpen(false)
      window.dispatchEvent(new Event('friend-dock:refresh'))
      window.dispatchEvent(new Event('unread-summary:refresh'))
      router.refresh()
    } catch (unfollowError) {
      setError(unfollowError instanceof Error ? unfollowError.message : '取关失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  const followButton = (() => {
    if (!hasViewer) return <Link href="/login" className={followMutedClass}>登录后关注</Link>
    if (initialIsBlocked) return null
    if (relation === 'MUTUAL' || relation === 'FOLLOWING') {
      return (
        <button type="button" className={destructiveActionClass} disabled={isSubmitting} aria-label="取消关注" onClick={() => { setError(''); setConfirmOpen(true) }}>
          取消关注
        </button>
      )
    }
    return (
      <button type="button" className={followPrimaryClass} disabled={isSubmitting} onClick={() => void follow()}>
        {isSubmitting ? '处理中…' : relation === 'FOLLOW_BACK' ? '回关' : '关注'}
      </button>
    )
  })()

  return (
    <>
      <div className="profile-actions-groups profile-v2-social-row">
        <div className="profile-actions-main profile-v2-social-left">
          {hasViewer && (isMutual || relation === 'FOLLOWING') && !initialIsBlocked ? (
            <button type="button" className={chatActionClass} onClick={openChat}>
              <ChatIcon />去聊天
            </button>
          ) : null}
          {remarkEditor ? <span className="profile-v2-remark-inline">{remarkEditor}</span> : null}
        </div>
        <div className="profile-actions-danger profile-v2-social-right">
          {followButton}
        </div>
        {error ? <p role="alert" className="profile-v2-social-error">{error}</p> : null}
        {publicLiveCount > 0 ? <Link href={`/user/${formatUid(targetUid)}/live`} className="profile-v2-social-live">TA的现场</Link> : null}
      </div>
      {mounted ? createPortal(
        <ConfirmDialog
          open={confirmOpen}
        title="确定取消关注吗？"
        description={isMutual
          ? '取消关注后你们将不再互相关注、不再是好友，也无法继续给对方发新的私聊消息；历史聊天记录会保留。'
          : '取消关注后需要重新关注才能再次收到对方的动态。'}
        confirmLabel="取消关注"
        loading={isSubmitting}
        onConfirm={() => void unfollow()}
          onCancel={() => {
            if (!isSubmitting) setConfirmOpen(false)
          }}
        />,
        document.body,
      ) : null}
    </>
  )
}
