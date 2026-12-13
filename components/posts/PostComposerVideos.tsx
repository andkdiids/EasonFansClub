'use client'

import { useEffect, useRef, useState } from 'react'
import { PostVideoTrimDialog } from '@/components/PostVideoTrimDialog'
import { createPostVideoUpload } from '@/lib/web-post-video-client'
import { trimLimitMs, trimTimeLabel, type TrimSelection, type VideoDurationLimit } from '@/lib/post-video-trim'

type Policy = { enabled: true; maxBytes: number; maxDurationSeconds: VideoDurationLimit; maxCount: number }
type Selection = { file: File; source: string; durationMs: number }
type Transfer = ReturnType<typeof createPostVideoUpload>
type Item = { key: string; name: string; phase: 'uploading' | 'processing' | 'paused' | 'waiting' | 'failed'; progress: number; message?: string }
type Job = { key: string; transfer: Transfer; controller?: AbortController; assetId?: string }
const endpoint = '/api/media/post-video/upload'
const delays = [0, 5000, 10000, 20000, 30000, 30000, 30000]

export async function readPostVideoDuration(source: string, signal: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const media = document.createElement('video')
    function finish(ms?: number) {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
      media.onloadedmetadata = media.onerror = null
      media.removeAttribute('src')
      media.load()
      if (ms && Number.isSafeInteger(ms)) resolve(ms)
      else reject(new Error('浏览器无法读取这个视频，请尝试 MP4 或其他视频'))
    }
    const abort = () => finish()
    const timeout = window.setTimeout(abort, 12000)
    media.preload = 'metadata'
    media.onloadedmetadata = () => finish(Math.ceil(media.duration * 1000))
    media.onerror = abort
    if (signal.aborted) { finish(); return }
    signal.addEventListener('abort', abort, { once: true })
    media.src = source
  })
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    function onAbort() { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export function PostComposerVideos({ ids, retainedCount = 0, onReady, onRemove, onBusyChange, disabled }: {
  ids: string[]; retainedCount?: number; onReady: (id: string) => void; onRemove: (id: string) => void;
  onBusyChange: (busy: boolean) => void; disabled: boolean
}) {
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [item, setItem] = useState<Item | null>(null)
  const [candidate, setCandidate] = useState<Selection | null>(null)
  const [confirmedTrim, setConfirmedTrim] = useState<TrimSelection | null>(null)
  const pickForTrim = useRef(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const selection = useRef<Selection | null>(null)
  const readingController = useRef<AbortController | null>(null)
  const job = useRef<Job | null>(null)
  const selectionUrl = useRef<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void fetch(endpoint, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok) return
      const config = await response.json()
      if (controller.signal.aborted || config?.enabled !== true || !Number.isSafeInteger(config.maxBytes)
        || config.maxBytes < 1 || !Number.isSafeInteger(config.maxCount) || config.maxCount < 1) return
      trimLimitMs(config.maxDurationSeconds)
      setPolicy(config)
    }).catch(() => null)
    return () => {
      controller.abort()
      readingController.current?.abort()
      job.current?.controller?.abort()
      job.current?.transfer.pause()
      if (selectionUrl.current) URL.revokeObjectURL(selectionUrl.current)
    }
  }, [])

  function releaseSelection() {
    if (selectionUrl.current) URL.revokeObjectURL(selectionUrl.current)
    selectionUrl.current = null
    selection.current = null
    setCandidate(null)
    setConfirmedTrim(null)
  }

  async function run(current: Job) {
    if (current.controller) return
    const controller = new AbortController()
    current.controller = controller
    const update = (patch: Partial<Item>) => {
      if (job.current === current && !controller.signal.aborted) {
        setItem(value => value?.key === current.key ? { ...value, ...patch } : value)
      }
    }
    try {
      if (!current.assetId) {
        update({ phase: 'uploading', message: undefined })
        current.assetId = (await current.transfer.start()).id
      }
      update({ phase: 'processing', progress: 100, message: undefined })
      for (const delay of delays) {
        await wait(delay, controller.signal)
        if (document.visibilityState === 'hidden') continue
        const response = await fetch(endpoint + '?asset=' + encodeURIComponent(current.assetId), {
          cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) throw new Error('暂时无法读取视频状态，请重试')
        const state = await response.json()
        if (job.current !== current || controller.signal.aborted) return
        if (state.state === 'READY') {
          job.current = null
          onReady(current.assetId)
          onBusyChange(false)
          setItem(null)
          return
        }
        if (!['QUEUED', 'PROCESSING', 'FINALIZING'].includes(state.state)) {
          update({ phase: 'failed', message: '这个视频未能处理完成，请移除后重新选择' })
          return
        }
      }
      update({ phase: 'waiting', message: '视频仍在后台处理，可以稍后查看' })
    } catch (e) {
      update({ phase: current.assetId ? 'waiting' : 'paused', message: e instanceof Error ? e.message : '视频操作未完成，请重试' })
    } finally {
      if (current.controller === controller) current.controller = undefined
    }
  }

  function start(file: File, trim: TrimSelection | null) {
    if (job.current) return
    const key = crypto.randomUUID()
    const transfer = createPostVideoUpload(file, trim, (sent, total) => {
      const progress = Math.floor(100 * sent / total)
      setItem(value => value?.key === key && value.progress !== progress ? { ...value, progress } : value)
    })
    const next = { key, transfer }
    job.current = next
    setItem({ key, name: file.name, phase: 'uploading', progress: 0 })
    releaseSelection()
    void run(next)
  }

  async function select(file?: File, requestTrim = false) {
    if (!file || !policy || ids.length + retainedCount >= policy.maxCount || job.current || selectionUrl.current || disabled) return
    setError('')
    if (!/\.(mp4|mov|webm)$/i.test(file.name)) { setError('请选择 MP4、MOV 或 WebM 视频'); return }
    if (!file.size || file.size > policy.maxBytes) { setError('视频大小超过上传限制'); return }
    const controller = new AbortController()
    const source = URL.createObjectURL(file)
    selectionUrl.current = source
    readingController.current = controller
    onBusyChange(true)
    setReading(true)
    try {
      const durationMs = await readPostVideoDuration(source, controller.signal)
      if (controller.signal.aborted) return
      const next = { file, source, durationMs }
      selection.current = next
      const limit = trimLimitMs(policy.maxDurationSeconds)
      if (requestTrim || (limit !== null && durationMs > limit)) setCandidate(next)
      else start(file, null)
    } catch (e) {
      if (controller.signal.aborted) return
      releaseSelection()
      onBusyChange(false)
      setError(e instanceof Error ? e.message : '无法读取这个视频')
    } finally {
      if (!controller.signal.aborted) setReading(false)
    }
  }

  function removeItem() {
    const current = job.current
    if (!current) return
    job.current = null
    current.controller?.abort()
    if (!current.assetId) {
      void current.transfer.cancel().catch(() => setError('未能立即取消上传，未发布的视频不会出现在帖子中'))
    }
    setItem(null)
    onBusyChange(false)
  }

  if (!policy && ids.length === 0) return null
  return <div className="flex min-w-0 flex-col gap-2">
    <input ref={input} type="file" accept=".mp4,.mov,.webm,video/mp4,video/quicktime,video/webm" hidden onChange={event => {
      const file = event.currentTarget.files?.[0]
      event.currentTarget.value = ''
      void select(file, pickForTrim.current)
    }} />
    {policy && ids.length + retainedCount < policy.maxCount && <div className="flex flex-wrap gap-2">
      <button type="button" className="rounded-md border border-current px-3 py-1.5 text-sm"
        disabled={disabled || reading || Boolean(item || candidate || confirmedTrim)} onClick={() => { pickForTrim.current = false; input.current?.click() }}>
        {reading ? '正在读取视频…' : '添加视频'}
      </button>
      <button type="button" className="rounded-md border border-current/40 px-3 py-1.5 text-sm"
        disabled={disabled || reading || Boolean(item || candidate || confirmedTrim)} onClick={() => { pickForTrim.current = true; input.current?.click() }}>
        选择并裁剪
      </button>
    </div>}
    {error && <p role="status" className="text-sm">{error}</p>}
    {item && <div className="min-w-0 rounded-md border border-current/20 p-2 text-sm">
      <span className="block break-all">{item.name}</span>
      {item.phase === 'uploading' ? <progress max={100} value={item.progress} aria-label="视频上传进度" />
        : <p role="status">{item.message ?? '正在处理视频…'}</p>}
      <div className="flex flex-wrap gap-3">
        {item.phase === 'uploading' && <button type="button" onClick={() => job.current?.transfer.pause()}>暂停</button>}
        {(item.phase === 'paused' || item.phase === 'waiting') && <button type="button" onClick={() => { if (job.current) void run(job.current) }}>
          {item.phase === 'paused' ? '继续上传' : '查看处理状态'}
        </button>}
        <button type="button" disabled={disabled} onClick={removeItem}>移除</button>
      </div>
    </div>}
    {ids.map(id => <div key={id} className="flex flex-wrap items-start gap-2">
      <video controls playsInline preload="none" className="max-h-72 max-w-full rounded-md" aria-label="待发布视频"
        poster={'/api/media/post-video/' + id + '/cover'} src={'/api/media/post-video/' + id + '/video'} />
      <button type="button" disabled={disabled} className="text-sm" onClick={() => onRemove(id)}>移除视频</button>
    </div>)}
    {confirmedTrim && !candidate && selection.current && <div className="min-w-0 rounded-md border border-current/20 p-2 text-sm">
      <span className="block break-all">{selection.current.file.name}</span>
      <p aria-live="polite">已选片段 {trimTimeLabel(confirmedTrim.startMs)} 至 {trimTimeLabel(confirmedTrim.endMs)}</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={disabled} onClick={() => { if (selection.current) setCandidate(selection.current) }}>调整片段</button>
        <button type="button" disabled={disabled} onClick={() => { if (selection.current) start(selection.current.file, confirmedTrim) }}>上传片段</button>
        <button type="button" disabled={disabled} onClick={() => { releaseSelection(); onBusyChange(false) }}>移除片段</button>
      </div>
    </div>}
    {candidate && policy && <PostVideoTrimDialog open preview={candidate} limit={policy.maxDurationSeconds}
      initialSelection={confirmedTrim ?? undefined}
      onCancel={() => { if (confirmedTrim) setCandidate(null); else { releaseSelection(); onBusyChange(false) } }}
      onConfirm={trim => { setConfirmedTrim(trim); setCandidate(null) }} />}
  </div>
}
