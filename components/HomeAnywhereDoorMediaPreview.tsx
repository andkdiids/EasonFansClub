'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import type { SocialPostMediaView } from '@/lib/social-posts'
import { buildHomeAnywhereDoorMediaPreview } from '@/lib/home-anywhere-door-preview'

type EnlargedImage = { url: string; label: string; trigger: HTMLButtonElement }

function releaseVideo(video: HTMLVideoElement) {
  video.pause()
  video.hidden = true
  video.removeAttribute('src')
  video.load()
}

function HomeAnywhereDoorMediaTile({ media, label, single, active, start, enlarge }: Readonly<{
  media: SocialPostMediaView
  label: string
  single: boolean
  active: boolean
  start: (id: string, video: HTMLVideoElement, url: string) => void
  enlarge: (image: EnlargedImage) => void
}>) {
  const [failed, setFailed] = useState(false)
  const [useOriginal, setUseOriginal] = useState(false)
  const [videoFailed, setVideoFailed] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const isVideo = media.type === 'VIDEO'
  const imageUrl = isVideo ? media.thumbnailUrl : (useOriginal ? media.url : media.thumbnailUrl || media.url)
  const layout = !single ? 'aspect-square' : isVideo ? 'aspect-video' : ''
  const dimensions = single && !isVideo && media.width && media.height
    ? { width: media.width, height: media.height }
    : undefined

  return (
    <div data-home-media-type={media.type} data-home-media-single={single ? 'true' : 'false'}
      className={`home-anywhere-door-media-tile relative min-w-0 overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800 ${layout}`}>
      {isVideo ? <>
        {/* No source or video request before the user presses play. */}
        <video ref={video} hidden={!active || videoFailed} muted playsInline controls preload="none"
          aria-label={label} className="h-full w-full bg-black object-contain" onError={() => {
            if (video.current?.hasAttribute('src')) setVideoFailed(true)
          }} />
        {!active || videoFailed ? <button type="button" aria-label={(videoFailed ? '重试播放 ' : '播放 ') + label}
          className="absolute inset-0 h-full w-full" onClick={() => {
            if (!video.current) return
            setVideoFailed(false)
            start(media.id, video.current, media.url)
          }}>
          {imageUrl && !failed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-contain" onError={() => setFailed(true)} />
          ) : null}
          <span className="absolute inset-0 grid place-items-center">
            <span className="grid size-10 place-items-center rounded-full bg-black/70 text-base text-white" aria-hidden="true">▶</span>
          </span>
          {videoFailed ? <span role="status" className="absolute inset-x-0 bottom-0 bg-black/70 px-2 py-1 text-xs text-white">视频暂时无法播放，点击重试</span> : null}
        </button> : null}
      </> : failed ? (
        <span className="grid min-h-12 place-items-center px-2 py-2 text-center text-xs text-slate-500 dark:text-slate-300">媒体预览暂不可用</span>
      ) : (
        <button type="button" className={single ? 'block w-full' : 'absolute inset-0 h-full w-full'}
          aria-label={`放大 ${label}`} aria-haspopup="dialog"
          onClick={event => enlarge({ url: media.url, label, trigger: event.currentTarget })}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl || media.url} {...dimensions} alt={label} loading="lazy" decoding="async"
            className={single ? 'block h-auto w-full' : 'h-full w-full object-contain'}
            onError={() => imageUrl !== media.url ? setUseOriginal(true) : setFailed(true)} />
        </button>
      )}
    </div>
  )
}

export function HomeAnywhereDoorMediaPreview({ media, mediaCount, title, href }: Readonly<{
  media: readonly SocialPostMediaView[]
  mediaCount: number
  title: string
  href: string
}>) {
  const { items, overflowCount } = buildHomeAnywhereDoorMediaPreview(media, mediaCount)
  const [active, setActive] = useState<string | null>(null)
  const [image, setImage] = useState<EnlargedImage | null>(null)
  const [imageFailed, setImageFailed] = useState(false)
  const playback = useRef<HTMLVideoElement | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    function stop() {
      if (playback.current) releaseVideo(playback.current)
      playback.current = null
    }
    function leavePage() {
      stop()
      setActive(null)
    }
    function onVisibilityChange() {
      if (document.hidden) playback.current?.pause()
    }
    window.addEventListener('pagehide', leavePage)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', leavePage)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      stop()
    }
  }, [])

  useEffect(() => {
    const node = dialog.current
    if (image && node && !node.open) {
      if (typeof node.showModal === 'function') node.showModal()
      else node.setAttribute('open', '')
    }
  }, [image])

  function start(id: string, element: HTMLVideoElement, url: string) {
    if (playback.current) releaseVideo(playback.current)
    playback.current = element
    element.hidden = false
    element.muted = true
    element.src = url
    // Keep the native play request within the user gesture for iOS/WebViews.
    // On browsers that decline inline play, the revealed native controls still work.
    void element.play()?.catch(() => {})
    setActive(id)
  }

  function closeImage() {
    if (dialog.current?.open) dialog.current.close?.()
    setImage(null)
    trigger.current?.focus()
    trigger.current = null
  }

  if (!items.length) return null

  return (
    <>
      <div className={`grid w-full self-stretch ${items.length === 1 ? 'grid-cols-1' : 'grid-cols-2'} gap-1.5`} aria-label={`动态媒体预览，共 ${mediaCount} 项`}>
        {items.map((item, index) => (
          <HomeAnywhereDoorMediaTile key={item.id + ':' + item.url + ':' + item.thumbnailUrl}
            media={item} label={`${item.type === 'VIDEO' ? '视频' : '图片'} ${index + 1}`}
            single={items.length === 1} active={active === item.id} start={start}
            enlarge={preview => {
              playback.current?.pause()
              trigger.current = preview.trigger
              setImageFailed(false)
              setImage(preview)
            }} />
        ))}
      </div>
      {overflowCount > 0 ? <Link href={href} className="justify-self-start text-xs font-semibold" aria-label={`还有 ${overflowCount} 项媒体`}>查看其余 {overflowCount} 项媒体</Link> : null}
      {image ? (
        <dialog ref={dialog} className="fixed inset-0 m-auto max-h-[92dvh] max-w-[94vw] overflow-auto rounded-lg bg-black p-2 text-white backdrop:bg-black/80"
          aria-label={`${title} · ${image.label}大图`} onClose={closeImage}
          onClick={event => { if (event.currentTarget === event.target) closeImage() }}>
          <button type="button" className="absolute right-2 top-2 grid size-11 place-items-center rounded-full bg-black/75 text-xl text-white"
            aria-label="关闭大图" onClick={closeImage}>×</button>
          {!imageFailed ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image.url} alt={image.label} decoding="async" className="block max-h-[86dvh] max-w-full object-contain" onError={() => setImageFailed(true)} />
          ) : <p role="status" className="my-8 px-9 text-sm">原图暂时无法加载</p>}
        </dialog>
      ) : null}
    </>
  )
}
