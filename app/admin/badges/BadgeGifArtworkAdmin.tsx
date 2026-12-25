'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { uploadBadgeGifParts } from '@/lib/badge-gif-parts-client'

type Job = {
  id: string
  state: 'UPLOADING' | 'QUEUED' | 'PROCESSING' | 'READY' | 'REJECTED' | 'FAILED' | 'CANCELLED'
  failureCode: string | null
  sourceBytes: number
  displayBytes: number | null
  width: number | null
  height: number | null
  frameCount: number | null
  durationCs: number | null
  metBytesTarget: boolean | null
}

const states: Record<Job['state'], string> = {
  UPLOADING: '等待确认上传', QUEUED: '排队中', PROCESSING: '验证动画并尝试无损优化',
  READY: '已通过原画质验证', REJECTED: '未通过验证', FAILED: '处理失败', CANCELLED: '已取消',
}
const failureLabels: Record<string, string> = {
  NO_ELIGIBLE_LOSSLESS_OUTPUT: '无法在不改变画质的情况下严格小于 7 MB；原件已保留，未替换勋章。',
  INVALID_SOURCE: '源文件不是可完整验证的动态 GIF，或超出处理保护范围。',
  SOURCE_STORE_UNCONFIRMED: '原件存储未确认，请重试上传。',
  BADGE_GIF_STALE_BADGE: '此勋章有更新，请重新打开此处确认当前版本。',
  BADGE_GIF_ASSET_ALREADY_ATTACHED: '这份动图已用于另一枚勋章。',
  BADGE_GIF_SOURCE_BUDGET: '文件超出上传资源保护范围。',
  BADGE_GIF_SIGNATURE_INVALID: '文件内容不是 GIF。',
  BADGE_GIF_PART_CONFLICT: '所选文件与之前上传的分片不一致，已取消旧任务，请重新选择。',
  BADGE_GIF_UPLOAD_BUSY: '正在接收另一份动图，请稍后再试。',
}
const mb = (value: number) => `${(value / 1_000_000).toFixed(2)} MB`
const active = (job: Job) => job.state === 'QUEUED' || job.state === 'PROCESSING'
const jobsPath = '/api/admin/badges/motion'

export function NewBadgeGifSelection({ file, disabled, onSelect }: {
  file: File | null; disabled: boolean; onSelect: (file: File | null) => void
}) {
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!file) { setPreview(null); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return <section className="space-y-2 rounded-md border border-slate-200 p-3 dark:border-slate-700">
    <h4 className="font-medium">动态 GIF 勋章</h4>
    <p className="text-xs">先选择原件，保存勋章后自动上传并验证；验证完成后可确认替换。仅选择可公开展示的素材。</p>
    <label>添加 GIF <input type="file" accept=".gif,image/gif" disabled={disabled} aria-label="添加勋章 GIF"
      onChange={event => { const selected = event.target.files?.[0]; if (selected) onSelect(selected); event.target.value = '' }} /></label>
    {file && <div className="space-y-1">
      <p className="break-all text-xs">{file.name} · {mb(file.size)} · 保存后上传</p>
      {preview && <>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={preview} alt="本地 GIF 预览" className="h-20 w-20 object-contain" />
      </>}
      <button type="button" disabled={disabled} className="admin-badge-list-button" onClick={() => onSelect(null)}>移除已选 GIF</button>
    </div>}
  </section>
}

