'use client'

import { useMemo, useRef, useState } from 'react'
import { AvatarFramePreview } from '@/components/avatar/AvatarFramePreview'
import {
  AVATAR_FRAME_LIMITS,
  AVATAR_FRAME_MAX_FILE_SIZE,
  AVATAR_FRAME_RECOMMENDED_SIZE,
  type AvatarFramePlacement,
  type AvatarFrameValidityType,
} from '@/lib/avatar-frame'

export type AdminAvatarFrame = AvatarFramePlacement & {
  id: string
  name: string
  description: string | null
  imageUrl: string
  storageKey: string | null
  status: 'ACTIVE' | 'DISABLED'
  sortOrder: number
  defaultValidityType: AvatarFrameValidityType
  defaultValidityDays: number | null
  defaultExpiresAt: string | null
  createdAt: string
  updatedAt: string
  stats: { grantedUsers: number; equippedUsers: number; records: number }
}

type GrantRow = {
  id: string
  uid: number
  nickname: string
  sourceType: string
  sourceLabel: string | null
  grantedAt: string
  expiresAt: string | null
  status: string
  grantReason: string | null
  grantedBy: { uid: number; nickname: string } | null
}

type FormState = {
  id: string | null
  name: string
  description: string
  imageUrl: string
  storageKey: string
  avatarScale: number
  avatarOffsetX: number
  avatarOffsetY: number
  frameScale: number
  status: 'ACTIVE' | 'DISABLED'
  sortOrder: number
  defaultValidityType: AvatarFrameValidityType
  defaultValidityDays: number
  defaultExpiresAt: string
}

const EMPTY_FORM: FormState = {
  id: null,
  name: '',
  description: '',
  imageUrl: '',
  storageKey: '',
  avatarScale: 1,
  avatarOffsetX: 0,
  avatarOffsetY: 0,
  frameScale: 1,
  status: 'ACTIVE',
  sortOrder: 0,
  defaultValidityType: 'PERMANENT',
  defaultValidityDays: 30,
  defaultExpiresAt: '',
}

function toForm(frame: AdminAvatarFrame): FormState {
  return {
    id: frame.id,
    name: frame.name,
    description: frame.description || '',
    imageUrl: frame.imageUrl,
    storageKey: frame.storageKey || '',
    avatarScale: frame.avatarScale,
    avatarOffsetX: frame.avatarOffsetX,
    avatarOffsetY: frame.avatarOffsetY,
    frameScale: frame.frameScale,
    status: frame.status,
    sortOrder: frame.sortOrder,
    defaultValidityType: frame.defaultValidityType,
    defaultValidityDays: frame.defaultValidityDays ?? 30,
    defaultExpiresAt: frame.defaultExpiresAt ? frame.defaultExpiresAt.slice(0, 16) : '',
  }
}

function formatDate(value: string | null) {
  if (!value) return '永久有效'
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return '永久有效'
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date)
}

