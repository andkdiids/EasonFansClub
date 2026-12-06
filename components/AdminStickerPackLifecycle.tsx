'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { PackAdminAction, PackLifecycle } from '@/lib/sticker-pack-lifecycle'

type Pack = {
  id: string; name: string; description: string | null; category: string | null; coverUrl: string | null
  lifecycle: PackLifecycle; status: 'PENDING' | 'APPROVED' | 'REJECTED'; moderationStatus: 'NORMAL' | 'VIOLATION'
  assetsDisabled: boolean; reviewedAt: string | null; updatedAt: string; stickerCount: number; addedCount: number
  creator: { nickname: string; uid: number }
}
type Detail = Pack & {
  rejectionReason: string | null
  stickers: { id: string; name: string | null; url: string | null; enabled: boolean; isHidden: boolean }[]
  audit: { id: string; action: string; createdAt: string }[]
}

const button = 'rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold hover:bg-[var(--surface-subtle)] disabled:opacity-50'
const primary = 'rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white hover:bg-brand-800 disabled:opacity-50'
const field = 'w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--foreground)]'
const names: Record<PackAdminAction, string> = {
  edit: '保存资料', delist: '下架', relist: '重新上架', delete: '删除合集', 'disable-assets': '禁用素材', 'restore-assets': '恢复素材',
}
const historyNames: Record<string, string> = {
  EDIT: '编辑合集资料', DELIST: '下架', RELIST: '重新上架', DELETE: '删除合集',
  DISABLE_ASSETS: '违规素材禁用', RESTORE_ASSETS: '恢复素材', REVIEW_APPROVE: '审核通过', REVIEW_REJECT: '拒绝审核',
}

function stateLabel(pack: Pack) {
  if (pack.lifecycle === 'DELETED') return '已删除'
  if (pack.lifecycle === 'DELISTED') return '已下架'
  if (pack.status === 'PENDING') return '待审核'
  if (pack.status === 'REJECTED') return '已拒绝'
  if (pack.assetsDisabled || pack.moderationStatus === 'VIOLATION') return '已通过 · 暂不可见'
  return '已上架'
}

function Cover({ pack }: { pack: Pack }) {
  return pack.coverUrl
    ? <Image src={pack.coverUrl} alt={pack.name + '封面'} width={52} height={52} className="size-[52px] rounded-lg bg-[var(--surface-subtle)] object-cover" />
    : <span aria-hidden="true" className="grid size-[52px] shrink-0 place-items-center rounded-lg bg-[var(--surface-subtle)] text-lg">☺</span>
}

async function readJson(response: Response) {
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(typeof payload.message === 'string' ? payload.message : '表情包请求失败，请稍后重试。')
  return payload
}

