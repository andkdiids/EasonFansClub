'use client'

import { AccountMediaImage } from '@/components/WebAccountMedia'
import Link from 'next/link'
import mediaStyles from './PostMobileWorkflow.module.css'
import { ImageEditor } from '@/components/ImageEditor'
import type { WorkflowPhoto } from '@/components/ContentImageUploader'
import type { PostComposerVideosHandle, WorkflowVideo } from './PostComposerVideos'
import { trimTimeLabel } from '@/lib/post-video-trim'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MouseEventHandler, type ReactNode } from 'react'
import { livePhotoIdFromMarker } from '@/lib/live-photo-markers'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { postVideoSourcesFromCover } from '@/lib/web-post-video-references'
import { PostVideoPlayer } from './PostVideoPlayer'
import { composerSubmit, composerTool } from './PostComposerHeader'

type Step = 'select' | 'media' | 'compose'
const query = '(max-width: 767px)'
const isMobile = () => window.matchMedia(query).matches
function subscribe(change: () => void) {
  const media = window.matchMedia(query)
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }
  media.addListener?.(change)
  return () => media.removeListener?.(change)
}

export function useMobilePostWorkflow(initial: Step, enabled: boolean) {
  const matches = useSyncExternalStore(subscribe, isMobile, () => false)
  const mobile = enabled && matches
  const [step, setStep] = useState<Step>(initial)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const pendingFocus = useRef(false)
  const [selectedMediaKey, setSelectedMediaKey] = useState<string | null>(null)
  function go(next: Step) {
    if (next === step) return
    pendingFocus.current = true
    setStep(next)
  }
  useEffect(() => {
    if (!mobile || !pendingFocus.current) return
    pendingFocus.current = false
    window.scrollTo(0, 0)
    headingRef.current?.focus({ preventScroll: true })
  }, [mobile, step])
  function focusMediaElement(target: HTMLElement) {
    target.focus({ preventScroll: true })
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  function openMedia(key: string) {
    setSelectedMediaKey(key)
    if (step !== 'media') go('media')
  }
  function focusMediaControls(key: string) {
    const form = headingRef.current?.closest('form')
    const target = Array.from(form?.querySelectorAll<HTMLElement>('[data-workflow-media-key]') || [])
      .find(item => item.dataset.workflowMediaKey === key)
    if (target) focusMediaElement(target)
  }
  return { mobile, step, go, headingRef, openMedia, selectedMediaKey, focusMediaControls }
}

export function MobilePostWorkflowHeader({ workflow, edit, hasMedia, disabled, cancelHref, onCancel, onPick, pickLabel, composeAction }: {
  workflow: ReturnType<typeof useMobilePostWorkflow>
  edit?: boolean
  hasMedia: boolean
  disabled: boolean
  cancelHref: string
  onCancel?: MouseEventHandler<HTMLAnchorElement>
  onPick: () => void
  pickLabel: string
  composeAction?: ReactNode
}) {
  if (!workflow.mobile) return null
  const { step, go, headingRef } = workflow
  const back = step === 'media' ? 'select' : step === 'select' && edit ? 'compose' :
    step === 'compose' && !edit ? (hasMedia ? 'media' : 'select') : null
  return <>
    <header className="workflow-mobile workflow-mobile-header">
      {back ? <button type="button" onClick={() => go(back)} className={composerTool} aria-label="返回上一步">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 5-7 7 7 7" /></svg>
      </button> : <Link href={cancelHref} onClick={onCancel} className={composerTool} aria-label="关闭">
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m5 5 14 14M5 19 19 5" /></svg>
      </Link>}
      <h1 ref={headingRef} tabIndex={-1} className="text-base font-bold">
        {step === 'select' ? '选择媒体' : step === 'media' ? '编辑媒体' : edit ? '编辑帖子' : '发布帖子'}
      </h1>
      <div className="justify-self-end">
        {step === 'select' && !edit ? <Link href="/drafts" className={composerTool}>草稿箱</Link>
          : step === 'compose' ? composeAction : step === 'media' || hasMedia ?
            <button type="button" className={composerTool} onClick={onPick} disabled={disabled} aria-label={pickLabel}>添加</button> : null}
      </div>
    </header>
    {step === 'select' && !hasMedia ? <section className="workflow-mobile workflow-picker">
      <button type="button" onClick={onPick} className="workflow-pick-device" disabled={disabled}>
        <svg width="104" height="88" viewBox="0 0 104 88" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="12" y="15" width="64" height="52" rx="9" transform="rotate(-12 44 41)" fill="currentColor" fillOpacity=".13" strokeOpacity=".3" />
          <rect x="26" y="23" width="64" height="52" rx="9" fill="var(--surface-elevated)" />
          <path d="m27 61 17-16 17 17 8-8 18 16" /><circle cx="70" cy="38" r="5" />
          <circle cx="85" cy="66" r="14" fill="currentColor" /><path d="M79 66h12m-6-6v12" stroke="var(--surface-elevated)" />
        </svg>
        <span className={composerSubmit}>{pickLabel}</span>
      </button>
      <p>只发文字？直接点下一步</p>
    </section> : step === 'select' && !edit ? <div className="workflow-mobile workflow-more">
      <button type="button" className={composerTool} onClick={onPick} disabled={disabled} aria-label={pickLabel}>＋ 继续添加</button>
    </div> : null}
  </>
}

type StripItem = {
  key: string
  editTargetKey?: string
  url: string
  local?: WorkflowPhoto
  video?: WorkflowVideo
  retry?: () => void
  trim?: () => void
  remove?: () => void
  moveEarlier?: () => void
  moveLater?: () => void
}

export function withWorkflowPhotos(items: StripItem[], photos: WorkflowPhoto[]): StripItem[] {
  const uploaded = new Map(photos.filter(item => item.canonicalUrl).map(item => [item.canonicalUrl, item]))
  return [...items.map(item => {
    const local = uploaded.get(item.url)
    return local ? { ...item, key: local.key, local } : item
  }), ...photos.filter(item => !item.canonicalUrl).map(local => ({key:local.key, url:local.url, local, remove:local.remove}))]
}

export function withWorkflowVideos(items: StripItem[], videos: readonly WorkflowVideo[], uploader: {current: PostComposerVideosHandle | null}): StripItem[] {
  const byId = new Map(videos.filter(item => item.id).map(item => [item.id, item]))
  const linked = new Set<WorkflowVideo>()
  const bind = (video: WorkflowVideo, original?: StripItem): StripItem => ({
    ...original, key: video.key, video, url: original?.url || '',
    remove: () => uploader.current?.videoAction(video.key, 'remove'),
    retry: video.retry ? () => uploader.current?.videoAction(video.key, 'retry') : undefined,
    trim: video.trim ? () => uploader.current?.videoAction(video.key, 'trim') : undefined,
  })
  return [...items.map(item => {
    const target = item.editTargetKey || item.key
    const video = byId.get(target.startsWith('video:') ? target.slice(6) : undefined)
    if (!video) return item
    linked.add(video)
    return bind(video, item)
  }), ...videos.filter(item => !linked.has(item)).map(item => bind(item))]
}

export function MobilePostMediaStage({ items, workflow, disabled, onAdd }: { items: StripItem[]; disabled: boolean; workflow: ReturnType<typeof useMobilePostWorkflow>; onAdd: () => void }) {
  const [editingKey, setEditingKey] = useState<string | null>(null)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [initialTool, setInitialTool] = useState<'select' | 'crop'>('select')
  const closeEditor = useCallback(() => setEditingKey(null), [])
  useEffect(() => { if (workflow.step !== 'media') setEditingKey(null) }, [workflow.step])
  if (!workflow.mobile || workflow.step !== 'media' || !items.length) return null
  const index = Math.max(0, items.findIndex(item => item.key === workflow.selectedMediaKey))
  const current = items[index]
  const editable = current.local?.file && current.local.applyEdit ? current.local : null
  const strip = <MobilePostMediaStrip items={items} compact={editingKey === current.key && Boolean(editable?.file)} showUploading={false} disabled={disabled} selectedKey={current.key}
    onMedia={key => {setEditingKey(null); workflow.openMedia(key)}} onStatus={() => {}} onAdd={onAdd}/>
  return <div className={mediaStyles.mediaWorkspace}>
    {editingKey === current.key && editable?.file ? <ImageEditor key={current.key} file={editable.file} inline initialTool={initialTool} inlineStrip={strip}
      onCancel={closeEditor} onComplete={file => { editable.applyEdit?.(file); setEditingKey(null) }} /> :
      <PostMediaPreview key={current.key + ':' + previewRevision} item={current} index={index}
        onStep={delta => { const next = items[index + delta]; if (next) workflow.openMedia(next.key) }} />}
    {editingKey === current.key && editable?.file ? null : strip}
    {current.trim && !editingKey ? <div className={mediaStyles.mediaTools}><button type="button" onClick={() => { setPreviewRevision(revision => revision + 1); current.trim?.() }} disabled={disabled}>✂ 裁剪视频</button></div> : null}
    {editable && editingKey !== current.key ? <div className={mediaStyles.mediaTools}>
      <button type="button" onClick={() => {setInitialTool('crop');setEditingKey(current.key)}} disabled={disabled}>✂ 裁剪</button>
      <button type="button" onClick={() => {setInitialTool('select');setEditingKey(current.key)}} disabled={disabled}>编辑图片</button>
    </div> : null}
  </div>
}

function PostMediaPreview({ item, index, onStep }: {
  item: StripItem; index: number; onStep: (delta: -1 | 1) => void
}) {
  const [playing, setPlaying] = useState(false)
  const swipeOrigin = useRef<{ pointer: number; x: number; y: number } | null>(null)
  const live = livePhotoIdFromMarker(item.url)
  const video = postVideoSourcesFromCover(item.url)
  const clip = live ? { poster: '/api/media/live-photo/' + live + '/cover', source: '/api/media/live-photo/' + live + '/video' }
    : item.video ? (item.video.source ? { poster: item.video.source.startsWith('blob:') ? '' : video?.poster || '', source: item.video.source } : null) : video
  const poster = clip?.poster || (item.video?.source?.startsWith('blob:') ? '' : item.url)
  return <section className="workflow-mobile workflow-media-stage" aria-label="所选媒体预览">
    <div className="workflow-media-stage-picture" data-media-kind={live || item.local?.live ? 'live' : video || item.video ? 'video' : 'photo'}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || playing || (event.target instanceof Element && event.target.closest('button'))) return
        swipeOrigin.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY }
        event.currentTarget.setPointerCapture?.(event.pointerId)
      }}
      onPointerUp={event => {
        const origin = swipeOrigin.current
        swipeOrigin.current = null
        if (!origin || origin.pointer !== event.pointerId) return
        const dx = event.clientX - origin.x
        if (Math.abs(dx) >= 48 && Math.abs(dx) >= Math.abs(event.clientY - origin.y) * 1.4) onStep(dx > 0 ? -1 : 1)
      }}
      onPointerCancel={() => { swipeOrigin.current = null }}>
      {clip && playing ? <PostVideoPlayer source={clip.source} poster={clip.poster} active startMuted /> : <>
          {poster || item.local?.localUrl ? <WorkflowMediaImage src={item.local?.localUrl || poster} fallback={poster} label={'第 ' + (index + 1) + ' 项媒体预览'} />
            : <div className={mediaStyles.videoPlaceholder} aria-hidden="true">▶</div>}
          {clip ? <button type="button" className="workflow-media-stage-play" onClick={() => setPlaying(true)}>{live ? '播放实况' : '播放视频'}</button> : null}
        </>}
    </div>
    {playing ? <div className="workflow-media-stage-actions">
      <button type="button" onClick={() => setPlaying(false)}>停止预览</button>
    </div> : null}
  </section>
}

