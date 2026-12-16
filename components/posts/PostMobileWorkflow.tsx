'use client'
import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEventHandler, type ReactNode } from 'react'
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
      {back ? <button type="button" onClick={() => go(back)} className={composerTool} aria-label="返回上一步">‹ 返回</button> :
        <Link href={cancelHref} onClick={onCancel} className={composerTool}>关闭</Link>}
      <h1 ref={headingRef} tabIndex={-1} className="text-base font-bold">
        {step === 'select' ? '选择媒体' : step === 'media' ? '编辑媒体' : edit ? '编辑帖子' : '发布帖子'}
      </h1>
      <div className="justify-self-end">
        {step === 'select' && !edit ? <Link href="/drafts" className={composerTool}>草稿箱</Link> : step === 'compose' ? composeAction : null}
      </div>
    </header>
    {step !== 'compose' ? <section className="workflow-mobile workflow-step-intro">
      <p className="text-xs">{step === 'select' ? '1 / 3' : '2 / 3'}</p>
      {step === 'select' && !hasMedia ? <p className="text-sm">从设备选择媒体，也可以直接写纯文字。</p> : null}
      <button type="button" onClick={onPick} className={composerSubmit} disabled={disabled}>{pickLabel}</button>
    </section> : null}
  </>
}

type StripItem = {
  key: string
  url: string
  remove?: () => void
  moveEarlier?: () => void
  moveLater?: () => void
}

export function MobilePostMediaStage({ items, workflow }: { items: StripItem[]; workflow: ReturnType<typeof useMobilePostWorkflow> }) {
  if (!workflow.mobile || workflow.step !== 'media' || !items.length) return null
  const index = Math.max(0, items.findIndex(item => item.key === workflow.selectedMediaKey))
  const current = items[index]
  return <PostMediaPreview key={current.key} item={current} index={index} total={items.length}
    onStep={delta => { const next = items[index + delta]; if (next) workflow.openMedia(next.key) }}
    onTools={() => workflow.focusMediaControls(current.key)} />
}

function PostMediaPreview({ item, index, total, onStep, onTools }: {
  item: StripItem; index: number; total: number; onStep: (delta: -1 | 1) => void; onTools: () => void
}) {
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const swipeOrigin = useRef<{ pointer: number; x: number; y: number } | null>(null)
  const live = livePhotoIdFromMarker(item.url)
  const video = postVideoSourcesFromCover(item.url)
  const clip = live ? { poster: '/api/media/live-photo/' + live + '/cover', source: '/api/media/live-photo/' + live + '/video' } : video
  const poster = clip?.poster || item.url
  return <section className="workflow-mobile workflow-media-stage" aria-label="所选媒体预览">
    <div className="workflow-media-stage-picture" data-media-kind={live ? 'live' : video ? 'video' : 'photo'}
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
      {clip && playing ? <PostVideoPlayer source={clip.source} poster={clip.poster} active startMuted /> : failed ?
        <p role="status" className="text-sm">媒体暂不可预览</p> : <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={poster} alt={'第 ' + (index + 1) + ' 项媒体预览'} draggable={false} onError={() => setFailed(true)} />
          {clip ? <button type="button" className="workflow-media-stage-play" onClick={() => setPlaying(true)}>{live ? '播放实况' : '播放视频'}</button> : null}
        </>}
    </div>
    <div className="workflow-media-stage-actions">
      <button type="button" onClick={() => onStep(-1)} disabled={index === 0} aria-label="上一项媒体">‹</button>
      <span aria-live="polite">{index + 1} / {total}</span>
      {playing ? <button type="button" onClick={() => setPlaying(false)}>停止预览</button> : null}
      <button type="button" onClick={onTools}>定位编辑</button>
      <button type="button" onClick={() => onStep(1)} disabled={index === total - 1} aria-label="下一项媒体">›</button>
    </div>
  </section>
}

export function MobilePostMediaStrip({ items, showUploading, disabled, onMedia, onStatus, onAdd }: {
  items: StripItem[]
  showUploading: boolean
  disabled: boolean
  onMedia: (key: string) => void
  onStatus: () => void
  onAdd?: () => void
}) {
  if (!items.length && !showUploading) return null
  return <div className="workflow-mobile workflow-media-strip" aria-label="已选择媒体">
    {items.map(({ key, url, remove, moveEarlier, moveLater }, index) => {
      const live = livePhotoIdFromMarker(url)
      const video = url.startsWith('/api/media/post-video/')
      const poster = live ? '/api/media/live-photo/' + live + '/cover' : video ? url : publicImageVariantUrl(url, 'thumb-sm') || url
      return <div key={key} className="workflow-media-tile">
        <button type="button" className="workflow-media-thumb" disabled={disabled} onClick={() => onMedia(key)} aria-label={'编辑第 ' + (index + 1) + ' 项媒体'}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img alt="" src={poster} loading="lazy" onError={event => { event.currentTarget.style.visibility = 'hidden' }} />
          {live || video ? <span aria-hidden="true">{live ? '实况' : '视频'}</span> : null}
        </button>
        {remove || moveEarlier || moveLater ? <div className="workflow-media-tile-actions">
          {moveEarlier ? <button type="button" disabled={disabled} onClick={moveEarlier} aria-label={'前移第 ' + (index + 1) + ' 项媒体'}>‹</button> : null}
          {moveLater ? <button type="button" disabled={disabled} onClick={moveLater} aria-label={'后移第 ' + (index + 1) + ' 项媒体'}>›</button> : null}
          {remove ? <button type="button" disabled={disabled} onClick={remove} aria-label={'移除第 ' + (index + 1) + ' 项媒体'}>×</button> : null}
        </div> : null}
      </div>
    })}
    {showUploading ? <button type="button" onClick={onStatus} className={composerTool}>查看媒体状态</button> : null}
    {onAdd ? <button type="button" onClick={onAdd} className={composerTool} disabled={disabled}>＋添加媒体</button> : null}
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