export function AvatarFrameManager({ initialFrames, avatarUrl, avatarFallback }: {
  initialFrames: AdminAvatarFrame[]
  avatarUrl: string | null
  avatarFallback: string
}) {
  const [frames, setFrames] = useState(initialFrames)
  const [form, setForm] = useState<FormState | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [grants, setGrants] = useState<{ frameId: string; rows: GrantRow[] } | null>(null)
  const [grantUid, setGrantUid] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const previewPlacement = useMemo<AvatarFramePlacement>(() => ({
    avatarScale: form?.avatarScale ?? 1,
    avatarOffsetX: form?.avatarOffsetX ?? 0,
    avatarOffsetY: form?.avatarOffsetY ?? 0,
    frameScale: form?.frameScale ?? 1,
  }), [form])

  async function reload() {
    const response = await fetch('/api/admin/avatar-frames', { cache: 'no-store' })
    if (!response.ok) return
    const payload = await response.json() as { frames?: AdminAvatarFrame[] }
    setFrames(payload.frames || [])
  }

  async function upload(file: File) {
    if (!form) return
    setError('')
    if (file.size > AVATAR_FRAME_MAX_FILE_SIZE) {
      setError(`头像框不能超过 ${Math.round(AVATAR_FRAME_MAX_FILE_SIZE / 1024 / 1024)}MB`)
      return
    }
    setBusy(true)
    try {
      const body = new FormData()
      body.append('file', file)
      const response = await fetch('/api/admin/avatar-frames/upload', { method: 'POST', body })
      const payload = await response.json().catch(() => null) as { imageUrl?: string; storageKey?: string; message?: string } | null
      if (!response.ok || !payload?.imageUrl) throw new Error(payload?.message || '上传失败')
      setForm({ ...form, imageUrl: payload.imageUrl, storageKey: payload.storageKey || '' })
      setMessage('头像框已上传，请检查透明区域与头像位置是否对齐')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '上传失败')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!form) return
    setBusy(true)
    setError('')
    try {
      const payload = {
        name: form.name,
        description: form.description,
        imageUrl: form.imageUrl,
        storageKey: form.storageKey,
        avatarScale: form.avatarScale,
        avatarOffsetX: form.avatarOffsetX,
        avatarOffsetY: form.avatarOffsetY,
        frameScale: form.frameScale,
        status: form.status,
        sortOrder: form.sortOrder,
        defaultValidityType: form.defaultValidityType,
        defaultValidityDays: form.defaultValidityType === 'DAYS' ? form.defaultValidityDays : null,
        defaultExpiresAt: form.defaultValidityType === 'FIXED_DATE' ? form.defaultExpiresAt : null,
      }
      const response = await fetch(form.id ? `/api/admin/avatar-frames/${form.id}` : '/api/admin/avatar-frames', {
        method: form.id ? 'PATCH' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => null) as { message?: string } | null
      if (!response.ok) throw new Error(result?.message || '保存失败')
      setMessage(form.id ? '头像框已更新' : '头像框已创建')
      setForm(null)
      await reload()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  async function toggleStatus(frame: AdminAvatarFrame) {
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/avatar-frames/${frame.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: frame.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }),
      })
      if (!response.ok) throw new Error('状态更新失败')
      await reload()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '状态更新失败')
    } finally {
      setBusy(false)
    }
  }

  async function remove(frame: AdminAvatarFrame) {
    if (!window.confirm(`确定删除头像框「${frame.name}」吗？删除后不可恢复。`)) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/admin/avatar-frames/${frame.id}`, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      })
      const payload = await response.json().catch(() => null) as { message?: string } | null
      if (!response.ok) throw new Error(payload?.message || '删除失败')
      setMessage('头像框已删除')
      await reload()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '删除失败')
    } finally {
      setBusy(false)
    }
  }

  async function loadGrants(frameId: string) {
    setGrants({ frameId, rows: [] })
    const response = await fetch(`/api/admin/avatar-frames/${frameId}/grants?pageSize=20`, { cache: 'no-store' })
    if (!response.ok) return
    const payload = await response.json() as { grants?: GrantRow[] }
    setGrants({ frameId, rows: payload.grants || [] })
  }

  async function grant(frameId: string) {
    if (!grantUid.trim()) { setError('请填写要发放的 UID'); return }
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`/api/admin/avatar-frames/${frameId}/grants`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ uid: Number(grantUid.trim()) }),
      })
      const payload = await response.json().catch(() => null) as { message?: string; created?: boolean; nickname?: string } | null
      if (!response.ok) throw new Error(payload?.message || '发放失败')
      setMessage(payload?.created ? `已发放给 ${payload.nickname}` : `${payload?.nickname} 今天已获得过该头像框，未重复发放`)
      setGrantUid('')
      await Promise.all([reload(), loadGrants(frameId)])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '发放失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5" data-avatar-frame-admin="true">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-brand-950 dark:text-slate-100">头像框管理</h1>
          <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
            上传透明 PNG（推荐 {AVATAR_FRAME_RECOMMENDED_SIZE}×{AVATAR_FRAME_RECOMMENDED_SIZE}），设置头像缩放与偏移后保存。删除仍被持有或活动引用的素材会被拒绝。
          </p>
        </div>
        <button type="button" onClick={() => { setForm({ ...EMPTY_FORM }); setError('') }} className="rounded-xl bg-brand-950 px-4 py-2 text-sm font-black text-white dark:bg-sky-400 dark:text-slate-900">
          新建头像框
        </button>
      </header>

      {message ? <p role="status" className="rounded-xl bg-sky-50 px-4 py-2 text-xs font-bold text-sky-800 dark:bg-slate-800 dark:text-sky-200">{message}</p> : null}
      {error ? <p role="alert" className="rounded-xl bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 dark:bg-rose-950 dark:text-rose-200">{error}</p> : null}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {frames.map((frame) => (
          <article key={frame.id} className="rounded-2xl border border-sky-100 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-admin-frame-card={frame.id}>
            <div className="flex items-start gap-3">
              <div className="grid h-20 w-20 shrink-0 place-items-center rounded-xl bg-slate-50 dark:bg-slate-800">
                <AvatarFramePreview frameImageUrl={frame.imageUrl} frameName={frame.name} avatarUrl={avatarUrl} avatarFallback={avatarFallback} placement={frame} size={68} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <strong className="truncate text-sm font-black">{frame.name}</strong>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-black ${frame.status === 'ACTIVE' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'}`}>
                    {frame.status === 'ACTIVE' ? '启用' : '停用'}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">{frame.description || '未填写描述'}</p>
                <p className="mt-1 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  获得 {frame.stats.grantedUsers} 人 · 佩戴 {frame.stats.equippedUsers} 人 · 记录 {frame.stats.records} 条
                </p>
                <p className="text-[11px] text-slate-400">默认有效期：{frame.defaultValidityType === 'PERMANENT' ? '永久' : frame.defaultValidityType === 'DAYS' ? `${frame.defaultValidityDays} 天` : formatDate(frame.defaultExpiresAt)}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold">
              <button type="button" onClick={() => { setForm(toForm(frame)); setError('') }} className="rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">编辑 / 定位</button>
              <button type="button" onClick={() => void toggleStatus(frame)} disabled={busy} className="rounded-lg border border-slate-200 px-2.5 py-1.5 disabled:opacity-50 dark:border-slate-700">{frame.status === 'ACTIVE' ? '停用' : '启用'}</button>
              <button type="button" onClick={() => void loadGrants(frame.id)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">发放记录</button>
              <button type="button" onClick={() => void remove(frame)} disabled={busy} className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-rose-600 disabled:opacity-50 dark:border-rose-900">删除</button>
            </div>
          </article>
        ))}
        {!frames.length ? <p className="rounded-2xl bg-sky-50 p-6 text-sm font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-300">还没有头像框，先上传一个透明 PNG。</p> : null}
      </div>

      {grants ? (
        <section className="rounded-2xl border border-sky-100 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-avatar-frame-grants="true">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black">发放记录</h2>
            <button type="button" onClick={() => setGrants(null)} className="text-xs font-bold text-slate-500">收起</button>
          </header>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">指定 UID 发放
              <input value={grantUid} onChange={(event) => setGrantUid(event.target.value)} inputMode="numeric" placeholder="例如 00001" className="ml-2 min-h-9 w-32 rounded-lg border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" />
            </label>
            <button type="button" onClick={() => void grant(grants.frameId)} disabled={busy} className="rounded-lg bg-brand-950 px-3 py-1.5 text-xs font-black text-white disabled:opacity-50 dark:bg-sky-400 dark:text-slate-900">发放</button>
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="text-slate-500 dark:text-slate-400">
                <tr><th className="py-1">用户</th><th>来源</th><th>获得时间</th><th>到期</th><th>状态</th><th>操作人</th></tr>
              </thead>
              <tbody>
                {grants.rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1.5 font-bold">{row.nickname}<span className="ml-1 text-slate-400">#{String(row.uid).padStart(5, '0')}</span></td>
                    <td>{row.sourceLabel || row.sourceType}</td>
                    <td>{formatDate(row.grantedAt)}</td>
                    <td>{formatDate(row.expiresAt)}</td>
                    <td>{row.status}</td>
                    <td>{row.grantedBy ? `${row.grantedBy.nickname}` : '系统'}</td>
                  </tr>
                ))}
                {!grants.rows.length ? <tr><td colSpan={6} className="py-4 text-center text-slate-500">暂无发放记录</td></tr> : null}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {form ? (
        <div className="fixed inset-0 z-[70] overflow-y-auto bg-slate-950/60 p-4" role="presentation">
          <section role="dialog" aria-modal="true" aria-label="头像框配置" className="mx-auto w-full max-w-3xl rounded-2xl bg-white p-5 dark:bg-slate-900" data-avatar-frame-editor="true">
            <header className="flex items-center justify-between">
              <h2 className="text-base font-black">{form.id ? '编辑头像框' : '新建头像框'}</h2>
              <button type="button" onClick={() => setForm(null)} aria-label="关闭" className="text-xl leading-none text-slate-400">×</button>
            </header>

            <div className="mt-4 grid gap-4 md:grid-cols-[220px_minmax(0,1fr)]">
              <div className="space-y-2">
                <div className="grid h-[220px] w-[220px] place-items-center rounded-2xl bg-[repeating-conic-gradient(#eef2f7_0%_25%,#ffffff_0%_50%)] bg-[length:16px_16px]">
                  {form.imageUrl
                    ? <AvatarFramePreview frameImageUrl={form.imageUrl} frameName={form.name || '预览'} avatarUrl={avatarUrl} avatarFallback={avatarFallback} placement={previewPlacement} size={200} />
                    : <p className="px-4 text-center text-xs font-bold text-slate-400">上传 PNG 后可在此检查透明区域与头像位置</p>}
                </div>
                <input ref={fileRef} type="file" accept="image/png" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file) }} />
                <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-black disabled:opacity-50 dark:border-slate-700">
                  {form.imageUrl ? '重新上传透明 PNG' : '上传透明 PNG'}
                </button>
                <p className="text-[10px] leading-relaxed text-slate-400">仅接受含 Alpha 通道的正方形 PNG，上限 {Math.round(AVATAR_FRAME_MAX_FILE_SIZE / 1024 / 1024)}MB。</p>
              </div>

              <div className="space-y-3">
                <label className="block text-xs font-black text-slate-600 dark:text-slate-300">名称
                  <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={80} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-3 dark:border-slate-600 dark:bg-slate-950" />
                </label>
                <label className="block text-xs font-black text-slate-600 dark:text-slate-300">描述
                  <input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={500} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-3 dark:border-slate-600 dark:bg-slate-950" />
                </label>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">头像缩放 {form.avatarScale.toFixed(2)}
                    <input type="range" min={AVATAR_FRAME_LIMITS.avatarScale.min} max={AVATAR_FRAME_LIMITS.avatarScale.max} step={0.01} value={form.avatarScale} onChange={(event) => setForm({ ...form, avatarScale: Number(event.target.value) })} className="mt-1 w-full" data-avatar-frame-field="avatarScale" />
                  </label>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">头像框缩放 {form.frameScale.toFixed(2)}
                    <input type="range" min={AVATAR_FRAME_LIMITS.frameScale.min} max={AVATAR_FRAME_LIMITS.frameScale.max} step={0.01} value={form.frameScale} onChange={(event) => setForm({ ...form, frameScale: Number(event.target.value) })} className="mt-1 w-full" data-avatar-frame-field="frameScale" />
                  </label>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">水平偏移 {form.avatarOffsetX}%
                    <input type="range" min={AVATAR_FRAME_LIMITS.avatarOffset.min} max={AVATAR_FRAME_LIMITS.avatarOffset.max} step={1} value={form.avatarOffsetX} onChange={(event) => setForm({ ...form, avatarOffsetX: Number(event.target.value) })} className="mt-1 w-full" data-avatar-frame-field="avatarOffsetX" />
                  </label>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">垂直偏移 {form.avatarOffsetY}%
                    <input type="range" min={AVATAR_FRAME_LIMITS.avatarOffset.min} max={AVATAR_FRAME_LIMITS.avatarOffset.max} step={1} value={form.avatarOffsetY} onChange={(event) => setForm({ ...form, avatarOffsetY: Number(event.target.value) })} className="mt-1 w-full" data-avatar-frame-field="avatarOffsetY" />
                  </label>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">默认有效期
                    <select value={form.defaultValidityType} onChange={(event) => setForm({ ...form, defaultValidityType: event.target.value as AvatarFrameValidityType })} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" data-avatar-frame-field="defaultValidityType">
                      <option value="PERMANENT">永久有效</option>
                      <option value="DAYS">获得后 N 天</option>
                      <option value="FIXED_DATE">指定截止时间</option>
                    </select>
                  </label>
                  {form.defaultValidityType === 'DAYS' ? (
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">有效天数
                      <input type="number" min={1} max={3650} value={form.defaultValidityDays} onChange={(event) => setForm({ ...form, defaultValidityDays: Number(event.target.value) })} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" />
                    </label>
                  ) : null}
                  {form.defaultValidityType === 'FIXED_DATE' ? (
                    <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">截止时间（北京时间）
                      <input type="datetime-local" value={form.defaultExpiresAt} onChange={(event) => setForm({ ...form, defaultExpiresAt: event.target.value })} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" />
                    </label>
                  ) : null}
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">状态
                    <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as 'ACTIVE' | 'DISABLED' })} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950">
                      <option value="ACTIVE">启用</option>
                      <option value="DISABLED">停用</option>
                    </select>
                  </label>
                  <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300">排序
                    <input type="number" value={form.sortOrder} onChange={(event) => setForm({ ...form, sortOrder: Number(event.target.value) })} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" />
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" onClick={() => setForm(null)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold dark:border-slate-700">取消</button>
                  <button type="button" onClick={() => void save()} disabled={busy || !form.imageUrl || !form.name.trim()} data-avatar-frame-save="true" className="rounded-xl bg-brand-950 px-4 py-2 text-xs font-black text-white disabled:opacity-50 dark:bg-sky-400 dark:text-slate-900">
                    {busy ? '保存中…' : '保存头像框'}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  )
}
