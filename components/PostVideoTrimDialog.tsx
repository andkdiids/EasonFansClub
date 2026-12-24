'use client'

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ProfileCollectionDialog } from './ProfileCollectionDialog'
import { adjustTrim, initialTrim, trimLimitMs, trimTimeLabel, validateTrim, type TrimAction, type TrimSelection, type VideoDurationLimit } from '../lib/post-video-trim'
import { sampleLocalVideoTimeline, type VideoTimelineFrame } from '../lib/web-post-video-timeline'
import styles from './PostVideoTrimDialog.module.css'

type Preview = Readonly<{
  source: string
  durationMs: number
  // Actual frames from this source, not generated placeholders. Omit while unavailable.
  frames?: readonly Readonly<{ timeMs: number; src: string }>[]
}>

type Props = Readonly<{
  open: boolean
  preview: Preview
  limit: VideoDurationLimit
  initialSelection?: TrimSelection
  initialCoverTimeMs?: number | null
  onCancel: () => void
  onConfirm: (selection: TrimSelection, coverTimeMs: number | null) => void
}>

export function PostVideoTrimDialog({ open, onCancel, ...props }: Props) {
  useEffect(() => {
    if (!open) return
    const nodes = [document.documentElement, document.body]
    const previous = nodes.map(node => node.style.overflow)
    nodes.forEach(node => { node.style.overflow = 'hidden' })
    return () => nodes.forEach((node, index) => {
      if (node.style.overflow === 'hidden') node.style.overflow = previous[index]
    })
  }, [open])
  return <ProfileCollectionDialog open={open} title="裁剪视频" onClose={onCancel}>
    {open && <TrimControls key={JSON.stringify([props.preview.source, props.preview.durationMs, props.limit])} onCancel={onCancel} {...props} />}
  </ProfileCollectionDialog>
}

