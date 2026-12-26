'use client'

import { AccountMediaImage } from '@/components/WebAccountMedia'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { parseStoredPostDraft, postDraftConflictStorageKey, postDraftLocalCopyPrefix, postDraftStorageKey, validPostDraftLocalCopyId } from '@/lib/post-draft'
import { publicImageVariantUrl } from '@/lib/image-variants'

export type DraftBoxItem = Readonly<{
  id: string
  title: string
  summary: string
  boardName: string
  updatedAt: string
  updatedAtLabel: string
  imageCount: number
  imageUrl: string | null
  version: number
}>

export function DraftBox({ initialDraft, userId }: Readonly<{ initialDraft: DraftBoxItem | null; userId: string }>) {
  const router = useRouter()
  const [draft, setDraft] = useState<DraftBoxItem | null>(initialDraft)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  type LocalCopy = { id: string; title: string; date: string; snapshot: string }
  const [copies, setCopies] = useState<LocalCopy[]>([])
  const [managingCopies, setManagingCopies] = useState(false)
  const [selectedCopies, setSelectedCopies] = useState<Map<string, string>>(new Map())
  const [confirmCopies, setConfirmCopies] = useState<LocalCopy[] | null>(null)
  const [copyError, setCopyError] = useState('')
  const [copyNotice, setCopyNotice] = useState('')
  const removingCopies = useRef(false)

  function copyKey(id: string) {
    if (id === 'legacy-local-draft') return postDraftStorageKey(userId)
    if (id === 'legacy-conflict-draft') return postDraftConflictStorageKey(userId)
    return validPostDraftLocalCopyId(id) ? postDraftLocalCopyPrefix(userId) + id : null
  }

  const refreshCopies = useCallback(() => {
      try {
        const prefix = postDraftLocalCopyPrefix(userId)
        const rows: LocalCopy[] = []
        for (const key of Object.keys(window.localStorage)) {
          if (!key.startsWith(prefix)) continue
          const id = key.slice(prefix.length)
          // Reserved editor aliases resolve to different keys, never treat them as copies.
          if (id === 'legacy-local-draft' || id === 'legacy-conflict-draft') continue
          const snapshot = validPostDraftLocalCopyId(id) ? window.localStorage.getItem(key) : null
          const copy = parseStoredPostDraft(snapshot)
          if (copy && snapshot !== null) rows.push({ id, title: copy.title, date: copy.localUpdatedAt, snapshot })
        }
        for (const [id, key] of [
          ['legacy-local-draft', postDraftStorageKey(userId)],
          ['legacy-conflict-draft', postDraftConflictStorageKey(userId)],
        ]) {
          const snapshot = window.localStorage.getItem(key)
          const backup = parseStoredPostDraft(snapshot)
          if (backup && snapshot !== null && (id === 'legacy-conflict-draft' || !backup.serverDraftId || backup.serverDraftId !== draft?.id || backup.serverVersion !== draft.version)) {
            rows.push({ id, title: backup.title, date: backup.localUpdatedAt, snapshot })
          }
        }
        rows.sort((a, b) => b.date.localeCompare(a.date))
        setCopies(rows)
        // Do not transfer a selection to a different revision of the same key.
        setSelectedCopies(previous => new Map(rows.filter(row => previous.get(row.id) === row.snapshot).map(row => [row.id, row.snapshot])))
        return true
      } catch { setCopyError('无法读取本机草稿，请检查浏览器存储权限。'); return false }
  }, [draft, userId])

  useEffect(() => {
    refreshCopies()
    window.addEventListener('storage', refreshCopies)
    window.addEventListener('focus', refreshCopies)
    return () => {
      window.removeEventListener('storage', refreshCopies)
      window.removeEventListener('focus', refreshCopies)
    }
  }, [refreshCopies])

  function toggleCopy(copy: LocalCopy) {
    setSelectedCopies(previous => {
      const next = new Map(previous)
      if (next.get(copy.id) === copy.snapshot) next.delete(copy.id)
      else next.set(copy.id, copy.snapshot)
      return next
    })
  }

  function removeLocalCopies() {
    if (!confirmCopies || removingCopies.current) return
    removingCopies.current = true
    const removed = new Set<string>()
    const changed = new Set<string>()
    let failed = 0
    try {
      // No HTTP request or media cleanup: these are browser-only snapshots.
      // Re-derive each exact key from the current account and re-check the
      // full original snapshot immediately before removing that key.
      for (const copy of confirmCopies) {
        const key = copyKey(copy.id)
        if (!key) { failed++; continue }
        try {
          const current = window.localStorage.getItem(key)
          if (current === null) { removed.add(copy.id); continue }
          if (current !== copy.snapshot) { changed.add(copy.id); continue }
          window.localStorage.removeItem(key)
          if (window.localStorage.getItem(key) === null) removed.add(copy.id)
          else changed.add(copy.id)
        } catch { failed++ }
      }
      // Re-read the actual browser state rather than masking failed deletion.
      const refreshed = refreshCopies()
      // If storage is blocked, the independently confirmed removals still disappear.
      setCopies(previous => previous.filter(row => !(removed.has(row.id) && confirmCopies.some(copy => copy.id === row.id && copy.snapshot === row.snapshot))))
      setSelectedCopies(new Map())
      setConfirmCopies(null)
      setCopyNotice(removed.size ? '已删除 ' + removed.size + ' 份本机草稿。' : '')
      setCopyError(changed.size || failed
        ? '有 ' + (changed.size + failed) + ' 份草稿已更新或无法删除，内容已保留，请重新选择后重试。'
        : refreshed ? '' : '无法读取本机草稿，请检查浏览器存储权限。')
    } finally { removingCopies.current = false }
  }

  const allCopiesSelected = copies.length > 0 && copies.every(copy => selectedCopies.get(copy.id) === copy.snapshot)
  const selectedLocalRows = copies.filter(copy => selectedCopies.get(copy.id) === copy.snapshot)
  const localButton = 'inline-flex min-h-10 shrink-0 items-center justify-center rounded-sm border px-3 text-sm font-bold disabled:opacity-50'
  const localDeleteButton = localButton + ' border-red-200 text-red-700 dark:border-red-800 dark:text-red-300'
  const copyList = <>
    {(copies.length > 0 || copyError || copyNotice) && <section className="space-y-3 rounded border border-slate-200 p-4 dark:border-slate-700" aria-label="本机独立草稿">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold">本机独立草稿</h2>
        {copies.length > 0 && <button type="button" className={localButton} onClick={() => {
          setManagingCopies(value => !value); setSelectedCopies(new Map()); setCopyNotice(''); setCopyError('')
        }}>{managingCopies ? '完成' : '管理'}</button>}
      </div>
      <p className="text-xs text-slate-500">仅保存在当前浏览器，不会覆盖云端草稿。</p>
      {copyError && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{copyError}</p>}
      {copyNotice && <p role="status" className="text-sm text-slate-600 dark:text-slate-300">{copyNotice}</p>}
      {managingCopies && copies.length > 0 && <div className="flex flex-wrap gap-2">
        <button type="button" className={localButton} onClick={() => setSelectedCopies(allCopiesSelected ? new Map() : new Map(copies.map(copy => [copy.id, copy.snapshot])))}>{allCopiesSelected ? '取消全选' : '全选'}</button>
        <button type="button" className={localDeleteButton} disabled={!selectedLocalRows.length} onClick={() => setConfirmCopies(selectedLocalRows)}>删除所选（{selectedLocalRows.length}）</button>
      </div>}
      {copies.map(copy => <div key={copy.id} className="flex min-h-10 items-center gap-2 border-t px-1 py-1 text-sm">
        {managingCopies && <input type="checkbox" className="size-5 shrink-0" aria-label={'选择 ' + (copy.title || '未命名草稿')} checked={selectedCopies.get(copy.id) === copy.snapshot} onChange={() => toggleCopy(copy)} />}
        <Link className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 hover:underline" href={'/posts/new?returnTo=%2Fdrafts&localDraft=' + encodeURIComponent(copy.id)}>
          <span className="min-w-0 [overflow-wrap:anywhere]">{copy.title || '未命名草稿'}</span>
          <time className="shrink-0 text-xs" dateTime={copy.date}>{copy.date.slice(0, 10)}</time>
        </Link>
        {!managingCopies && <button type="button" className={localDeleteButton} onClick={() => setConfirmCopies([copy])}>删除</button>}
      </div>)}
    </section>}
    <ConfirmDialog
      open={!!confirmCopies}
      title={confirmCopies && confirmCopies.length > 1 ? '确认删除 ' + confirmCopies.length + ' 份本机草稿？' : '确认删除这份本机草稿？'}
      description="仅删除当前浏览器中选中的草稿，删除后不可恢复；不会删除云端草稿、已发布帖子或媒体文件。"
      confirmLabel="确认删除"
      onConfirm={removeLocalCopies}
      onCancel={() => setConfirmCopies(null)}
    />
  </>

  async function deleteDraft() {
    if (!draft || deleting) return
    setDeleting(true)
    setError('')
    try {
      const response = await fetch('/api/posts/draft', { method: 'DELETE', headers: {
        'X-Post-Draft-Id': draft.id,
        'X-Post-Draft-Version': String(draft.version),
        'X-Post-Draft-Updated-At': draft.updatedAt,
      } })
      const data = await response.json().catch(() => ({})) as { message?: unknown }
      if (!response.ok) {
        setError(typeof data.message === 'string' ? data.message : '草稿删除失败，请稍后重试')
        return
      }
      try {
        // Remove only the local snapshot tied to this exact cloud draft. An unrelated
        // conflict backup or newer cloud edit is not part of the delete operation.
        for (const key of [postDraftStorageKey(userId), postDraftConflictStorageKey(userId)]) {
          const local = parseStoredPostDraft(window.localStorage.getItem(key))
          if (local?.serverDraftId === draft.id && (local.serverVersion ?? 0) <= draft.version) window.localStorage.removeItem(key)
        }
      } catch { /* cloud deletion already succeeded */ }
      setDraft(null)
      setDeleteOpen(false)
      router.refresh()
    } catch {
      setError('网络连接失败，请稍后重试')
    } finally {
      setDeleting(false)
    }
  }

  if (!draft) {
    return (
      <>
      {copyList}
      <section className="border border-sky-100 bg-white/85 p-8 text-center shadow-sm sm:p-12">
        <p className="text-4xl" aria-hidden="true">✎</p>
        <h2 className="mt-4 text-xl font-black text-brand-950">{copies.length ? '没有云端草稿' : '还没有未发布的草稿'}</h2>
        <p className="mt-2 text-sm font-bold leading-7 text-slate-500">开始写一篇帖子，编辑器会自动把内容同步到你的账号。</p>
        <Link href="/posts/new?returnTo=%2Fdrafts" className="mt-6 inline-flex min-h-11 items-center rounded-sm bg-brand-700 px-5 text-sm font-black text-white transition hover:opacity-90">
          开始发布
        </Link>
      </section>
      </>
    )
  }

  const imageUrl = draft.imageUrl ? publicImageVariantUrl(draft.imageUrl, 'thumb-md') || draft.imageUrl : null

  return (
    <>
      {copyList}
      <section className="overflow-hidden border border-sky-100 bg-white/85 shadow-sm">
        <div className="flex flex-col gap-4 p-4 sm:flex-row sm:p-5">
          {imageUrl ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <AccountMediaImage src={imageUrl} alt="草稿中的图片" className="h-28 w-full shrink-0 object-cover sm:h-28 sm:w-40" loading="lazy" />
          ) : (
            <div className="grid h-28 w-full shrink-0 place-items-center border border-dashed border-sky-100 bg-sky-50 text-3xl text-brand-300 sm:w-40" aria-hidden="true">✎</div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="border border-sky-200 bg-sky-50 px-2 py-1 text-xs font-black text-brand-700">云端草稿</span>
              {draft.imageCount > 0 ? <span className="text-xs font-bold text-slate-500">图片 {draft.imageCount}</span> : null}
              <span className="text-xs font-bold text-slate-500">版本 {draft.version}</span>
            </div>
            <h2 className="mt-3 break-words text-xl font-black text-brand-950">{draft.title || '未命名草稿'}</h2>
            <p className="mt-2 line-clamp-3 break-words text-sm font-bold leading-7 text-slate-600">{draft.summary || '暂无正文摘要'}</p>
            <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-bold text-slate-500">
              <span>分区：{draft.boardName || '未选择'}</span>
              <time dateTime={draft.updatedAt}>最后编辑：{draft.updatedAtLabel}</time>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:flex-col sm:justify-center">
            <Link href={"/posts/new?returnTo=%2Fdrafts&draft=" + encodeURIComponent(draft.id)} className="inline-flex min-h-10 flex-1 items-center justify-center rounded-sm bg-brand-700 px-4 text-sm font-black text-white transition hover:opacity-90 sm:flex-none">
              继续编辑
            </Link>
            <button type="button" onClick={() => { setError(''); setDeleteOpen(true) }} className="inline-flex min-h-10 flex-1 items-center justify-center rounded-sm border border-red-200 px-4 text-sm font-black text-red-700 transition hover:bg-red-50 sm:flex-none">
              删除
            </button>
          </div>
        </div>
      </section>
      {error ? <p role="alert" className="mt-3 text-sm font-bold text-red-600">{error}</p> : null}
      <ConfirmDialog
        open={deleteOpen}
        title="确认删除这份草稿？"
        description="删除后不可恢复。"
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => void deleteDraft()}
        onCancel={() => {
          if (!deleting) setDeleteOpen(false)
        }}
      />
    </>
  )
}
