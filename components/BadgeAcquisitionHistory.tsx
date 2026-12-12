'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BadgeDetailDialog } from '@/components/BadgeCollectionPanel'
import { BadgeImage, BadgeName } from '@/components/UserDisplayName'
import type { BadgeView, EquippedBadgeView } from '@/lib/badge-types'
import { rememberPublicBadgeEquipment } from '@/lib/public-badge-equipment-memory'

type HistoryItem = { recordId: string; badge: BadgeView; status: string }
type HistoryPage = { items: HistoryItem[]; nextCursor: string | null }
type EquipmentResult = { message?: string; equippedBadges?: EquippedBadgeView[]; publicEquippedBadges?: EquippedBadgeView[] }

const dateFormat = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' })
const historyLabels: Record<string, string> = { GRAYED: '已灰化', EXPIRED: '已过期', REVOKED: '已收回' }

export function BadgeAcquisitionHistory({ uid, ownerId }: { uid: number; ownerId?: string }) {
  const [items, setItems] = useState<HistoryItem[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [equipmentError, setEquipmentError] = useState('')
  const readRequest = useRef<AbortController | null>(null)
  const writeRequest = useRef<AbortController | null>(null)
  const latestEquipment = useRef<ReadonlySet<string> | null>(null)
  const selected = items.find((row) => row.recordId === selectedId)
  const applyEquipment = (row: HistoryItem, equipment: ReadonlySet<string>) =>
    ({ ...row, badge: { ...row.badge, isEquipped: row.status === 'ACTIVE' && equipment.has(row.badge.id) } })

  const load = useCallback(async (after: string | null) => {
    if (readRequest.current) return
    const request = new AbortController()
    readRequest.current = request
    const before = latestEquipment.current
    setError('')
    setLoading(true)
    const query = new URLSearchParams({ view: 'history', scope: ownerId ? 'owner' : 'public' })
    if (after) query.set('cursor', after)
    try {
      const response = await fetch('/api/users/' + uid + '/badges?' + query.toString(), { cache: 'no-store', signal: request.signal })
      const data = await response.json() as HistoryPage | { message?: string }
      if (request.signal.aborted) return
      if (!response.ok || !('items' in data)) {
        if (response.status === 404 || response.status === 409) {
          setItems([])
          setSelectedId(null)
          setCursor(null)
        }
        throw new Error(('message' in data && data.message) || '暂时无法加载勋章记录')
      }
      const snapshot = latestEquipment.current
      const next = snapshot && before !== snapshot ? data.items.map((row) => applyEquipment(row, snapshot)) : data.items
      setItems((previous) => {
        if (!after) return next
        const known = new Set(previous.map((row) => row.recordId))
        return [...previous, ...next.filter((row) => !known.has(row.recordId))]
      })
      setCursor(data.nextCursor)
      setLoaded(true)
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : '暂时无法加载勋章记录')
    } finally {
      if (readRequest.current === request) {
        readRequest.current = null
        setLoading(false)
      }
    }
  }, [ownerId, uid])

  useEffect(() => {
    void load(null)
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ uid?: number; equippedBadges?: EquippedBadgeView[] }>).detail
      if (!ownerId || detail?.uid !== uid || !Array.isArray(detail.equippedBadges)) return
      const equipment = new Set(detail.equippedBadges.map((badge) => badge.id))
      latestEquipment.current = equipment
      setItems((previous) => previous.map((row) => applyEquipment(row, equipment)))
    }
    window.addEventListener('eason-badge-updated', sync)
    return () => {
      readRequest.current?.abort()
      readRequest.current = null
      writeRequest.current?.abort()
      writeRequest.current = null
      window.removeEventListener('eason-badge-updated', sync)
    }
  }, [load, ownerId, uid])

  const canEquip = Boolean(ownerId && selected?.status === 'ACTIVE' && selected.badge.isWearable && selected.badge.isEnabled)
  async function changeEquipment(equip: boolean) {
    if (!ownerId || !selected || !canEquip || writeRequest.current) return
    const request = new AbortController()
    writeRequest.current = request
    setSaving(true)
    setEquipmentError('')
    try {
      const response = await fetch('/api/users/me/badge/equip', {
        method: equip ? 'POST' : 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ badgeId: selected.badge.id, expectedUid: uid }), signal: request.signal,
      })
      const data = await response.json() as EquipmentResult
      if (!response.ok || !Array.isArray(data.equippedBadges)) throw new Error(data.message || '佩戴状态更新失败')
      if (request.signal.aborted) return
      if (Array.isArray(data.publicEquippedBadges)) rememberPublicBadgeEquipment(ownerId, uid, data.publicEquippedBadges)
      window.dispatchEvent(new CustomEvent('eason-badge-updated', { detail: { uid, ...data, equippedBadge: data.equippedBadges[0] ?? null } }))
    } catch (cause) {
      if (!request.signal.aborted) setEquipmentError(cause instanceof Error ? cause.message : '佩戴状态更新失败')
    } finally {
      if (writeRequest.current === request) {
        writeRequest.current = null
        setSaving(false)
      }
    }
  }

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-5" aria-busy={loading}>
      <h1 className="mb-3 text-lg font-black text-[var(--foreground)]">勋章获得记录</h1>
      {error ? <p role="alert" className="my-3 text-sm text-red-600">{error}</p> : null}
      <div className="grid grid-cols-2 gap-2" data-badge-history-grid>
        {items.map(({ recordId, badge, status }) => (
          <button key={recordId} type="button" onClick={() => { setSelectedId(recordId); setEquipmentError('') }} className="flex min-w-0 items-center gap-2 rounded-xl bg-[var(--surface-subtle)] p-2 text-left">
            <span className="shrink-0"><BadgeImage badge={{ ...badge, effectType: 'NONE' }} size="inline" grayscale={status !== 'ACTIVE'} /></span>
            <span className="min-w-0">
              <BadgeName badge={badge} className="block break-words text-sm font-black text-[var(--foreground)]" />
              <span className="block text-xs text-[var(--foreground-muted)]">{badge.obtainedAt ? dateFormat.format(new Date(badge.obtainedAt)) : ''}</span>
              {ownerId || historyLabels[status] ? <span className="block text-xs text-[var(--foreground-muted)]">{historyLabels[status] || (badge.isEquipped ? '已佩戴' : '未佩戴')}</span> : null}
            </span>
          </button>
        ))}
      </div>
      {!loading && loaded && !items.length && !error ? <p className="py-4 text-sm text-[var(--foreground-muted)]">还没有获得记录。</p> : null}
      {loading ? <p role="status" className="py-3 text-sm text-[var(--foreground-muted)]">加载中…</p> : null}
      {!loading && (cursor || error) ? <button type="button" className="mt-3 rounded-lg border border-[var(--border)] px-3 py-2 text-sm text-[var(--primary)]" onClick={() => void load(cursor)}>{error ? '重试' : '加载更多'}</button> : null}
      {selected ? <BadgeDetailDialog badge={selected.badge} tierItems={[]} onClose={() => setSelectedId(null)} canEquip={canEquip} onEquip={() => void changeEquipment(true)} onUnequip={() => void changeEquipment(false)} busy={saving} equipmentError={equipmentError} /> : null}
    </section>
  )
}