function TrimControls({ preview, limit, initialSelection, initialCoverTimeMs, onCancel, onConfirm }: Omit<Props, 'open'>) {
  const { source, durationMs, frames: suppliedFrames } = preview
  const [sampledFrames, setSampledFrames] = useState<VideoTimelineFrame[]>([])
  const frames = suppliedFrames?.length ? suppliedFrames : sampledFrames
  useEffect(() => {
    if (suppliedFrames?.length || !source.startsWith('blob:')) return
    const controller = new AbortController()
    void sampleLocalVideoTimeline(source, durationMs, controller.signal).then(items => {
      if (!controller.signal.aborted) setSampledFrames(items)
    }).catch(() => {})
    return () => controller.abort()
  }, [source, durationMs, suppliedFrames])
  const [selection, setSelection] = useState<TrimSelection>(() => {
    if (initialSelection) {
      try { return validateTrim(durationMs, limit, initialSelection) } catch { /* Settings may have changed. */ }
    }
    return initialTrim(durationMs, limit)
  })
  const [coverTime, setCoverTime] = useState<number | null>(() => initialCoverTimeMs == null ? null : Math.min(selection.endMs - 1, selection.startMs + initialCoverTimeMs))
  const [playing, setPlaying] = useState(false)
  const [mediaError, setMediaError] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const selected = useRef(selection)
  const pendingSeek = useRef<number | null>(null)
  const seekFrame = useRef(0)
  const wantsPlayback = useRef(false)
  const drag = useRef<{ id: number; action: TrimAction; x: number; originMs: number; width: number } | null>(null)
  const cappedMs = Math.min(durationMs, trimLimitMs(limit) ?? durationMs)
  const widthMs = selection.endMs - selection.startMs
  const percent = (ms: number) => `${ms / durationMs * 100}%`

  function stop() {
    wantsPlayback.current = false
    video.current?.pause()
  }

  function seek(ms: number) {
    pendingSeek.current = ms
    if (seekFrame.current) return
    seekFrame.current = requestAnimationFrame(() => {
      seekFrame.current = 0
      const node = video.current
      if (node && node.readyState > 0 && pendingSeek.current !== null) {
        node.currentTime = pendingSeek.current / 1000
        pendingSeek.current = null
      }
    })
  }

  useEffect(() => () => cancelAnimationFrame(seekFrame.current), [])

  useEffect(() => {
    const node = video.current
    if (!playing || !node) return
    let frame = 0
    const schedule = () => {
      frame = requestAnimationFrame(() => {
        const end = selected.current.endMs / 1000
        if (node.currentTime >= end) {
          wantsPlayback.current = false
          node.pause()
          node.currentTime = end
        } else if (!node.paused) schedule()
      })
    }
    schedule()
    return () => cancelAnimationFrame(frame)
  }, [playing])

  function update(action: TrimAction, valueMs: number) {
    const next = adjustTrim(durationMs, limit, selected.current, action, valueMs)
    stop()
    selected.current = next
    setSelection(next)
    setCoverTime(value => value !== null && (value < next.startMs || value >= next.endMs) ? null : value)
    seek(action === 'end' ? next.endMs : next.startMs)
  }

  function begin(event: PointerEvent<HTMLDivElement>, action: TrimAction, value: number) {
    const width = track.current?.getBoundingClientRect().width
    if (!width || !event.isPrimary || event.button !== 0 || drag.current) return
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
    drag.current = { id: event.pointerId, action, x: event.clientX, originMs: value, width }
    stop()
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || active.id !== event.pointerId) return
    update(active.action, active.originMs + Math.round((event.clientX - active.x) / active.width * durationMs))
  }

  function end(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null
  }

  function keyboard(event: KeyboardEvent<HTMLDivElement>, action: TrimAction, value: number, min: number, max: number) {
    const step = event.shiftKey ? 1000 : 100
    const keys: Partial<Record<string, number>> = {
      ArrowLeft: value - step, ArrowDown: value - step, ArrowRight: value + step, ArrowUp: value + step,
      Home: min, End: max, PageDown: value - 1000, PageUp: value + 1000,
    }
    const next = Object.hasOwn(keys, event.key) ? keys[event.key] : undefined
    if (next === undefined) return
    event.preventDefault()
    update(action, next)
  }

  function slider(action: TrimAction, label: string, value: number, min: number, max: number) {
    return { role: 'slider', tabIndex: 0, 'aria-label': label, 'aria-valuemin': min, 'aria-valuemax': max,
      'aria-valuenow': value, 'aria-valuetext': trimTimeLabel(value), onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => keyboard(event, action, value, min, max),
      onPointerDown: (event: PointerEvent<HTMLDivElement>) => begin(event, action, value),
      onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end }
  }

  function togglePlayback() {
    const node = video.current
    if (!node || !node.readyState) return
    if (!node.paused || wantsPlayback.current) { stop(); return }
    cancelAnimationFrame(seekFrame.current)
    seekFrame.current = 0
    pendingSeek.current = null
    wantsPlayback.current = true
    node.currentTime = selected.current.startMs / 1000
    void node.play().catch(() => {
      wantsPlayback.current = false
    })
  }

  return <div className={styles.layout}>
    <div className={styles.scroll}>
      <video ref={video} className={styles.preview} src={source} preload="metadata" playsInline aria-label="视频片段预览"
        onLoadedMetadata={() => seek(pendingSeek.current ?? coverTime ?? selected.current.startMs)}
        onPlay={(event) => { if (!wantsPlayback.current) event.currentTarget.pause() }}
        onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { wantsPlayback.current = false; setPlaying(false) }}
        onError={() => { stop(); setMediaError(true) }} />
      {mediaError ? <p role="status">此浏览器暂时无法预览该视频。</p>
        : <button type="button" className={styles.play} onClick={togglePlayback}>{playing ? '暂停片段' : '播放片段'}</button>}
      <div className={styles.pan} aria-label="视频时间轴，可横向滚动" role="region" tabIndex={0}>
        <div ref={track} className={styles.track} style={{ minWidth: Math.min(1600, Math.max(0, durationMs / 100)) }}>
          <div className={styles.thumbnails}>
            {frames?.map(({ timeMs, src }, index) => timeMs >= 0 && timeMs <= durationMs && (
              // Image references are resolved by the adapter (including private previews).
              // eslint-disable-next-line @next/next/no-img-element
              <img key={timeMs + ':' + index} src={src} alt="" loading="lazy" decoding="async" draggable={false}
                style={{ left: percent(timeMs) }} />
            ))}
            {!frames?.length && <span>暂无缩略图</span>}
          </div>
          <div className={styles.shade} aria-hidden="true" style={{ width: percent(selection.startMs) }} />
          <div className={styles.shade} aria-hidden="true" style={{ left: percent(selection.endMs), right: 0 }} />
          <div className={styles.moveLane}>
            <div className={styles.move} style={{ left: percent(selection.startMs), width: percent(widthMs) }}
              {...slider('move', '移动选中区间', selection.startMs, 0, durationMs - widthMs)} />
          </div>
          <div className={styles.handleLane}>
            <div className={styles.handle} style={{ left: percent(selection.startMs) }}
              {...slider('start', '开始时间', selection.startMs, Math.max(0, selection.endMs - cappedMs), selection.endMs - 1)} />
          </div>
          <div className={styles.handleLane}>
            <div className={styles.handle} style={{ left: percent(selection.endMs) }}
              {...slider('end', '结束时间', selection.endMs, selection.startMs + 1, Math.min(durationMs, selection.startMs + cappedMs))} />
          </div>
        </div>
      </div>
      <dl className={styles.times}>
        <div><dt>开始时间</dt><dd>{trimTimeLabel(selection.startMs)}</dd></div>
        <div><dt>结束时间</dt><dd>{trimTimeLabel(selection.endMs)}</dd></div>
        <div><dt>已选时长</dt><dd>{trimTimeLabel(widthMs)}{limit !== null && ` / 最长${limit}秒`}</dd></div>
      </dl>
    </div>
    <div className="flex flex-col gap-2 px-3 py-2 text-sm">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={coverTime !== null} disabled={mediaError} onChange={event => {
          stop()
          const time = Math.max(selection.startMs, Math.min(selection.endMs - 1, Math.round((video.current?.currentTime ?? selection.startMs / 1000) * 1000)))
          setCoverTime(event.target.checked ? time : null)
          if (event.target.checked) seek(time)
        }} />
        {'\u81ea\u9009\u89c6\u9891\u5c01\u9762'}
      </label>
      {coverTime !== null ? <label className="flex items-center gap-2">
        <input className="min-w-0 flex-1" type="range" aria-label={'\u5c01\u9762\u65f6\u95f4'} min={selection.startMs} max={Math.max(selection.startMs, selection.endMs - 1)} step={1} value={coverTime} onChange={event => {
          const time = Number(event.target.value)
          stop(); setCoverTime(time); seek(time)
        }} />
        <output>{trimTimeLabel(coverTime)}</output>
      </label> : <span>{'\u9ed8\u8ba4\u81ea\u52a8\u751f\u6210\u6709\u6548\u5c01\u9762'}</span>}
    </div>
    <footer className={styles.actions}>
      <button type="button" onClick={onCancel}>取消</button>
      <button type="button" onClick={() => { stop(); onConfirm(validateTrim(durationMs, limit, selected.current), coverTime === null || mediaError ? null : coverTime - selected.current.startMs) }}>确定</button>
    </footer>
  </div>
}
