'use client'

import { useCallback, useRef, useState, type SetStateAction } from 'react'
import { FrameEffectsEditor } from './FrameEffectsEditor'
import { DEFAULT_AVATAR_FRAME_EFFECTS, type AvatarFrameEffectsConfig } from '@/lib/avatar-frame-effects'
import { AdminAvatarFrameCanvas } from './AdminAvatarFrameCanvas'
import { OfficialFrameOfferEditor, officialFrameModeChoices } from './OfficialFrameOfferEditor'
import type { OfficialFrameOffer } from '@/lib/official-frame-offer'
import { ADMIN_FRAME_SCALE, adminFrameOffsetLimit, readAdminFrameGeometry, writeAdminFrameGeometry, type AdminFrameGeometry } from '@/lib/avatar-frame-admin-geometry'
import { AvatarFramePreview } from '@/components/avatar/AvatarFramePreview'
import {
  AVATAR_FRAME_MAX_FILE_SIZE,
  AVATAR_FRAME_RECOMMENDED_SIZE,
  type AvatarFramePlacement,
  type AvatarFrameValidityType,
} from '@/lib/avatar-frame'

export type AdminAvatarFrame = AvatarFramePlacement & {
  effects?: AvatarFrameEffectsConfig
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
  source?: 'CREATOR' | 'OFFICIAL'
  distribution?: Pick<OfficialFrameOffer, 'mode' | 'visible' | 'enabled'> | null
  sourceRevisionId?: string | null
  creatorMarketStatus?: 'BLOCKED' | 'LISTED' | 'UNLISTED' | null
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

type GrantPage = { page: number; pageSize: number; total: number; totalPages: number }
type GrantHistory = { frameId: string; rows: GrantRow[]; pagination: GrantPage | null; query: string }
const grantLabels: Record<string, string> = { ACTIVE: '有效', EXPIRED: '已过期', REVOKED: '已撤销' }

type FormState = {
  effects: AvatarFrameEffectsConfig
  id: string | null
  name: string
  description: string
  imageUrl: string
  storageKey: string
  motionReceipt?: string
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

type EditorDraft = { form: FormState | null; undo: AvatarFramePlacement[]; redo: AvatarFramePlacement[] }
function geometrySnapshot({ avatarScale, avatarOffsetX, avatarOffsetY, frameScale }: FormState): AvatarFramePlacement {
  return { avatarScale, avatarOffsetX, avatarOffsetY, frameScale }
}

const EMPTY_FORM: FormState = {
  effects: DEFAULT_AVATAR_FRAME_EFFECTS,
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
    effects: frame.effects ?? DEFAULT_AVATAR_FRAME_EFFECTS,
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
  return new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(date)
}

function CreatorSourceRevision({ busy, onSave }: { busy: boolean; onSave: (original: File | null, final: File | null, reason: string) => Promise<void> }) {
  const [original, setOriginal] = useState<File | null>(null)
  const [final, setFinal] = useState<File | null>(null)
  const [reason, setReason] = useState('')
  return <fieldset className="space-y-2 rounded-lg border p-3 text-xs">
    <legend className="px-1 font-bold">修改原稿与发布图</legend>
    <p>原稿主图进入创作编辑器，原有挂件独立保留；发布成品是用户实际看到的透明 PNG。两者会一起切换，旧审核版本和持有权益保留。</p>
    <label className="block">原稿主图<input type="file" accept="image/png,image/jpeg,image/webp" className="block max-w-full" disabled={busy} onChange={e => setOriginal(e.target.files?.[0] ?? null)} /></label>
    <label className="block">发布成品 PNG<input type="file" accept="image/png" className="block max-w-full" disabled={busy} onChange={e => setFinal(e.target.files?.[0] ?? null)} /></label>
    <label className="block">修改原因<input value={reason} maxLength={500} disabled={busy} onChange={e => setReason(e.target.value)} className="block min-h-9 w-full rounded border px-2" /></label>
    <button type="button" className="min-h-9 rounded border px-3 font-bold disabled:opacity-50" disabled={busy || !original || !final || !reason.trim()}
      onClick={() => { if (window.confirm('确认同时更新可编辑原稿与正式发布图？既有挂件、持有权益和历史审核版本保持不变。')) void onSave(original, final, reason) }}>更新原稿与发布图</button>
  </fieldset>
}

export function AvatarFrameManager({ initialFrames, avatarUrl, avatarFallback, pngOverlayUploads = false }: {
  initialFrames: AdminAvatarFrame[]
  avatarUrl: string | null
  avatarFallback: string
  pngOverlayUploads?: boolean
}) {
  const [frames, setFrames] = useState(initialFrames)
  const [offerFrame, setOfferFrame] = useState<{ frameId: string; name: string } | null>(null)
  const [particleBusy, setParticleBusy] = useState(false)
  const [editor, setEditor] = useState<EditorDraft>({ form: null, undo: [], redo: [] })
  const { form } = editor
  const activeRequest = useRef(false)
  const rangeGesture = useRef<'first' | 'continuing' | null>(null)
  const setForm = useCallback((next: SetStateAction<FormState | null>) => {
    setEditor(current => ({ ...current, form: typeof next === 'function' ? next(current.form) : next }))
  }, [])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [grants, setGrants] = useState<GrantHistory | null>(null)
  const [grantSearch, setGrantSearch] = useState('')
  const [grantHistoryBusy, setGrantHistoryBusy] = useState(false)
  const [grantHistoryError, setGrantHistoryError] = useState('')
  const grantHistoryRequest = useRef<AbortController | null>(null)
  const openedGrantFrame = useRef<string | null>(null)
  const [grantUid, setGrantUid] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  function openEditor(next: FormState | null) {
    if (activeRequest.current) return
    rangeGesture.current = null
    setEditor({ form: next, undo: [], redo: [] })
    setError('')
  }

  const geometry = form ? readAdminFrameGeometry(form) : { scale: 1, x: 0, y: 0 }
  const setGeometry = useCallback((change: Partial<AdminFrameGeometry>, record = true) => {
    setEditor(current => {
      if (!current.form) return current
      const before = geometrySnapshot(current.form)
      const after = writeAdminFrameGeometry({ ...readAdminFrameGeometry(current.form), ...change }, current.form)
      if (Object.keys(before).every(key => before[key as keyof AvatarFramePlacement] === after[key as keyof AvatarFramePlacement])) return current
      return { form: { ...current.form, ...after }, undo: record ? [...current.undo.slice(-39), before] : current.undo, redo: [] }
    })
  }, [])
  const navigateGeometry = useCallback((direction: 'undo' | 'redo') => {
    setEditor(current => {
      const history = current[direction]
      const next = history.at(-1)
      if (!current.form || !next) return current
      const other = direction === 'undo' ? 'redo' : 'undo'
      return {
        ...current,
        form: { ...current.form, ...next },
        [direction]: history.slice(0, -1),
        [other]: [...current[other].slice(-39), geometrySnapshot(current.form)],
      }
    })
  }, [])
  const offsetLimit = adminFrameOffsetLimit(geometry.scale)

  async function reload() {
    const response = await fetch('/api/admin/avatar-frames', { cache: 'no-store' })
    if (!response.ok) return
    const payload = await response.json() as { frames?: AdminAvatarFrame[] }
    setFrames(payload.frames || [])
  }

  async function reviseSource(original: File | null, final: File | null, reason: string) {
    if (!form?.id || activeRequest.current || !original || !final || !reason.trim()) return
    const frame = frames.find(item => item.id === form.id)
    if (!frame?.sourceRevisionId) { setError('没有可编辑的已审核版本，请刷新重试'); return }
    const payload = new FormData()
    payload.set('original', original)
    payload.set('final', final)
    payload.set('reason', reason)
    payload.set('expectedVersion', frame.updatedAt)
    payload.set('expectedRevision', frame.sourceRevisionId)
    activeRequest.current = true
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/admin/avatar-frames/' + encodeURIComponent(frame.id) + '/source-revision', { method: 'POST', body: payload })
      const result = await response.json().catch(() => null)
      if (!response.ok) throw new Error(result?.message || '未确认原稿和发布图已修改')
      setMessage('已更新原稿与发布图，旧版本仍可在审核记录中查看')
      setForm(null)
      await reload()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '更新失败')
    } finally {
      activeRequest.current = false
      setBusy(false)
    }
  }

  async function upload(file: File) {
    if (!form || activeRequest.current) return
    setError('')
    const gif=file.type==='image/gif'||/\.gif$/i.test(file.name)
    if (!gif&&file.size > AVATAR_FRAME_MAX_FILE_SIZE) {
      setError(`头像框不能超过 ${Math.round(AVATAR_FRAME_MAX_FILE_SIZE / 1024 / 1024)}MB`)
      return
    }
    activeRequest.current = true
    setBusy(true)
    try {
      if(file.size>10*1024*1024){
        const header=String.fromCharCode(...new Uint8Array(await file.slice(0,6).arrayBuffer()))
        if(header!=='GIF87a'&&header!=='GIF89a')throw new Error('INVALID_GIF')
        const {activityGifAsyncCapability,uploadLargeAvatarFrameGif}=await import('@/lib/activity-gif-client')
        const limit=await activityGifAsyncCapability('/api/admin/avatar-frames/upload/chunks')
        if(!limit||file.size>limit)throw new Error('GIF 超出当前原图上传安全预算')
        const payload=await uploadLargeAvatarFrameGif(file)
        setForm(current=>current?{...current,...payload}:current)
        setMessage('GIF 原图上传完成')
        return
      }
      const body = new FormData()
      body.append('file', file)
      const response = await fetch('/api/admin/avatar-frames/upload', { method: 'POST', body })
      const payload = await response.json().catch(() => null) as { imageUrl?: string; storageKey?: string; motionReceipt?:string; message?: string } | null
      if (!response.ok || !payload?.imageUrl) throw new Error(payload?.message || '上传失败')
      const imageUrl = payload.imageUrl
      setForm(current => current ? { ...current, imageUrl, storageKey: payload.storageKey || '', motionReceipt:payload.motionReceipt } : current)
      setMessage('头像框已上传，请检查透明区域与头像位置是否对齐')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '上传失败')
    } finally {
      activeRequest.current = false
      setBusy(false)
    }
  }

  async function save() {
    if (!form || activeRequest.current) return
    activeRequest.current = true
    setBusy(true)
    setError('')
    try {
      const original = form.id ? frames.find(frame => frame.id === form.id) : undefined
      const payload = original?.source === 'CREATOR' ? {
        effects: form.effects,
        ...(Object.entries(geometrySnapshot(form)).some(([key, value]) => original[key as keyof AvatarFramePlacement] !== value) ? geometrySnapshot(form) : {}),
      } : {
        ...(form.effects !== original?.effects ? { effects: form.effects } : {}),
        name: form.name,
        description: form.description,
        ...((!original || original.imageUrl !== form.imageUrl || (original.storageKey || '') !== form.storageKey)
          ? { imageUrl: form.imageUrl, storageKey: form.storageKey, ...(form.motionReceipt?{motionReceipt:form.motionReceipt}:{}) } : {}),
        ...((!original || Object.entries(geometrySnapshot(form)).some(([key, value]) => original[key as keyof AvatarFramePlacement] !== value))
          ? geometrySnapshot(form) : {}),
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
      activeRequest.current = false
      setBusy(false)
    }
  }

  async function toggleStatus(frame: AdminAvatarFrame) {
    if (activeRequest.current) return
    const creator = frame.source === 'CREATOR'
    const unlist = frame.creatorMarketStatus === 'LISTED'
    if (creator && unlist && !window.confirm('下架后不再销售或续期；已获得的使用权、到期时间和历史记录均保留。确定下架？')) return
    activeRequest.current = true
    setError('')
    setBusy(true)
    try {
      const response = await fetch(`/api/admin/avatar-frames/${frame.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(creator ? { marketListed: !unlist } : { status: frame.status === 'ACTIVE' ? 'DISABLED' : 'ACTIVE' }),
      })
      if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || '状态更新失败')
      if (creator) setMessage(unlist ? '作品已下架，既有使用权不受影响' : '作品已重新上架')
      await reload()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '状态更新失败')
    } finally {
      activeRequest.current = false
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

  async function loadGrants(frameId: string, page = 1, query = '') {
    grantHistoryRequest.current?.abort()
    const request = new AbortController()
    grantHistoryRequest.current = request
    setGrantHistoryBusy(true)
    setGrantHistoryError('')
    setGrants(current => current?.frameId === frameId ? current : { frameId, rows: [], pagination: null, query })
    try {
      const params = new URLSearchParams({ page: String(page), q: query })
      const response = await fetch(`/api/admin/avatar-frames/${frameId}/grants?${params}`, { cache: 'no-store', signal: request.signal })
      if (!response.ok) throw new Error('未能加载发放记录，请重试。')
      const payload = await response.json() as { grants: GrantRow[]; pagination: GrantPage }
      if (request.signal.aborted) return
      setGrants({ frameId, rows: payload.grants, pagination: payload.pagination, query })
    } catch {
      if (!request.signal.aborted) setGrantHistoryError('未能加载发放记录，请重试。')
    } finally {
      if (!request.signal.aborted) setGrantHistoryBusy(false)
    }
  }

  function openGrantHistory(frameId: string) {
    openedGrantFrame.current = frameId
    setGrantSearch('')
    setGrantUid('')
    void loadGrants(frameId)
  }

  function closeGrantHistory() {
    openedGrantFrame.current = null
    grantHistoryRequest.current?.abort()
    setGrants(null)
    setGrantHistoryBusy(false)
    setGrantHistoryError('')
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
      await Promise.all([reload(), openedGrantFrame.current === frameId ? loadGrants(frameId, grants?.pagination?.page, grants?.query) : undefined])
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
            上传透明 PNG/GIF（推荐 {AVATAR_FRAME_RECOMMENDED_SIZE}×{AVATAR_FRAME_RECOMMENDED_SIZE}），设置头像缩放与偏移后保存。删除仍被持有或活动引用的素材会被拒绝。
          </p>
        </div>
        <button type="button" onClick={() => openEditor({ ...EMPTY_FORM })} className="rounded-xl bg-brand-950 px-4 py-2 text-sm font-black text-white dark:bg-sky-400 dark:text-slate-900">
          新建头像框
        </button>
      </header>

      {message ? <p role="status" className="rounded-xl bg-sky-50 px-4 py-2 text-xs font-bold text-sky-800 dark:bg-slate-800 dark:text-sky-200">{message}</p> : null}
      {error ? <p role="alert" className="rounded-xl bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 dark:bg-rose-950 dark:text-rose-200">{error}</p> : null}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {frames.map((frame) => (
          <article key={frame.id} id={`frame-${frame.id}`} className="scroll-mt-24 rounded-2xl border border-sky-100 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-admin-frame-card={frame.id}>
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
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {frame.source === 'CREATOR' ? '创作者投稿' : '官方头像框'}
                  {frame.source === 'CREATOR' ? ' · 商店状态：' + (frame.creatorMarketStatus === 'BLOCKED' ? '违规停用' : frame.creatorMarketStatus === 'LISTED' ? '已上架' : '未上架')
                    : frame.distribution ? ' · ' + officialFrameModeChoices[frame.distribution.mode] +
                      (frame.distribution.enabled ? ' · 发放启用' : ' · 发放关闭') +
                      (frame.distribution.visible && frame.distribution.enabled && frame.status === 'ACTIVE' ? ' · 商店展示' : ' · 商店不显示') : ' · 未配置官方发放'}
                </p>
                <p className="text-[11px] text-slate-400">默认有效期：{frame.defaultValidityType === 'PERMANENT' ? '永久' : frame.defaultValidityType === 'DAYS' ? `${frame.defaultValidityDays} 天` : formatDate(frame.defaultExpiresAt)}</p>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-bold">
              <button type="button" onClick={() => openEditor(toForm(frame))} className="rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">编辑 / 定位</button>
              <button type="button" onClick={() => void toggleStatus(frame)} disabled={busy || frame.creatorMarketStatus === 'BLOCKED' || (frame.source === 'CREATOR' && frame.status !== 'ACTIVE')} className="rounded-lg border border-slate-200 px-2.5 py-1.5 disabled:opacity-50 dark:border-slate-700">{frame.source === 'CREATOR' ? (frame.creatorMarketStatus === 'BLOCKED' ? '违规停用' : frame.creatorMarketStatus === 'LISTED' ? '下架新购买' : '重新上架') : frame.status === 'ACTIVE' ? '停用' : '启用'}</button>
              {frame.source !== 'CREATOR' ? <button type="button" onClick={() => setOfferFrame({ frameId: frame.id, name: frame.name })} className="rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">官方发放规则</button> : null}
              <button type="button" onClick={() => openGrantHistory(frame.id)} className="rounded-lg border border-slate-200 px-2.5 py-1.5 dark:border-slate-700">发放记录</button>
              {frame.source === 'CREATOR' ? <span className="text-xs text-slate-500">下架后已拥有仍可用；投稿和交易记录不支持永久删除。</span> : null}
              {frame.source !== 'CREATOR' ? <button type="button" onClick={() => void remove(frame)} disabled={busy} className="rounded-lg border border-rose-200 px-2.5 py-1.5 text-rose-600 disabled:opacity-50 dark:border-rose-900">删除</button> : null}
            </div>
          </article>
        ))}
        {!frames.length ? <p className="rounded-2xl bg-sky-50 p-6 text-sm font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-300">还没有头像框，先上传一个透明 PNG。</p> : null}
      </div>

      {offerFrame ? <OfficialFrameOfferEditor {...offerFrame} onClose={() => setOfferFrame(null)} onSaved={() => { void reload() }} /> : null}
      {grants ? (
        <section className="rounded-2xl border border-sky-100 bg-white p-4 dark:border-slate-700 dark:bg-slate-900" data-avatar-frame-grants="true">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-black">
              {frames.find(frame => frame.id === grants.frameId)?.name || '头像框'} · 发放记录
            </h2>
            <button type="button" onClick={closeGrantHistory} className="text-xs font-bold text-slate-500">收起</button>
          </header>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">指定 UID 发放
              <input value={grantUid} onChange={(event) => setGrantUid(event.target.value)} inputMode="numeric" placeholder="例如 00001" className="ml-2 min-h-9 w-32 rounded-lg border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" />
            </label>
            <button type="button" onClick={() => void grant(grants.frameId)} disabled={busy} className="rounded-lg bg-brand-950 px-3 py-1.5 text-xs font-black text-white disabled:opacity-50 dark:bg-sky-400 dark:text-slate-900">发放</button>
          </div>
          <form className="mt-4 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4 dark:border-slate-800" onSubmit={event => { event.preventDefault(); void loadGrants(grants.frameId, 1, grantSearch.trim()) }}>
            <label className="min-w-0 flex-1 basis-40 text-xs font-bold text-slate-600 dark:text-slate-300">搜索发放记录
              <input type="search" value={grantSearch} maxLength={60} onChange={event => setGrantSearch(event.target.value)} placeholder="UID 或昵称" className="mt-1 block min-h-9 w-full rounded-lg border border-sky-100 px-2 dark:border-slate-600 dark:bg-slate-950" />
            </label>
            <button type="submit" disabled={grantHistoryBusy} className="min-h-9 rounded-lg border border-sky-200 px-3 text-xs font-bold disabled:opacity-50 dark:border-slate-600">搜索</button>
            {grantSearch || grants.query ? <button type="button" onClick={() => { setGrantSearch(''); void loadGrants(grants.frameId) }} disabled={grantHistoryBusy} className="min-h-9 rounded-lg px-2 text-xs text-slate-500">清除</button> : null}
          </form>
          {grantHistoryError ? <p role="alert" className="mt-2 text-xs text-rose-700 dark:text-rose-400">{grantHistoryError} <button type="button" className="underline" onClick={() => void loadGrants(grants.frameId, grants.pagination?.page, grants.query)}>重试</button></p> : null}
          <p className="mt-3 text-xs font-medium text-slate-500 dark:text-slate-400" aria-live="polite">{grantHistoryBusy ? '正在加载发放记录…' : grants.pagination ? `共 ${grants.pagination.total} 条${grants.query ? '匹配记录' : '发放记录'} · 北京时间` : ''}</p>
          <ul className="mt-2 space-y-2 sm:hidden" aria-label="头像框发放记录">
            {grants.rows.map(row => (
              <li key={row.id} className="min-w-0 rounded-lg border border-slate-100 p-2.5 text-xs dark:border-slate-700">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
                  <strong className="min-w-0 break-words">{row.nickname} <span className="text-slate-500">#{String(row.uid).padStart(5, '0')}</span></strong>
                  <span className="text-slate-500">{grantLabels[row.status] || row.status}</span>
                </div>
                <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                  <dt className="text-slate-500">来源</dt><dd className="break-words">{row.sourceLabel || row.sourceType}</dd>
                  <dt className="text-slate-500">获得时间</dt><dd><time dateTime={row.grantedAt}>{formatDate(row.grantedAt)}</time></dd>
                  <dt className="text-slate-500">到期</dt><dd>{row.expiresAt ? <time dateTime={row.expiresAt}>{formatDate(row.expiresAt)}</time> : '永久有效'}</dd>
                  <dt className="text-slate-500">操作人</dt><dd className="break-words">{row.grantedBy ? `${row.grantedBy.nickname} #${String(row.grantedBy.uid).padStart(5, '0')}` : '系统'}</dd>
                  {row.grantReason ? <><dt className="text-slate-500">发放原因</dt><dd className="break-words">{row.grantReason}</dd></> : null}
                </dl>
              </li>
            ))}
          </ul>
          {grants.rows.length ? <div className="mt-2 hidden overflow-x-auto sm:block">
            <table className="w-full text-left text-xs [&_th]:px-1 [&_td]:px-1">
              <thead className="text-slate-500 dark:text-slate-400">
                <tr><th className="py-1">用户</th><th>来源</th><th>获得时间</th><th>到期</th><th>状态</th><th>操作人</th></tr>
              </thead>
              <tbody>
                {grants.rows.map(row => (
                  <tr key={row.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="break-words py-1.5 font-bold">{row.nickname}<span className="ml-1 text-slate-400">#{String(row.uid).padStart(5, '0')}</span></td>
                    <td className="break-words">{row.sourceLabel || row.sourceType}{row.grantReason ? <span className="block text-slate-500">{row.grantReason}</span> : null}</td>
                    <td className="whitespace-nowrap"><time dateTime={row.grantedAt}>{formatDate(row.grantedAt)}</time></td>
                    <td className="whitespace-nowrap">{row.expiresAt ? <time dateTime={row.expiresAt}>{formatDate(row.expiresAt)}</time> : '永久有效'}</td>
                    <td className="whitespace-nowrap">{grantLabels[row.status] || row.status}</td>
                    <td className="break-words">{row.grantedBy?.nickname || '系统'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div> : null}
          {!grantHistoryBusy && !grantHistoryError && grants.pagination && !grants.rows.length ? <p className="py-4 text-center text-xs text-slate-500">{grants.query ? '没有匹配的发放记录' : '暂无发放记录'}</p> : null}
          {grants.pagination && grants.pagination.totalPages > 1 ? <nav aria-label="发放记录分页" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <button type="button" disabled={grantHistoryBusy || grants.pagination.page <= 1} className="min-h-9 rounded-lg border border-slate-200 px-3 disabled:opacity-50 dark:border-slate-700" onClick={() => void loadGrants(grants.frameId, (grants.pagination?.page || 1) - 1, grants.query)}>上一页</button>
            <span>第 {grants.pagination.page} / {grants.pagination.totalPages} 页</span>
            <button type="button" disabled={grantHistoryBusy || grants.pagination.page >= grants.pagination.totalPages} className="min-h-9 rounded-lg border border-slate-200 px-3 disabled:opacity-50 dark:border-slate-700" onClick={() => void loadGrants(grants.frameId, (grants.pagination?.page || 1) + 1, grants.query)}>下一页</button>
          </nav> : null}
        </section>
      ) : null}

      {form ? (
        <div className="fixed inset-0 z-[70] overflow-y-auto overscroll-y-contain bg-slate-950/60 p-4" data-avatar-frame-editor-scroll role="presentation">
          <section role="dialog" aria-modal="true" aria-label="头像框配置" className="mx-auto w-full max-w-6xl rounded-2xl bg-white p-4 sm:p-5 dark:bg-slate-900" data-avatar-frame-editor="true">
            <header className="flex items-center justify-between">
              <h2 className="text-base font-black">{form.id ? '编辑头像框' : '新建头像框'}</h2>
              <button type="button" disabled={busy || particleBusy} onClick={() => openEditor(null)} aria-label="关闭" className="text-xl leading-none text-slate-400">×</button>
            </header>

            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(260px,1fr)_minmax(0,1.2fr)]">
              <FrameEffectsEditor pngOverlayUploads={pngOverlayUploads} onUpload={setParticleBusy} key={form.id} frames={frames} form={form} avatarUrl={avatarUrl} onChange={effects=>setForm(current=>current?{...current,effects}:null)}/>
              <div className="space-y-2">

                <AdminAvatarFrameCanvas imageUrl={form.imageUrl} avatarUrl={avatarUrl} frameName={form.name || '预览'} placement={form} onChange={setGeometry} onHistory={navigateGeometry} />
                {frames.some(f => f.id === form.id && f.source === 'CREATOR') ? <CreatorSourceRevision key={form.id} busy={busy} onSave={reviseSource} /> : <>
                <input ref={fileRef} type="file" accept="image/png,image/gif,.gif" className="hidden" onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file) }} />
                <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-black disabled:opacity-50 dark:border-slate-700">
                  {form.imageUrl ? '重新上传透明 PNG/GIF' : '上传透明 PNG'}
                </button>
                <p className="text-[10px] leading-relaxed text-slate-400">仅接受含 Alpha 通道的正方形 PNG，上限 {Math.round(AVATAR_FRAME_MAX_FILE_SIZE / 1024 / 1024)}MB。</p>
                </>}
              </div>

              <div className="space-y-3">
                <div className="space-y-3" hidden={frames.some(f=>f.id===form.id && f.source==="CREATOR")}>
                <label className="block text-xs font-black text-slate-600 dark:text-slate-300">名称
                  <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} maxLength={80} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-3 dark:border-slate-600 dark:bg-slate-950" />
                </label>
                <label className="block text-xs font-black text-slate-600 dark:text-slate-300">描述
                  <input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} maxLength={500} className="mt-1 min-h-10 w-full rounded-xl border border-sky-100 px-3 dark:border-slate-600 dark:bg-slate-950" />
                </label>

                <fieldset className="grid gap-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
                  <legend className="px-1 text-sm font-bold">头像框校准</legend>
                  {([
                    ['scale', '头像框缩放', ADMIN_FRAME_SCALE.min, ADMIN_FRAME_SCALE.max, 0.01],
                    ['x', '水平偏移（%）', -offsetLimit, offsetLimit, 0.1],
                    ['y', '垂直偏移（%）', -offsetLimit, offsetLimit, 0.1],
                  ] as const).map(([key, label, min, max, step]) => (
                    <label key={key} className="grid grid-cols-[minmax(0,1fr)_5rem] items-center gap-x-3 text-xs">
                      <span>{label}</span>
                      <input key={geometry[key]} type="number" aria-label={label} min={min} max={max} step={step}
                        defaultValue={Number(geometry[key].toFixed(4))}
                        onBlur={event => {
                          const value = event.currentTarget.valueAsNumber
                          if (Number.isFinite(value)) setGeometry({ [key]: value })
                          event.currentTarget.value = String(Number(geometry[key].toFixed(4)))
                        }}
                        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }}
                        className="min-w-0 rounded border border-slate-200 px-2 py-1 dark:border-slate-700 dark:bg-slate-950" />
                      <input type="range" aria-label={label + '滑块'} min={min} max={max} step={step} value={geometry[key]}
                        onPointerDown={() => { rangeGesture.current = 'first' }}
                        onPointerUp={() => { rangeGesture.current = null }}
                        onPointerCancel={() => { rangeGesture.current = null }}
                        onBlur={() => { rangeGesture.current = null }}
                        onChange={event => {
                          setGeometry({ [key]: event.target.valueAsNumber }, rangeGesture.current !== 'continuing')
                          if (rangeGesture.current === 'first') rangeGesture.current = 'continuing'
                        }} className="col-span-2 w-full" />
                    </label>
                  ))}
                  <div className="flex flex-wrap gap-2 text-xs font-bold text-blue-700 dark:text-blue-300">
                    <button type="button" disabled={!editor.undo.length} onClick={() => navigateGeometry('undo')} className="disabled:opacity-40">撤销</button>
                    <button type="button" disabled={!editor.redo.length} onClick={() => navigateGeometry('redo')} className="disabled:opacity-40">重做</button>
                    <button type="button" onClick={() => setGeometry({ x: 0 })}>水平居中</button>
                    <button type="button" onClick={() => setGeometry({ y: 0 })}>垂直居中</button>
                    <button type="button" onClick={() => setGeometry({ scale: 1, x: 0, y: 0 })}>重置位置</button>
                  </div>
                </fieldset>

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

                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button type="button" disabled={busy || particleBusy} onClick={() => openEditor(null)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold dark:border-slate-700">取消</button>
                  <button type="button" onClick={() => void save()} disabled={busy || particleBusy || !form.imageUrl || !form.name.trim()} data-avatar-frame-save="true" className="rounded-xl bg-brand-950 px-4 py-2 text-xs font-black text-white disabled:opacity-50 dark:bg-sky-400 dark:text-slate-900">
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
