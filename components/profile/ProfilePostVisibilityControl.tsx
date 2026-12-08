'use client'

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ConfirmDialog } from '@/components/ConfirmDialog'

type Visibility = 'PRIVATE' | 'PUBLIC'

export function ProfilePostVisibilityControl({ postId, pinned, artwork, onApplied }: Readonly<{
  postId: string
  pinned: boolean
  artwork: boolean
  onApplied: (visibility: Visibility, moderationStatus?: string) => void
}>) {
  const locked = useRef(false)
  const [open, setOpen] = useState(false)
  const [selection, setSelection] = useState<Visibility>('PRIVATE')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (locked.current || selection === 'PRIVATE') return
    locked.current = true
    setPending(true)
    setError('')
    try {
      const response = await fetch(`/api/posts/${encodeURIComponent(postId)}/visibility`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visibility: selection }),
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || result?.postId !== postId || result?.visibility !== selection) {
        throw new Error(typeof result?.message === 'string' ? result.message : '修改可见范围失败，请稍后重试。')
      }
      setOpen(false)
      onApplied(result.visibility, result.moderationStatus)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '修改可见范围失败，请稍后重试。')
    } finally {
      setPending(false)
      locked.current = false
    }
  }

  return <>
    <button type="button" className="profile-v2-private-trigger" data-pinned={pinned || undefined}
      data-artwork={artwork || undefined} aria-label="仅自己可见，修改帖子可见范围" title="仅自己可见"
      onClick={() => { setSelection('PRIVATE'); setError(''); setOpen(true) }}>
      <svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <circle cx="8" cy="6.5" r="2.7" />
        <path d="M2.6 16v-1.4A4.6 4.6 0 0 1 7.2 10h1.6a4.6 4.6 0 0 1 4.6 4.6V16zM13 4.2a2.6 2.6 0 0 1 0 5.1m1.6 1.3a4.4 4.4 0 0 1 2.8 4.1V16" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
    {open && createPortal(
      <ConfirmDialog open title="帖子可见范围" description="当前：仅自己可见"
        confirmLabel="确定" tone="default" loading={pending} confirmDisabled={selection === 'PRIVATE'}
        error={error} onConfirm={() => void save()} onCancel={() => { if (!locked.current) setOpen(false) }}>
        <fieldset className="mt-3 space-y-2" disabled={pending}>
          <legend className="sr-only">选择新的可见范围</legend>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded border border-slate-200 px-3 text-sm font-bold text-slate-700">
            <input type="radio" name="profile-post-visibility" checked={selection === 'PRIVATE'} onChange={() => setSelection('PRIVATE')} />
            仅自己可见
          </label>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded border border-slate-200 px-3 text-sm font-bold text-slate-700">
            <input type="radio" name="profile-post-visibility" checked={selection === 'PUBLIC'} onChange={() => setSelection('PUBLIC')} />
            公开可见
          </label>
        </fieldset>
        {selection === 'PUBLIC' && <p className="mt-2 text-xs leading-5 text-slate-500">恢复公开后，帖子将按现有规则审核。</p>}
      </ConfirmDialog>, document.body)}
  </>
}
