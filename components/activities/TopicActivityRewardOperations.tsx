'use client'

import { useRef, useState } from 'react'

type RewardRow = {
  id: string; kind: string; origin: string; status: string; points: number | null; grantedAt: string | null
  User: { uid: number }; Badge: { name: string } | null
}

const statuses: Record<string, string> = {
  REVIEW: '待审核', REJECTED: '审核未通过', PENDING: '待发放', PROCESSING: '发放中', GRANTED: '已发放', FAILED: '发放失败', CANCELLED: '已取消',
}
const originLabels: Record<string, string> = { PLATFORM: '平台任务', FIXED: '固定奖励', BADGE: '勋章' }

export function TopicActivityRewardOperations({ activityId }: { activityId: string }) {
  const [rows, setRows] = useState<RewardRow[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const inflight = useRef(false)
  const endpoint = '/api/admin/activities/' + encodeURIComponent(activityId) + '/v2/reward-operations'

  async function run(kind: 'read' | 'more' | 'retry', rewardId?: string) {
    if (inflight.current) return
    inflight.current = true; setBusy(true); setMessage('')
    try {
      const response = await fetch(endpoint + (kind === 'more' && next ? '?after=' + encodeURIComponent(next) : ''), kind === 'retry'
        ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rewardId }) }
        : { credentials: 'same-origin', cache: 'no-store' })
      const body = await response.json().catch(() => null)
      if (!response.ok || !body) throw new Error(body?.message || '操作失败，请稍后重试。')
      if (kind === 'retry') {
        setRows(previous => previous?.map(row => row.id === rewardId ? { ...row, status: body.status } : row) ?? null)
        setMessage(body.queued ? '已加入重试队列，不会马上发奖。' : '状态已变化，没有重复提交。')
      } else {
        setRows(previous => kind === 'more' ? [...(previous ?? []), ...body.rewards] : body.rewards)
        setNext(body.next ?? null)
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : '操作失败，请重试。') }
    finally { inflight.current = false; setBusy(false) }
  }

  return <section aria-label="奖项发放明细" className="space-y-2 rounded border border-[var(--border)] p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-bold">奖项发放明细</h3>
      <button type="button" className="rounded border px-3 py-1" disabled={busy} onClick={() => void run('read')}>
        {rows ? '刷新' : '查看发放明细'}
      </button>
    </div>
    {message && <p role="status">{message}</p>}
    {rows?.length ? <ul className="divide-y divide-[var(--border)]">
      {rows.map(row => <li key={row.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
        <span>UID {row.User.uid} · {originLabels[row.origin] || row.origin} · {row.Badge?.name || (row.points === null ? '奖励' : row.points + ' 挂号费')}</span>
        <strong>{statuses[row.status] || row.status}</strong>
        {row.grantedAt && <time dateTime={row.grantedAt}>{new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(new Date(row.grantedAt))}</time>}
        {row.status === 'FAILED' && <button type="button" className="rounded border px-2 py-1" disabled={busy} onClick={() => void run('retry', row.id)}>排队重试</button>}
      </li>)}
    </ul> : rows ? <p className="text-sm">暂无发放记录。</p> : null}
    {next && <button type="button" className="rounded border px-3 py-1" disabled={busy} onClick={() => void run('more')}>加载更多</button>}
  </section>
}