export function AdminStickerPackLifecycle() {
  const [packs, setPacks] = useState<Pack[]>([])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<PackLifecycle | ''>('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [detail, setDetail] = useState<Detail | null>(null)
  const [confirm, setConfirm] = useState<'delete' | 'disable-assets' | null>(null)
  const [reason, setReason] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const listSequence = useRef(0)
  const detailDialog = useRef<HTMLDialogElement>(null)
  const confirmation = useRef<HTMLDialogElement>(null)
  const confirmOp = useRef(false)
  const entry = useRef<HTMLElement | null>(null)

  const load = useCallback(async (signal?: AbortSignal) => {
    const sequence = ++listSequence.current
    setLoading(true)
    try {
      const search = new URLSearchParams({ q: query, lifecycle: filter, page: String(page) })
      const data = await readJson(await fetch('/api/admin/sticker-packs?' + search, { cache: 'no-store', signal }))
      if (sequence === listSequence.current && !signal?.aborted) {
        setPacks(data.packs)
        setTotal(data.total)
        if (page > 1 && !data.packs.length) setPage(Math.max(1, Math.ceil(data.total / 25)))
      }
    } catch (failure) {
      if (sequence === listSequence.current && !signal?.aborted) setError(failure instanceof Error ? failure.message : '无法读取合集列表。')
    } finally {
      if (sequence === listSequence.current && !signal?.aborted) setLoading(false)
    }
  }, [filter, page, query])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void load(controller.signal), 160)
    return () => { clearTimeout(timer); controller.abort() }
  }, [load])

  function showDetail(pack: Detail) {
    setDetail(pack)
    setName(pack.name)
    setDescription(pack.description || '')
    setCategory(pack.category || '')
  }

  async function openPack(pack: Pack) {
    if (busy || confirmOp.current) return
    entry.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const response = await readJson(await fetch('/api/admin/sticker-packs/' + encodeURIComponent(pack.id), { cache: 'no-store' }))
      showDetail(response.pack)
      if (detailDialog.current && !detailDialog.current.open) detailDialog.current.showModal()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '合集详情读取失败。')
    } finally { setBusy(false) }
  }

  async function mutate(action: PackAdminAction) {
    if (!detail || confirmOp.current) return
    confirmOp.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const url = '/api/admin/sticker-packs/' + encodeURIComponent(detail.id)
      const data = await readJson(await fetch(url, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, expectedUpdatedAt: detail.updatedAt, confirm: action === confirm,
          reason: action === 'disable-assets' ? reason : undefined, name, description, category }),
      }))
      setDetail({ ...detail, ...data.pack })
      setPacks((rows) => rows.map((row) => row.id === detail.id ? data.pack : row).filter((row) => !filter || row.lifecycle === filter))
      setNotice(data.changed ? names[action] + '成功。' : '没有需要更新的内容。')
      setConfirm(null)
      if (confirmation.current?.open) confirmation.current.close()
      void load()
      try {
        const refreshed = await readJson(await fetch(url, { cache: 'no-store' }))
        showDetail(refreshed.pack)
      } catch { /* The mutation response already reflects a confirmed write. */ }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '操作未完成，请稍后重试。')
    } finally { setBusy(false); confirmOp.current = false }
  }

  function ask(action: 'delete' | 'disable-assets') {
    setReason('')
    setConfirm(action)
    setError('')
    confirmation.current?.showModal()
  }

  return (
    <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-[var(--foreground)]">
      <h2 className="text-lg font-bold">合集生命周期</h2>
      <p className="text-sm text-[var(--foreground-muted)]">下架后停止新增；删除不会抹掉旧消息里的素材。</p>
      <div className="grid gap-2 sm:grid-cols-[1fr_12rem_auto]">
        <input className={field} aria-label="搜索合集" placeholder="合集名或 ID" value={query} onChange={(event) => { setPage(1); setQuery(event.target.value) }} />
        <select aria-label="筛选合集状态" className={field} value={filter} onChange={(event) => { setPage(1); setFilter(event.target.value as PackLifecycle | '') }}>
          <option value="">所有状态</option><option value="LISTED">未下架（含待审核）</option><option value="DELISTED">已下架</option><option value="DELETED">已删除</option>
        </select>
        <button className={button} onClick={() => { setError(''); void load() }} disabled={loading}>刷新</button>
      </div>
      {error && !detail ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
      <ul className="divide-y divide-[var(--border)]">
        {packs.map((pack) => <li className="flex items-center gap-3 py-2" key={pack.id}>
          <Cover pack={pack} />
          <div className="min-w-0 flex-1">
            <p className="font-semibold [overflow-wrap:anywhere]">{pack.name}</p>
            <p className="text-xs text-[var(--foreground-muted)]">{stateLabel(pack)} · {pack.stickerCount} 张 · {pack.addedCount} 人添加</p>
          </div>
          <button type="button" className={button} disabled={busy} onClick={() => void openPack(pack)} aria-label={'管理 ' + pack.name}>管理</button>
        </li>)}
      </ul>
      {!packs.length ? <p className="py-4 text-sm text-[var(--foreground-muted)]">{loading ? '正在读取合集…' : '没有符合条件的合集。'}</p> : null}
      <div className="flex items-center justify-between text-sm">
        <button className={button} onClick={() => setPage(page - 1)} disabled={loading || page === 1}>上一页</button>
        <span>{page} / {Math.max(1, Math.ceil(total / 25))} · 共 {total} 个</span>
        <button className={button} onClick={() => setPage(page + 1)} disabled={loading || page * 25 >= total}>下一页</button>
      </div>
      <dialog ref={detailDialog} aria-label="合集详情" onCancel={(event) => { if (busy) event.preventDefault() }}
        onClose={() => { setDetail(null); setError(''); entry.current?.focus() }}
        className="m-auto max-h-[85dvh] w-[min(36rem,calc(100%-2rem))] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-[var(--foreground)] backdrop:bg-black/45">
        {detail ? <div className="space-y-4">
          <div className="flex items-center gap-3"><Cover pack={detail} /><div className="min-w-0 flex-1">
            <h3 className="font-bold [overflow-wrap:anywhere]">{detail.name}</h3>
            <p className="text-sm text-[var(--foreground-muted)]">{stateLabel(detail)} · {detail.stickerCount} 张 · {detail.addedCount} 人添加</p>
            <p className="text-xs text-[var(--foreground-muted)]">创作者 {detail.creator.nickname} · UID {detail.creator.uid}</p>
          </div><button className={button} onClick={() => detailDialog.current?.close()} disabled={busy}>关闭</button></div>
          {notice ? <p role="status" className="text-sm text-brand-700 dark:text-brand-300">{notice}</p> : null}
          {error && !confirm ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          <div className="grid gap-2">
            <label className="text-sm">合集名<input className={field} value={name} maxLength={40} disabled={busy || detail.lifecycle === 'DELETED'} onChange={(event) => setName(event.target.value)} /></label>
            <label className="text-sm">描述<textarea className={field} value={description} maxLength={200} disabled={busy || detail.lifecycle === 'DELETED'} onChange={(event) => setDescription(event.target.value)} /></label>
            <label className="text-sm">分类<input className={field} value={category} maxLength={40} disabled={busy || detail.lifecycle === 'DELETED'} onChange={(event) => setCategory(event.target.value)} /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            {detail.lifecycle !== 'DELETED' ? <button className={primary} onClick={() => void mutate('edit')} disabled={busy || !name.trim()}>保存资料</button> : null}
            {detail.status === 'APPROVED' && detail.lifecycle === 'LISTED' ? <button className={button} onClick={() => void mutate('delist')} disabled={busy}>下架</button> : null}
            {detail.status === 'APPROVED' && detail.lifecycle === 'DELISTED' ? <button className={button} onClick={() => void mutate('relist')} disabled={busy || detail.assetsDisabled || detail.moderationStatus === 'VIOLATION'}>重新上架</button> : null}
            {detail.status === 'PENDING' && detail.lifecycle !== 'DELETED' ? <Link href="/admin/review?type=sticker" className={button}>查看审核</Link> : null}
            {detail.lifecycle !== 'DELETED' ? <button className={button + ' text-red-600'} onClick={() => ask('delete')} disabled={busy}>删除合集</button> : null}
            {detail.assetsDisabled ? <button className={button} disabled={busy} onClick={() => void mutate('restore-assets')}>恢复素材</button>
              : <button className={button} disabled={busy} onClick={() => ask('disable-assets')}>禁用违规素材</button>}
          </div>
          {detail.reviewedAt ? <p className="text-xs text-[var(--foreground-muted)]">审核时间：{new Date(detail.reviewedAt).toLocaleString('zh-CN')}{detail.rejectionReason ? ' · ' + detail.rejectionReason : ''}</p> : null}
          <div className="grid grid-cols-5 gap-2 sm:grid-cols-8">
            {detail.stickers.map((sticker) => sticker.url && <Image key={sticker.id} src={sticker.url} width={44} height={44} alt={sticker.name || '表情素材'} className="size-11 rounded-md object-contain" />)}
          </div>
          <div className="text-sm"><h4 className="font-bold">操作记录</h4>{detail.audit.length ? <ul className="mt-1 space-y-1 text-[var(--foreground-muted)]">
            {detail.audit.map((line) => <li key={line.id}>{historyNames[line.action.replace('STICKER_PACK_ADMIN_', '')] || line.action} · {new Date(line.createdAt).toLocaleString('zh-CN')}</li>)}
          </ul> : <p className="text-[var(--foreground-muted)]">暂无合集管理记录。</p>}</div>
        </div> : null}
      </dialog>
      <dialog ref={confirmation} aria-label={confirm === 'delete' ? '确认删除合集' : '确认禁用素材'} onClose={() => setConfirm(null)}
        onCancel={(event) => { if (busy) event.preventDefault() }}
        className="m-auto w-[min(26rem,calc(100%-2rem))] rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] p-4 text-[var(--foreground)] backdrop:bg-black/50">
        {detail && confirm ? <div className="space-y-3">
          <h3 className="font-bold text-red-600">{confirm === 'delete' ? '确认删除合集？' : '确认禁用素材？'}</h3>
          <div className="flex items-center gap-3"><Cover pack={detail} /><p className="text-sm"><strong>{detail.name}</strong><br />{detail.stickerCount} 张表情，{detail.addedCount} 人已添加。</p></div>
          <p className="text-sm text-[var(--foreground-muted)]">{confirm === 'delete'
            ? '合集会从商店和用户表情库移除，不能再添加或发送。旧帖子、评论和聊天里的素材仍保留。此合集不可重新上架。'
            : '隐藏站内展示的素材（包括已发送的历史内容）。不会删除文件；已经下载或缓存的外部副本无法收回。'}</p>
          {confirm === 'disable-assets' ? <input className={field} placeholder="禁用原因" aria-label="禁用原因" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={200} /> : null}
          {error ? <p role="alert" className="text-sm text-red-600">{error}</p> : null}
          <div className="flex justify-end gap-2"><button className={button} onClick={() => confirmation.current?.close()} disabled={busy}>取消</button>
            <button className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
              onClick={() => void mutate(confirm)} disabled={busy || confirm === 'disable-assets' && !reason.trim()}>{busy ? '提交中…' : '确认'}</button></div>
        </div> : null}
      </dialog>
    </section>
  )
}
