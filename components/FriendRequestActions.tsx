'use client'

import { useRouter } from 'next/navigation'
import { useRef, useState } from 'react'
import type { FriendRequestSubmitResult } from '@/components/FriendRequestReasonDialog'

type AddFriendStatus = 'NONE' | 'PENDING' | 'FRIEND' | 'RECEIVED' | 'FOLLOWED'

export function AddFriendButton({
  uid,
  initialStatus,
  targetName = '对方',
  onStatusChange,
  buttonClassName,
}: Readonly<{
  uid: number
  initialStatus: AddFriendStatus
  targetName?: string
  onStatusChange?: (status: AddFriendStatus) => void
  buttonClassName?: string
}>) {
  const router = useRouter()
  const [status, setStatus] = useState<AddFriendStatus>(initialStatus)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const applyStatus = (nextStatus: AddFriendStatus) => {
    setStatus(nextStatus)
    onStatusChange?.(nextStatus)
  }

  // 双向关注 V2：旧「添加好友」按钮 = 直接关注（无需审核，无需申请理由）。
  // /api/friends/request 兼容层内部执行 followUser，互相关注时自动成为好友。
  if (status === 'FRIEND') return null

  const followed = status === 'FOLLOWED'

  async function follow() {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)
    try {
      const response = await fetch('/api/friends/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid, message: '' }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) {
        if (response.status === 409 && data.status === 'FRIEND') applyStatus('FRIEND')
        const message = typeof data.message === 'string' ? data.message : '关注失败，请稍后重试'
        setError(message)
        return
      }
      applyStatus(data.status === 'FRIEND' ? 'FRIEND' : 'FOLLOWED')
      window.dispatchEvent(new Event('friend-dock:refresh'))
      window.dispatchEvent(new Event('unread-summary:refresh'))
      router.refresh()
    } catch (followError) {
      setError(followError instanceof Error ? followError.message : '关注失败，请稍后重试')
    } finally {
      setIsSubmitting(false)
    }
  }

  const label = followed ? '已关注' : status === 'RECEIVED' ? '回关' : '关注'

  return (
    <div>
      <button
        type="button"
        onClick={() => void follow()}
        disabled={followed || isSubmitting}
        className={buttonClassName ?? `rounded-full px-4 py-2 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-70 ${
          followed || status === 'RECEIVED'
            ? 'border border-sky-100 bg-sky-50 text-brand-700 shadow-sm'
            : 'border border-sky-100 bg-brand-950 text-white shadow-sm hover:bg-brand-800'
        }`}
      >
        {isSubmitting ? '处理中…' : label}
      </button>
      {error ? <p className="mt-2 text-xs font-bold text-red-600">{error}</p> : null}
    </div>
  )
}

export function FriendRequestDecision({ requestId, onCompleted, layout = 'stacked' }: Readonly<{
  requestId: string
  onCompleted?: (action: 'accept' | 'reject') => void
  layout?: 'stacked' | 'inline'
}>) {
  const router = useRouter()
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function decide(action: 'accept' | 'reject') {
    if (isSubmitting) return
    setError('')
    setIsSubmitting(true)

    const response = await fetch(`/api/friends/requests/${requestId}/${action}`, {
      method: 'POST',
    })
    const data = await response.json().catch(() => ({}))
    setIsSubmitting(false)

    if (!response.ok) {
      setError(data.message || '操作失败')
      return
    }

    window.dispatchEvent(new Event('friend-dock:refresh'))
    window.dispatchEvent(new Event('unread-summary:refresh'))
    onCompleted?.(action)
    router.refresh()
  }

  const buttons = (
    <>
      <button
        type="button"
        onClick={() => decide('accept')}
        disabled={isSubmitting}
        className={layout === 'inline' ? 'friend-profile-card-action friend-profile-card-action-primary' : 'rounded-full bg-brand-950 px-4 py-2 text-sm font-black text-white disabled:opacity-60'}
      >
        接受
      </button>
      <button
        type="button"
        onClick={() => decide('reject')}
        disabled={isSubmitting}
        className={layout === 'inline' ? 'friend-profile-card-action friend-profile-card-action-secondary' : 'rounded-full bg-white px-4 py-2 text-sm font-black text-slate-600 disabled:opacity-60'}
      >
        拒绝
      </button>
    </>
  )

  if (layout === 'inline') {
    return (
      <>
        {buttons}
        {error ? <p className="friend-profile-card-request-error" role="alert">{error}</p> : null}
      </>
    )
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {buttons}
      {error ? <p className="w-full text-xs font-bold text-red-600" role="alert">{error}</p> : null}
    </div>
  )
}

export function FriendRequestCancel({ requestId }: Readonly<{ requestId: string }>) {
  const router = useRouter()
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  async function cancel() {
    if (isSubmitting || !window.confirm('确定取消这条好友申请吗？')) return
    setError('')
    setIsSubmitting(true)
    const response = await fetch(`/api/friends/requests/${requestId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'cancel' }),
    })
    const data = await response.json().catch(() => ({}))
    setIsSubmitting(false)
    if (!response.ok) {
      setError(data.message || '取消失败')
      return
    }
    window.dispatchEvent(new Event('friend-dock:refresh'))
    window.dispatchEvent(new Event('unread-summary:refresh'))
    router.refresh()
  }

  return (
    <div className="mt-3">
      <button type="button" onClick={cancel} disabled={isSubmitting} className="min-h-11 rounded-full bg-white px-4 text-sm font-black text-slate-600 disabled:opacity-60">
        {isSubmitting ? '取消中...' : '取消申请'}
      </button>
      {error ? <p className="mt-2 text-xs font-bold text-red-600">{error}</p> : null}
    </div>
  )
}