function WorkflowMediaImage({src, fallback, label}: {src: string; fallback: string; label: string}) {
  const [failed, setFailed] = useState<string[]>([])
  const source = !failed.includes(src) ? src : !failed.includes(fallback) ? fallback : null
  if (!source) return <small className={mediaStyles.mediaUnavailable}>无法预览</small>
  // eslint-disable-next-line @next/next/no-img-element
  return <AccountMediaImage src={source} alt={label} draggable={false} onError={() => setFailed(previous => [...previous, source])} />
}

export function MobilePostMediaStrip({ items, showUploading, disabled, onMedia, onStatus, onAdd, selectedKey, compact = false }: {
  items: StripItem[]
  showUploading: boolean
  disabled: boolean
  onMedia: (key: string) => void
  onStatus: () => void
  onAdd?: () => void
  selectedKey?: string
  compact?: boolean
}) {
  if (!items.length && !showUploading && !onAdd) return null
  return <div className={"workflow-mobile workflow-media-strip " + mediaStyles.mediaStrip} data-editor-strip={compact || undefined} aria-label="已选择媒体">
    {items.map(({ key, url, local, remove, moveEarlier, moveLater, video: uploadVideo, retry }, index) => {
      const live = livePhotoIdFromMarker(url)
      const video = !!uploadVideo || url.startsWith('/api/media/post-video/')
      const original = live ? '/api/media/live-photo/' + live + '/cover' : url
      const poster = local?.localUrl || (live || video ? original : publicImageVariantUrl(url, 'thumb-sm') || url)
      const videoBadge = uploadVideo?.durationMs ? trimTimeLabel(Math.floor(uploadVideo.durationMs / 1000) * 1000) : '视频'
      return <div key={key} className="workflow-media-tile">
        <button type="button" className="workflow-media-thumb" aria-current={key===selectedKey || undefined} disabled={disabled} onClick={() => onMedia(key)} aria-label={'编辑第 ' + (index + 1) + ' 项媒体'}>
          {poster ? <WorkflowMediaImage src={poster} fallback={original} label="" /> : <div className={mediaStyles.videoPlaceholder} aria-hidden="true">▶</div>}
          {live || local?.live || video ? <span>{live || local?.live ? '实况' : videoBadge}</span> : null}
        </button>
        {uploadVideo?.status ? <small className={mediaStyles.itemStatus} title={uploadVideo.status}>{uploadVideo.status}</small>
          : local?.failed ? <small className={mediaStyles.itemStatus}>上传失败</small>
          : local && !local.canonicalUrl ? <small className={mediaStyles.itemStatus}>{local.progress == null ? '上传中' : local.progress + '%'}</small> : null}
        {retry || local?.retry ? <button type="button" className={mediaStyles.itemRetry} onClick={retry || local?.retry} disabled={disabled} aria-label={'重试第 ' + (index + 1) + ' 项媒体'}>重试</button> : null}
        {remove || moveEarlier || moveLater ? <div className="workflow-media-tile-actions">
          {moveEarlier ? <button type="button" disabled={disabled} onClick={moveEarlier} aria-label={'前移第 ' + (index + 1) + ' 项媒体'}>‹</button> : null}
          {moveLater ? <button type="button" disabled={disabled} onClick={moveLater} aria-label={'后移第 ' + (index + 1) + ' 项媒体'}>›</button> : null}
          {remove ? <button type="button" className="workflow-media-remove" disabled={disabled} onClick={remove} aria-label={'移除第 ' + (index + 1) + ' 项媒体'}>×</button> : null}
        </div> : null}
      </div>
    })}
    {showUploading ? <button type="button" onClick={onStatus} className={composerTool}>查看媒体状态</button> : null}
    {onAdd ? <button type="button" onClick={onAdd} className="workflow-add-tile" aria-label="＋添加媒体" disabled={disabled}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M5 12h14M12 5v14" /></svg>
    </button> : null}
  </div>
}

export function MobilePostActionBar({ workflow, hasMedia, disabled, onNext, children }: {
  workflow: ReturnType<typeof useMobilePostWorkflow>
  hasMedia: boolean
  disabled: boolean
  onNext: () => void
  children: ReactNode
}) {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const elem = bar.current
    const vp = window.visualViewport
    if (!workflow.mobile || !elem || !vp) return
    function adjust() {
      if (!elem || !vp) return
      elem.style.setProperty('--workflow-keyboard-inset', Math.max(0, window.innerHeight - vp.height - vp.offsetTop) + 'px')
    }
    adjust()
    vp.addEventListener('resize', adjust)
    vp.addEventListener('scroll', adjust)
    return () => { vp.removeEventListener('resize', adjust); vp.removeEventListener('scroll', adjust); elem.style.removeProperty('--workflow-keyboard-inset') }
  }, [workflow.mobile])
  if (!workflow.mobile) return null
  return <div className="workflow-mobile workflow-action-bar" ref={bar} aria-label="发帖操作">
    {workflow.step === 'compose' ? children : <button type="button" onClick={onNext} className={composerSubmit} disabled={disabled}>
      {workflow.step === 'select' && !hasMedia ? '下一步 · 写正文' : '下一步'}
    </button>}
  </div>
}