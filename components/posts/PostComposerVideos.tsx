'use client'

import { AccountMediaImage } from '@/components/WebAccountMedia'
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { PostVideoPlayer } from '@/components/posts/PostVideoPlayer'
import { PostVideoTrimDialog } from '@/components/PostVideoTrimDialog'
import { createPostVideoUpload, readPostVideoStatus } from '@/lib/web-post-video-client'
import { detectVideoContainer, parseMp4DurationMs } from '@/lib/live-photo-probe'
import { trimLimitMs, trimTimeLabel, type TrimSelection, type VideoDurationLimit } from '@/lib/post-video-trim'

export type VideoPublishReadiness = 'READY' | 'TRANSFERRING' | 'BLOCKED'
type Policy = { enabled: true; maxBytes: number; maxDurationSeconds: VideoDurationLimit; maxCount: number }
type Selection = { file: File; source: string; durationMs: number }
type Transfer = ReturnType<typeof createPostVideoUpload>
type Item = { key: string; name: string; durationMs?: number; phase: 'reading' | 'trimming' | 'uploading' | 'processing' | 'paused' | 'waiting' | 'failed'; progress: number; message?: string }
type Job = { key: string; transfer: Transfer; source: Selection; trim: TrimSelection | null; coverTimeMs: number | null; replaces?: string; controller?: AbortController; assetId?: string; durableRegistered?: boolean }
export type WorkflowVideo = Readonly<{key: string; id?: string; source?: string; durationMs?: number; status?: string; retry?: boolean; trim?: boolean}>
export type WorkflowVideosState = Readonly<{items: WorkflowVideo[]; error: string}>
export type PostComposerVideosHandle = {addFiles: (files: File[]) => void; hasLocalOnlyVideo: () => boolean; getReadyVideoIds: () => string[]; videoAction: (key: string, action: 'remove' | 'retry' | 'trim') => void}
const endpoint = '/api/media/post-video/upload'
const delays = [0, 1500, 3000, 6000, 12000, 20000, 25000, 30000]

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


async function readContainerDuration(file: File, signal: AbortSignal): Promise<number> {
  const first = new Uint8Array(await file.slice(0, 64).arrayBuffer())
  if (detectVideoContainer(first) === 'unknown') throw new Error('Unsupported video container')
  for (let offset = 0, boxes = 0; offset + 8 <= file.size && boxes < 64 && !signal.aborted; boxes++) {
    const bytes = await file.slice(offset, offset + 16).arrayBuffer()
    const view = new DataView(bytes)
    const small = view.getUint32(0)
    const header = small === 1 ? 16 : 8
    if (bytes.byteLength < header) break
    const size = small === 1 ? Number(view.getBigUint64(8)) : small || file.size - offset
    if (!Number.isSafeInteger(size) || size < header || size > file.size - offset) break
    // moov is metadata, not the potentially huge mdat video payload.
    if (view.getUint32(4) === 0x6d6f6f76) {
      if (size > 4 * 1024 * 1024) break
      const metadata = new Uint8Array(await file.slice(offset, offset + size).arrayBuffer())
      const duration = parseMp4DurationMs(metadata)
      if (!signal.aborted && duration > 0) return duration
      break
    }
    offset += size
  }
  throw new Error('Missing video metadata')
}