export function BadgeGifArtworkAdmin({ badgeId, onApplied, initialFile, onBusyChange }: {
  badgeId: string; onApplied: (poster: string | null) => void; initialFile?: File; onBusyChange?: (busy: boolean) => void
}) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [revision, setRevision] = useState<string | null>(null)
  const [present, setPresent] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [localPreview, setLocalPreview] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  const badgeUrl = '/api/admin/badges/' + encodeURIComponent(badgeId) + '/motion'
  const jobsUrl = jobsPath + '?' + new URLSearchParams({ badgeId })
  const hasActive = jobs.some(active)

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const loaded = await fetch(jobsUrl, { cache: 'no-store', signal })
    if (loaded.ok && !signal?.aborted) {
      const data = await loaded.json() as { jobs?: Job[] }
      if (!signal?.aborted && Array.isArray(data.jobs)) setJobs(data.jobs.slice(0, 1))
    }
  }, [jobsUrl])

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal).catch(() => {})
    void fetch(badgeUrl, { cache: 'no-store', signal: controller.signal }).then(async result => {
      if (!result.ok || controller.signal.aborted) return
      const data = await result.json() as { revision?: string; assetId?: string | null }
      if (!controller.signal.aborted) {
        setRevision(typeof data.revision === 'string' ? data.revision : null)
        setPresent(typeof data.assetId === 'string' ? data.assetId : null)
      }
    }).catch(() => {})
    return () => { controller.abort(); request.current?.abort() }
  }, [badgeUrl, refresh])

  useEffect(() => {
    if (!hasActive) return
    const controller = new AbortController()
    let remaining = 60
    const timer = setInterval(() => {
      if (--remaining < 0) { clearInterval(timer); return }
      if (!document.hidden) void refresh(controller.signal).catch(() => {})
    }, 3000)
    return () => { clearInterval(timer); controller.abort() }
  }, [hasActive, refresh])
  useEffect(() => () => { if (localPreview) URL.revokeObjectURL(localPreview) }, [localPreview])

  const complete = useCallback(async (call: (signal: AbortSignal) => Promise<void>) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    onBusyChange?.(true)
    setNotice('')
    try {
      await call(controller.signal)
    } catch (error) {
      if (!controller.signal.aborted) {
        const code = error instanceof Error ? error.message : ''
        setNotice(failureLabels[code] || '暂时无法完成，请刷新列表后重试。')
      }
    } finally {
      request.current = null
      if (!controller.signal.aborted) {
        setBusy(false)
        onBusyChange?.(false)
      }
    }
  }, [onBusyChange])

  const upload = useCallback((file: File) => {
    return complete(async signal => {
      setLocalPreview(URL.createObjectURL(file))
      if (file.size > 4 * 1024 * 1024 && typeof globalThis.crypto?.subtle !== 'undefined' && typeof globalThis.crypto?.randomUUID === 'function') {
        setUploadProgress('准备上传…')
        try { await uploadBadgeGifParts(badgeId,file,signal,sent=>setUploadProgress(mb(sent)+' / '+mb(file.size))) }
        finally { setUploadProgress(null) }
      } else {
        const reply = await fetch(jobsUrl, {
          method: 'POST', headers: { 'Content-Type': 'image/gif' }, body: file, signal,
        })
        if (!reply.ok) throw new Error((await reply.json().catch(() => null))?.code || 'UPLOAD')
      }
      await refresh(signal)
      if (!signal.aborted) setNotice('原件已暂存在服务器，可选择是否用处理后的成品替换。')
    })
  }, [badgeId, jobsUrl, complete, refresh])

  useEffect(() => {
    if (!initialFile) return
    // Delay until the saved editor is mounted. StrictMode's first cleanup
    // cancels the timer, so a creation intent does not submit twice.
    const timer = setTimeout(() => void upload(initialFile), 0)
    return () => clearTimeout(timer)
  }, [initialFile, upload])

  function command(id: string, action: 'retry' | 'cancel') {
    return complete(async signal => {
      const response = await fetch(jobsPath + '?' + new URLSearchParams({ badgeId, id, action }), { method: 'PATCH', signal })
      if (!response.ok) throw new Error('STATE')
      await refresh(signal)
    })
  }

  function apply(job: Job) {
    if (!revision) return
    return complete(async signal => {
      const result = await fetch(badgeUrl + '?' + new URLSearchParams({ assetId: job.id, revision }), { method: 'POST', signal })
      const body = await result.json().catch(() => null)
      if (!result.ok || body?.code !== 'ATTACHED') throw new Error(body?.code || 'ATTACH')
      if (!signal.aborted) {
        setRevision(body.revision)
        setPresent(job.id)
        onApplied(body.iconUrl || null)
        setNotice('已替换动图和展览封面。')
      }
    })
  }

  return <details open={initialFile ? true : undefined} className="space-y-2 rounded-md border border-slate-200 p-3 dark:border-slate-700">
    <summary className="cursor-pointer font-medium">动态 GIF 勋章</summary>
    <p className="text-xs">不缩像素、不减色、不删帧。展示版须小于 7 MB；未通过时原素材不替换。</p>
    <p className="text-sm opacity-75">仅上传可公开展示的素材。验证合格的成品使用公开图片链接，原始文件不会公开。</p>
    <label>添加 GIF <input type="file" accept=".gif,image/gif" disabled={busy} aria-label="添加勋章 GIF"
      onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = '' }} /></label>
    {localPreview && <div>
      <span className="text-xs">本地原件预览</span>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={localPreview} alt="本地 GIF 预览" className="h-20 w-20 object-contain" />
    </div>}
    <button type="button" className="admin-badge-list-button" disabled={busy} onClick={() => void complete(refresh)}>刷新任务</button>
    {initialFile && notice && !notice.startsWith('原件已') && !busy && !jobs.length &&
      <button type="button" className="admin-badge-list-button" onClick={() => void upload(initialFile)}>重新上传已选 GIF</button>}
    {uploadProgress && <p className="text-xs">上传中断后重新选择同一原件即可继续。</p>}
    <p role="status">{busy ? uploadProgress || '正在处理请求…' : notice}</p>
    <ul className="space-y-2">
      {jobs.map(job => <li key={job.id} className="border-t border-slate-200 pt-2 text-xs dark:border-slate-700">
        <p>{states[job.state]} · 原件 {mb(job.sourceBytes)}
          {job.displayBytes !== null && <> · 展示 {mb(job.displayBytes)} · {job.width}×{job.height} · {job.frameCount} 帧</>}</p>
        {job.state === 'READY' && job.metBytesTarget === false && <p>未达到原件 80% 的目标，保留最小已验证版本。</p>}
        {job.failureCode && <p>{failureLabels[job.failureCode] || '暂时无法处理，原素材未被替换。'}</p>}
        <div className="flex flex-wrap gap-2">
          {job.state === 'READY' && <button type="button" className="admin-badge-list-button"
            disabled={busy || !revision || present === job.id} onClick={() => void apply(job)}>{present === job.id ? '当前动图' : '用此动图替换当前素材'}</button>}
          {(job.state === 'FAILED' && job.failureCode !== 'SOURCE_STORE_UNCONFIRMED' || job.state === 'CANCELLED' || job.state === 'REJECTED') &&
            <button type="button" className="admin-badge-list-button" disabled={busy} onClick={() => void command(job.id, 'retry')}>重试</button>}
          {active(job) && <button type="button" className="admin-badge-list-button" disabled={busy} onClick={() => void command(job.id, 'cancel')}>取消处理</button>}
        </div>
      </li>)}
    </ul>
  </details>
}
