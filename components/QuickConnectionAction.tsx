'use client'

import { useEffect, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { hasQuickFollow, observeQuickRelationship, predictQuickRelation, requestQuickRelationship } from '@/lib/quick-relationship'
import type { QuickRelation as Relation } from '@/lib/quick-relationship'

const labels: Record<Relation, string> = { NONE: '关注', FOLLOW_BACK: '回关', FOLLOWING: '已关注', MUTUAL: '已互关' }

export function QuickConnectionAction({ viewerId, targetId, targetName, initialRelation, compact = false }: {
  viewerId: string
  targetId: string
  targetName: string
  initialRelation: Relation
  compact?: boolean
}) {
  const [relation, setRelation] = useState(initialRelation)
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  const followed = hasQuickFollow(relation)
  useEffect(() => observeQuickRelationship(viewerId, targetId, setRelation), [viewerId, targetId])

  async function update() {
    if (pending) return
    setError('')
    setPending(true)
    setRelation(predictQuickRelation(relation, !followed))
    try {
      const next = await requestQuickRelationship(viewerId, targetId, !followed, relation)
      setRelation(next ?? relation)
    } catch (reason) {
      setRelation(relation)
      setError(reason instanceof Error ? reason.message : '操作失败，请稍后重试。')
    } finally {
      setPending(false)
      setConfirm(false)
    }
  }

  return <div className={compact ? "relative flex shrink-0 flex-col items-end gap-1 pl-1" : "flex shrink-0 flex-col items-end gap-1 px-2 py-1"}>
    <button type="button" data-connection-quick={compact || undefined} data-followed={compact ? followed : undefined} disabled={pending} aria-busy={pending} aria-label={labels[relation] + '：' + targetName}
      onClick={() => { if (followed) setConfirm(true); else void update() }}
      className={compact ? "h-9 w-[74px] shrink-0 whitespace-nowrap rounded-full border px-1.5 text-xs font-bold transition active:scale-95 disabled:opacity-70 " + (followed ? "border-[var(--border)] text-[var(--foreground-muted)] hover:bg-[var(--surface-subtle)]" : "border-[var(--primary)] bg-[var(--primary)] text-white") : "min-h-10 shrink-0 whitespace-nowrap rounded-sm border border-[var(--border)] px-2 text-xs font-black text-[var(--primary)] hover:bg-[var(--surface-subtle)] disabled:opacity-70"}>
      {labels[relation]}
    </button>
    {error ? <span role="alert" className="max-w-28 break-words text-right text-[11px] text-[var(--danger)]">{error}</span> : null}
    <ConfirmDialog open={confirm} title="取消关注" description={'确定取消关注「' + targetName + '」吗？'}
      confirmLabel="取消关注" loading={pending} onConfirm={() => void update()} onCancel={() => { if (!pending) setConfirm(false) }} />
  </div>
}