async function readPickerDuration(file: File, source: string, signal: AbortSignal) {
  const native = new AbortController()
  const abort = () => native.abort()
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  try {
    return await Promise.any([readPostVideoDuration(source, native.signal), readContainerDuration(file, native.signal)])
  } catch {
    throw new Error('浏览器无法读取这个视频，请尝试 MP4 或其他视频')
  } finally {
    signal.removeEventListener('abort', abort)
    abort()
  }
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return }
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve() }, ms)
    function onAbort() { clearTimeout(timer); reject(signal.reason) }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export const PostComposerVideos = forwardRef<PostComposerVideosHandle, {
  onAvailabilityChange?: (available: boolean) => void;
  onWorkflowVideos?: (state: WorkflowVideosState) => void;
  onDurable?: (id: string) => void;
  onVideoUploadSettled?: (file: File, id: string | null, replaces?: string) => void;
  onPublishReadinessChange?: (state: VideoPublishReadiness) => void;
  onPublishIntentInvalidated?: () => void;
  asyncPublication?: boolean;
  ids: string[]; retainedCount?: number; onReady: (id: string) => void; onRemove: (id: string) => void;
  onBusyChange: (busy: boolean) => void; disabled: boolean
}>(function PostComposerVideos({ ids, retainedCount = 0, onReady, onRemove, onBusyChange, onAvailabilityChange, onDurable, onVideoUploadSettled, onPublishReadinessChange, onPublishIntentInvalidated, asyncPublication, disabled, onWorkflowVideos }, ref) {
  const [policy, setPolicy] = useState<Policy | null>(null)
  const [item, setItem] = useState<Item | null>(null)
  const [candidate, setCandidate] = useState<Selection | null>(null)
  const [confirmedTrim, setConfirmedTrim] = useState<TrimSelection | null>(null)
  const [confirmedCoverTime, setConfirmedCoverTime] = useState<number | null>(null)
  const [activeVideo, setActiveVideo] = useState<string | null>(null)
  const [readyMeta, setReadyMeta] = useState<Record<string, {durationMs: number}>>({})
  const [restoredState, setRestoredState] = useState<Record<string, 'loading' | 'queued' | 'processing' | 'ready' | 'failed'>>({})
  const [statusRevision, setStatusRevision] = useState(0)
  const originals = useRef(new Map<string, { source: Selection; trim: TrimSelection | null; coverTimeMs: number | null }>())
  const workflowKeys = useRef(new Map<string, string>())
  const workflowKey = useCallback((id: string) => workflowKeys.current.get(id) || originals.current.get(id)?.source.source || 'video:' + id, [])
  const replacing = useRef<string | undefined>(undefined)
  const waiting = useRef<File[]>([])
  const selectedFile = useRef<File | null>(null)
  const currentIds = useRef(ids)
  currentIds.current = ids
  const [error, setError] = useState('')
  const readingController = useRef<AbortController | null>(null)
  const job = useRef<Job | null>(null)
  const selectionUrl = useRef<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const remembered = originals.current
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
      if (job.current) URL.revokeObjectURL(job.current.source.source)
      for (const {source} of remembered.values()) URL.revokeObjectURL(source.source)
      remembered.clear()
      waiting.current = []
    }
  }, [])

  useEffect(() => { onAvailabilityChange?.(Boolean(policy)) }, [policy, onAvailabilityChange])

  useEffect(() => {
    const controller = new AbortController()
    for (const id of ids) {
      if (job.current?.assetId === id) continue
      void (async () => {
        for (const delay of delays) {
          await wait(delay, controller.signal)
          if (document.visibilityState === 'hidden') continue
          const result = await readPostVideoStatus(id, controller.signal).catch(() => null)
          if (controller.signal.aborted) return
          if (result?.status === 404) {setRestoredState(v => ({...v, [id]: 'failed'})); return}
          const data = result?.data
          if (!data) continue
          const durationMs = data.durationMs
          if (data.state === 'READY' && typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0) {
            setReadyMeta(meta => id in meta ? meta : {...meta, [id]: {durationMs}})
            setRestoredState(v => ({...v, [id]: 'ready'}))
            return
          }
          const state = data.state === 'QUEUED' ? 'queued' : data.state === 'PROCESSING' ? 'processing' : data.state === 'FINALIZING' ? 'loading' : 'failed'
          setRestoredState(v => v[id] === state ? v : {...v, [id]: state})
          if (state === 'failed') return
        }
      })().catch(() => {})
    }
    return () => controller.abort()
  }, [ids, statusRevision])

  useEffect(() => {
    onBusyChange(Boolean(item || candidate || ids.some(id => !readyMeta[id] && restoredState[id] !== 'ready')))
  }, [item, candidate, ids, onBusyChange, readyMeta, restoredState])

  useEffect(() => {
    const states = ids.map(id => readyMeta[id] ? 'ready' : restoredState[id])
    const blocked = states.includes('failed') || item?.phase === 'failed' || item?.phase === 'paused' || item?.phase === 'waiting'
    onPublishReadinessChange?.(blocked ? 'BLOCKED'
      : item || candidate || waiting.current.length || states.some(state => !state || state === 'loading')
        ? 'TRANSFERRING' : 'READY')
  }, [ids, item, candidate, readyMeta, restoredState, onPublishReadinessChange])

  // Publish the new representation before painting when a local upload becomes a durable attachment.
  useLayoutEffect(() => {
    if (!onWorkflowVideos) return
    const current = job.current
    const source = current?.source.source || selectionUrl.current || undefined
    const activeId = current?.replaces || current?.assetId
    const key = current?.replaces ? workflowKey(current.replaces) : source
    const items: WorkflowVideo[] = ids.filter(id => !item || activeId !== id).map(id => {
      const original = originals.current.get(id)
      const state = restoredState[id]
      const ready = readyMeta[id] || state === 'ready'
      return {
        key: workflowKey(id), id, durationMs: readyMeta[id]?.durationMs ?? (original?.trim ? original.trim.endMs - original.trim.startMs : original?.source.durationMs),
        source: ready ? '/api/media/post-video/' + id + '/video' : original?.source.source,
        trim: Boolean(policy && original && !item && !candidate),
        retry: !ready && state !== 'failed',
        status: ready ? undefined : state === 'failed' ? '视频未处理完成，请移除后重新选择'
          : state === 'queued' ? '等待处理' : state === 'processing' ? '正在后台处理' : '正在读取视频状态',
      }
    })
    if (item && key) items.push({
      key, id: activeId, source: item.phase === 'reading' || item.phase === 'trimming' ? undefined : source,
      durationMs: item.durationMs,
      status: item.phase === 'uploading' ? '上传中 ' + item.progress + '%' : item.message ?? (item.phase === 'reading' ? '正在读取视频' : item.phase === 'trimming' ? '请选择裁剪片段' : '等待视频处理完成'),
      retry: item.phase === 'paused' || item.phase === 'waiting',
    })
    onWorkflowVideos({items, error})
  }, [candidate, error, ids, item, onWorkflowVideos, policy, readyMeta, restoredState, workflowKey])

  function releaseSelection(keepSource = false) {
    if (!keepSource && selectionUrl.current) URL.revokeObjectURL(selectionUrl.current)
    selectionUrl.current = null
    selectedFile.current = null
    setCandidate(null)
    setConfirmedTrim(null)
    setConfirmedCoverTime(null)
  }

  function nextFile(occupied: number) {
    const file = waiting.current.shift()
    if (file) void select(file, occupied)
    else onBusyChange(false)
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
    function handOff(state: string): boolean {
      if (!asyncPublication || current.replaces || !current.assetId || !['QUEUED', 'PROCESSING'].includes(state)) return false
      const id = current.assetId
      if (job.current !== current || controller.signal.aborted) return false
      job.current = null
      originals.current.set(id, {source: current.source, trim: current.trim, coverTimeMs: current.coverTimeMs})
      setRestoredState(meta => ({...meta, [id]: state === 'QUEUED' ? 'queued' : 'processing'}))
      onVideoUploadSettled?.(current.source.file, id)
      onDurable?.(id)
      setItem(null)
      nextFile(currentIds.current.length + Number(!currentIds.current.includes(id)))
      return true
    }
    try {
      if (!current.assetId) {
        update({ phase: 'uploading', message: undefined })
        const started = await current.transfer.start()
        current.assetId = started.id
        if (handOff(started.state)) return
        if (started.state === 'READY' && asyncPublication && !current.replaces && job.current === current && !controller.signal.aborted) {
          job.current = null
          originals.current.set(started.id, {source: current.source, trim: current.trim, coverTimeMs: current.coverTimeMs})
          const durationMs = current.trim ? current.trim.endMs - current.trim.startMs : current.source.durationMs
          setReadyMeta(meta => ({...meta, [started.id]: {durationMs}}))
          onVideoUploadSettled?.(current.source.file, started.id)
          onReady(started.id)
          setItem(null)
          nextFile(currentIds.current.length + Number(!currentIds.current.includes(started.id)))
          return
        }
      }
      if (job.current !== current || controller.signal.aborted) return
      update({ phase: 'processing', progress: 100, message: undefined })
      for (const delay of delays) {
        await wait(delay, controller.signal)
        if (document.visibilityState === 'hidden') continue
        if (!current.assetId) throw new Error('暂时无法读取视频状态，请重试')
        const {data: state} = await readPostVideoStatus(current.assetId, controller.signal)
        if (!state || typeof state.state !== 'string') throw new Error('暂时无法读取视频状态，请重试')
        if (job.current !== current || controller.signal.aborted) return
        if (handOff(state.state)) return
        if (onDurable && !current.replaces && !current.durableRegistered && ['QUEUED', 'PROCESSING', 'READY'].includes(state.state)) {
          current.durableRegistered = true
          onDurable(current.assetId)
        }
        if (state.state === 'READY') {
          if (current.replaces) workflowKeys.current.set(current.assetId, workflowKey(current.replaces))
          job.current = null
          originals.current.set(current.assetId, {source: current.source, trim: current.trim, coverTimeMs: current.coverTimeMs})
          const durationMs = state.durationMs ?? (current.trim ? current.trim.endMs - current.trim.startMs : current.source.durationMs)
          setReadyMeta(meta => ({...meta, [current.assetId!]: {durationMs}}))
          onVideoUploadSettled?.(current.source.file, current.assetId, current.replaces)
          onReady(current.assetId)
          if (current.replaces) removeReady(current.replaces)
          setItem(null)
          nextFile(ids.length + (current.replaces ? 0 : 1))
          return
        }
        if (state.state === 'QUEUED' || state.state === 'PROCESSING') {
          update({message: state.state === 'QUEUED' ? '等待处理' : '正在后台处理'})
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

  function start(source: Selection, trim: TrimSelection | null, coverTimeMs: number | null) {
    if (job.current) return
    const key = crypto.randomUUID()
    const transfer = createPostVideoUpload(source.file, trim, (sent, total) => {
      const progress = Math.floor(100 * sent / total)
      setItem(value => value?.key === key && value.progress !== progress ? { ...value, progress } : value)
    }, coverTimeMs)
    const next: Job = { key, transfer, source, trim, coverTimeMs, replaces: replacing.current }
    replacing.current = undefined
    job.current = next
    const durationMs = trim ? trim.endMs - trim.startMs : source.durationMs
    setItem({ key, name: source.file.name, durationMs, phase: 'uploading', progress: 0 })
    releaseSelection(true)
    void run(next)
  }

  async function select(file: File, occupied: number) {
    if (!policy || occupied + retainedCount >= policy.maxCount || job.current || selectionUrl.current) {
      onVideoUploadSettled?.(file, null)
      waiting.current.forEach(queued => onVideoUploadSettled?.(queued, null))
      waiting.current = []; onBusyChange(false); return
    }
    setError('')
    if (!/\.(mp4|mov|webm)$/i.test(file.name) && !['video/mp4', 'video/quicktime', 'video/webm'].includes(file.type)) { onVideoUploadSettled?.(file, null); onPublishIntentInvalidated?.(); setError('请选择 MP4、MOV 或 WebM 视频'); nextFile(occupied); return }
    if (!file.size || file.size > policy.maxBytes) { onVideoUploadSettled?.(file, null); onPublishIntentInvalidated?.(); setError('视频大小超过上传限制'); nextFile(occupied); return }
    const controller = new AbortController()
    const source = URL.createObjectURL(file)
    selectionUrl.current = source
    selectedFile.current = file
    readingController.current = controller
    onBusyChange(true)
    setItem({key: source, name: file.name, phase: 'reading', progress: 0})
    try {
      const durationMs = await readPickerDuration(file, source, controller.signal)
      if (controller.signal.aborted) return
      const next = { file, source, durationMs }
      setItem({key: source, name: file.name, durationMs, phase: 'trimming', progress: 0})
      setCandidate(next)
    } catch (e) {
      if (controller.signal.aborted) return
      onVideoUploadSettled?.(file, null)
      releaseSelection()
      setItem(null)
      onPublishIntentInvalidated?.()
      setError(e instanceof Error ? e.message : '无法读取这个视频')
      nextFile(occupied)
    } finally {
      if (readingController.current === controller) readingController.current = null
    }
  }


  useImperativeHandle(ref, () => ({
    videoAction(key, action) {
      if (disabled) return
      const current = job.current
      if (item && key === (current?.replaces ? workflowKey(current.replaces) : current?.source.source || selectionUrl.current)) {
        if (action === 'remove') removeItem()
        if (action === 'retry' && current && (item.phase === 'paused' || item.phase === 'waiting')) void run(current)
        return
      }
      const id = ids.find(id => key === workflowKey(id))
      if (!id) return
      if (action === 'remove') removeReady(id)
      else if (action === 'trim') retrim(id)
      else setStatusRevision(value => value + 1)
    },
    getReadyVideoIds: () => ids.filter(id => Boolean(readyMeta[id] || restoredState[id] === 'ready')),
    hasLocalOnlyVideo: () => Boolean(selectionUrl.current || readingController.current || waiting.current.length
      || (job.current && (!job.current.durableRegistered || !job.current.assetId))),
    addFiles(files) {
      if (!policy || disabled) { files.forEach(file => onVideoUploadSettled?.(file, null)); return }
      const busy = Boolean(job.current || selectionUrl.current)
      const insertion = busy && !(replacing.current || job.current?.replaces || job.current?.durableRegistered) ? 1 : 0
      const remaining = Math.max(0, policy.maxCount - ids.length - retainedCount - insertion - waiting.current.length)
      const admitted = files.slice(0, remaining)
      waiting.current.push(...admitted)
      files.slice(admitted.length).forEach(file => onVideoUploadSettled?.(file, null))
      if (!busy && admitted.length) nextFile(ids.length)
      if (admitted.length < files.length) setError('已达视频数量上限，未添加的文件不会上传')
    },
  }))

  function removeReady(id: string) {
    onPublishIntentInvalidated?.()
    const original = originals.current.get(id)
    if (original) URL.revokeObjectURL(original.source.source)
    originals.current.delete(id)
    workflowKeys.current.delete(id)
    setActiveVideo(active => active === id ? null : active)
    onRemove(id)
  }

  function removeItem() {
    onPublishIntentInvalidated?.()
    const current = job.current
    job.current = null
    if (current) {
      current.controller?.abort()
      if (current.assetId && current.durableRegistered) onRemove(current.assetId)
      if (!current.assetId) {
        void current.transfer.cancel().catch(() => setError('未能立即取消上传，未发布的视频不会出现在帖子中'))
      }
      URL.revokeObjectURL(current.source.source)
    }
    readingController.current?.abort()
    const dropped = current?.source.file ?? selectedFile.current
    if (dropped && !replacing.current && !current?.replaces) onVideoUploadSettled?.(dropped, null)
    replacing.current = undefined
    releaseSelection()
    setItem(null)
    nextFile(Math.max(0, ids.length - (current?.durableRegistered ? 1 : 0)))
  }

  function retrim(id: string) {
    const item = originals.current.get(id)
    if (!item || !policy || job.current || selectionUrl.current || disabled) return
    const source = {...item.source, source: URL.createObjectURL(item.source.file)}
    replacing.current = id
    selectionUrl.current = source.source
    setActiveVideo(null)
    onBusyChange(true)
    setConfirmedTrim(item.trim)
    setConfirmedCoverTime(item.coverTimeMs)
    setCandidate(source)
  }

  if (!policy && ids.length === 0) return null
  return <div className="flex min-w-0 flex-col gap-2">
    {!onWorkflowVideos && error && <p role="status" className="text-sm">{error}</p>}
    {!onWorkflowVideos && item && <VideoCard title={item.name} duration={item.durationMs} disabled={disabled} onRemove={removeItem}>
      {item.phase === 'uploading' ? <>
        <span className="block">正在上传 · {item.progress}%</span>
        <progress max={100} value={item.progress} aria-label="视频上传进度" className="mt-1 w-full" />
      </> : <p role="status">{item.message ?? (item.phase === 'reading' ? '正在读取视频' : item.phase === 'trimming' ? '请选择裁剪片段' : '等待视频处理完成')}</p>}
      {(item.phase === 'paused' || item.phase === 'waiting') && <button type="button" className="underline" onClick={() => { if (job.current) void run(job.current) }}>
        {item.phase === 'paused' ? '重试上传' : '查看处理状态'}
      </button>}
    </VideoCard>}
    {!onWorkflowVideos && ids.filter(id => !item || job.current?.assetId !== id).map(id => {
      if (!readyMeta[id] && restoredState[id] !== 'ready') {
        const state = restoredState[id]
        return <VideoCard key={id} focusKey={'video:' + id} title="草稿视频" disabled={disabled} onRemove={() => removeReady(id)}>
          <p role="status">{state === 'failed' ? '视频未处理完成，请移除后重新选择' : state === 'queued' ? '等待处理' : state === 'processing' ? '正在后台处理' : '正在读取视频状态'}</p>
          {state !== 'failed' && <button type="button" className="underline" onClick={() => setStatusRevision(v => v + 1)}>查看处理状态</button>}
        </VideoCard>
      }
      const base = '/api/media/post-video/' + id
      return <VideoCard key={id} focusKey={'video:' + id} title="待发布视频" duration={readyMeta[id]?.durationMs} disabled={disabled} onRemove={() => removeReady(id)}
        onTrim={policy && originals.current.has(id) ? () => retrim(id) : undefined}>
        {activeVideo === id ? <PostVideoPlayer key={id} source={base + '/video'} poster={base + '/cover'} active startMuted />
          : <button type="button" onClick={() => setActiveVideo(id)} aria-label="播放视频" className="relative grid h-full w-full place-items-center bg-black">
            <AccountMediaImage src={base + '/cover'} alt="" className="absolute inset-0 h-full w-full object-contain" />
            <span aria-hidden="true" className="relative rounded-full bg-black/70 px-3 py-2 text-white">▶</span>
          </button>}
      </VideoCard>
    })}
    {candidate && policy && <PostVideoTrimDialog open preview={candidate} limit={policy.maxDurationSeconds}
      initialSelection={confirmedTrim ?? undefined} initialCoverTimeMs={confirmedCoverTime}
      onCancel={removeItem}
      onConfirm={(trim, coverTimeMs) => start(candidate, trim.startMs === 0 && trim.endMs === candidate.durationMs ? null : trim, coverTimeMs)} />}
  </div>
})

function VideoCard({title, duration, disabled, onRemove, onTrim, focusKey, children}: {
  focusKey?: string
  title: string; duration?: number; disabled: boolean; onRemove: () => void; onTrim?: () => void; children: React.ReactNode
}) {
  return <figure aria-label={title} data-workflow-media-key={focusKey} tabIndex={focusKey ? -1 : undefined} className="relative isolate grid h-[clamp(8rem,42vw,17rem)] w-full min-w-0 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)]">
    <div className="grid min-h-0 min-w-0 place-items-center overflow-hidden text-sm [&>div]:h-full [&_video]:max-h-full">
      <div className="grid min-h-0 w-full min-w-0 place-items-center gap-1 text-center [&>div]:h-full">{children}</div>
    </div>
    {duration ? <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/75 px-1.5 py-0.5 text-xs text-white">{trimTimeLabel(duration)}</span> : null}
    <div className="absolute right-1 top-1 flex gap-1">
      {onTrim && <button type="button" aria-label="裁剪视频" title="裁剪视频" disabled={disabled}
        onClick={onTrim} className="grid size-10 place-items-center rounded-full bg-black/75 text-white">✂</button>}
      <button type="button" aria-label="移除视频" title="移除视频" disabled={disabled}
        onClick={onRemove} className="grid size-10 place-items-center rounded-full bg-black/75 text-xl text-white">×</button>
    </div>
  </figure>
}
