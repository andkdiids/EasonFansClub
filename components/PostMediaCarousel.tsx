'use client'

import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { PostVideoPlayer } from '@/components/posts/PostVideoPlayer'
import { postVideoSourcesFromCover } from '@/lib/web-post-video-references'
import { ImageViewer } from '@/components/ImageViewer'
import { LivePhotoAutoplayProvider } from '@/components/live-photo/LivePhotoAutoplayProvider'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { mediaAspectRatio, mediaAspectStyle, mediaPlaceholderStyle, type MediaSize } from '@/lib/media-aspect'

const CONTROL_HIDE_DELAY_MS = 2_200
const SWIPE_ACTIVATION_THRESHOLD_PX = 12
const SWIPE_COMMIT_THRESHOLD_PX = 48

/**
 * Post detail only: every picture gets a full ten seconds when the
 * full-screen viewer is closed. Full-screen reading is manual.
 */
export const POST_DETAIL_CAROUSEL_INTERVAL_MS = 10_000

/** Below this share of the viewport the media block counts as "left the screen". */
const CAROUSEL_VISIBLE_RATIO = 0.15

export type PostMediaCarouselItem = {
  id: string
  url: string
  broken?: boolean
  mediaType?: string
  videoUrl?: string | null
  /** Stored cover size; the box ratio prefers a live measurement when present. */
  width?: number | null
  height?: number | null
}

type DragState = {
  pointerId: number
  startX: number
  startY: number
  startScrollLeft: number
  horizontal: boolean
  moved: boolean
}

function MediaFallback({ position }: Readonly<{ position: number }>) {
  return (
    <div className="post-media-carousel-fallback" role="img" aria-label={`第 ${position} 张图片加载失败`}>
      <span>图片加载失败</span>
      <small>仍可继续浏览下一张</small>
    </div>
  )
}

export function PostMediaCarousel({
  items,
  autoPlayLivePhoto = true,
  showPlaybackDiagnostics = false,
}: Readonly<{
  items: PostMediaCarouselItem[]
  /** Post detail: each clip plays once per visit, muted, in reading order. */
  autoPlayLivePhoto?: boolean
  /** Admin-only playback report entry. */
  showPlaybackDiagnostics?: boolean
}>) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [controlsVisible, setControlsVisible] = useState(items.length > 1)
  const [failedImageIds, setFailedImageIds] = useState<Set<string>>(() => new Set())
  const [isViewerOpen, setIsViewerOpen] = useState(false)
  const [isPageVisible, setIsPageVisible] = useState(true)
  /** The media block scrolled out of the viewport: auto-advance must wait. */
  const [isCarouselVisible, setIsCarouselVisible] = useState(true)
  /** A finger/mouse is on the picture: never advance under the reader's hand. */
  const [isDragging, setIsDragging] = useState(false)
  /** A Live Photo is playing: switching pictures would cut it off. */
  const [livePlayingId, setLivePlayingId] = useState<string | null>(null)
  /** Natural size of each still, as reported by the browser after decode. */
  const [measuredSizes, setMeasuredSizes] = useState<Record<string, MediaSize>>({})
  const viewportRef = useRef<HTMLDivElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const hideControlsTimerRef = useRef<number | null>(null)
  const scrollFrameRef = useRef<number | null>(null)
  const pageAutoPlayTimeoutRef = useRef<number | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const suppressClickRef = useRef(false)
  const activeIndexRef = useRef(0)
  const viewerOpenRef = useRef(false)
  const viewerItemIdRef = useRef<string | null>(null)
  const viewerOpenerIdRef = useRef<string | null>(null)
  const itemsKey = items.map((item) => `${item.id}:${item.url}:${item.videoUrl || ''}:${item.broken ? 'broken' : 'ok'}`).join('|')
  const activeIsVideo = Boolean(items[currentIndex] && postVideoSourcesFromCover(items[currentIndex].url))
  const viewerGallery = items
    .filter((item) => !item.broken && !postVideoSourcesFromCover(item.url))
    .map((item, index) => ({
      id: item.id,
      src: item.url,
      previewSrc: publicImageVariantUrl(item.url, item.id === items[currentIndex]?.id ? 'large' : 'card') || item.url,
      alt: `帖子图片 ${index + 1}`,
      videoUrl: item.videoUrl,
    }))

  const clearHideControlsTimer = useCallback(() => {
    if (hideControlsTimerRef.current !== null) {
      window.clearTimeout(hideControlsTimerRef.current)
      hideControlsTimerRef.current = null
    }
  }, [])

  const clearPageAutoPlayTimeout = useCallback(() => {
    if (pageAutoPlayTimeoutRef.current !== null) {
      window.clearTimeout(pageAutoPlayTimeoutRef.current)
      pageAutoPlayTimeoutRef.current = null
    }
  }, [])

  const showControls = useCallback(() => {
    if (items.length <= 1) return
    setControlsVisible(true)
    clearHideControlsTimer()
    hideControlsTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false)
      hideControlsTimerRef.current = null
    }, CONTROL_HIDE_DELAY_MS)
  }, [clearHideControlsTimer, items.length])

  const updateCurrentIndex = useCallback(() => {
    const viewport = viewportRef.current
    if (!viewport || !viewport.clientWidth || items.length <= 1 || dragRef.current?.horizontal) return
    const nextIndex = Math.min(items.length - 1, Math.max(0, Math.round(viewport.scrollLeft / viewport.clientWidth)))
    activeIndexRef.current = nextIndex
    setCurrentIndex((current) => current === nextIndex ? current : nextIndex)
  }, [items.length])

  useEffect(() => {
    activeIndexRef.current = 0
    viewerOpenRef.current = false
    viewerItemIdRef.current = null
    viewerOpenerIdRef.current = null
    setIsViewerOpen(false)
    setCurrentIndex(0)
    setFailedImageIds(new Set())
    setMeasuredSizes({})
    viewportRef.current?.scrollTo({ left: 0, behavior: 'auto' })
  }, [itemsKey])

  useEffect(() => {
    const syncVisibility = () => setIsPageVisible(document.visibilityState === 'visible')
    syncVisibility()
    document.addEventListener('visibilitychange', syncVisibility)
    return () => document.removeEventListener('visibilitychange', syncVisibility)
  }, [])

  // Leaving the viewport pauses the ten-second clock; coming back restarts a
  // full interval instead of resuming a stale remainder.
  useEffect(() => {
    const element = rootRef.current
    if (!element || items.length <= 1 || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1]
      if (entry) setIsCarouselVisible(entry.isIntersecting && entry.intersectionRatio >= CAROUSEL_VISIBLE_RATIO)
    }, { threshold: [0, CAROUSEL_VISIBLE_RATIO] })
    observer.observe(element)
    return () => observer.disconnect()
  }, [items.length, itemsKey])

  useEffect(() => {
    if (items.length <= 1) return undefined
    showControls()
    return () => clearHideControlsTimer()
  }, [clearHideControlsTimer, items.length, itemsKey, showControls])

  useEffect(() => () => {
    clearHideControlsTimer()
    clearPageAutoPlayTimeout()
    if (scrollFrameRef.current !== null) window.cancelAnimationFrame(scrollFrameRef.current)
  }, [clearHideControlsTimer, clearPageAutoPlayTimeout])

  const handleScroll = useCallback(() => {
    showControls()
    if (scrollFrameRef.current !== null) return
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null
      updateCurrentIndex()
    })
  }, [showControls, updateCurrentIndex])

  const scrollToIndex = useCallback((nextIndex: number, event?: ReactMouseEvent<HTMLButtonElement>) => {
    event?.preventDefault()
    event?.stopPropagation()
    const safeIndex = Math.min(items.length - 1, Math.max(0, nextIndex))
    const viewport = viewportRef.current
    if (safeIndex === activeIndexRef.current && !viewport?.scrollLeft) {
      showControls()
      return
    }
    showControls()
    activeIndexRef.current = safeIndex
    setCurrentIndex(safeIndex)
    if (viewport) viewport.scrollTo({ left: safeIndex * viewport.clientWidth, behavior: 'smooth' })
  }, [items.length, showControls])

  useEffect(() => {
    clearPageAutoPlayTimeout()
    // One picture: no timer at all. Every pause source below returns the same
    // cleanup, so two clocks can never run side by side.
    if (items.length <= 1 || isViewerOpen || !isPageVisible || !isCarouselVisible || isDragging) return clearPageAutoPlayTimeout
    // A clip that is on screen must not be cut off by a slide change; its
    // `ended` handler clears this flag and starts a fresh full interval.
    if (livePlayingId || activeIsVideo) return clearPageAutoPlayTimeout
    pageAutoPlayTimeoutRef.current = window.setTimeout(() => {
      pageAutoPlayTimeoutRef.current = null
      if (viewerOpenRef.current || document.visibilityState !== 'visible') return
      const nextIndex = (activeIndexRef.current + 1) % items.length
      scrollToIndex(nextIndex)
    }, POST_DETAIL_CAROUSEL_INTERVAL_MS)
    return clearPageAutoPlayTimeout
  }, [activeIsVideo, clearPageAutoPlayTimeout, currentIndex, isCarouselVisible, isDragging, isPageVisible, isViewerOpen, items.length, itemsKey, livePlayingId, scrollToIndex])

  const handleViewerIndexChange = useCallback((_viewerIndex: number, itemId?: string) => {
    viewerItemIdRef.current = itemId || null
  }, [])

  const handleViewerOpenChange = useCallback((open: boolean, openerId: string) => {
    viewerOpenRef.current = open
    if (open) {
      viewerOpenerIdRef.current = openerId
      clearPageAutoPlayTimeout()
      setIsViewerOpen(true)
      return
    }

    const nextIndex = viewerItemIdRef.current
      ? items.findIndex((item) => item.id === viewerItemIdRef.current)
      : -1
    if (nextIndex >= 0) {
      activeIndexRef.current = nextIndex
      setCurrentIndex(nextIndex)
      const viewport = viewportRef.current
      if (viewport) viewport.scrollTo({ left: nextIndex * viewport.clientWidth, behavior: 'auto' })
    }
    viewerOpenerIdRef.current = null
    setIsViewerOpen(false)
  }, [clearPageAutoPlayTimeout, items])

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (viewerOpenRef.current || !event.currentTarget.contains(event.target as Node)) return
    if ((event.target as Element).closest('[data-post-video-player]')) return
    if (items.length <= 1 || (event.pointerType === 'mouse' && event.button !== 0)) return
    showControls()
    suppressClickRef.current = false
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: event.currentTarget.scrollLeft,
      horizontal: false,
      moved: false,
    }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (viewerOpenRef.current || !event.currentTarget.contains(event.target as Node)) return
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const deltaX = event.clientX - drag.startX
    const deltaY = event.clientY - drag.startY
    if (!drag.horizontal) {
      const absDeltaX = Math.abs(deltaX)
      const absDeltaY = Math.abs(deltaY)
      if (absDeltaX < SWIPE_ACTIVATION_THRESHOLD_PX && absDeltaY < SWIPE_ACTIVATION_THRESHOLD_PX) return
      if (absDeltaX <= absDeltaY) {
        dragRef.current = null
        return
      }
      drag.horizontal = true
      setIsDragging(true)
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    event.preventDefault()
    drag.moved = true
    suppressClickRef.current = true
    event.currentTarget.scrollLeft = drag.startScrollLeft - deltaX
    showControls()
  }

  function finishPointerDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (viewerOpenRef.current || !event.currentTarget.contains(event.target as Node)) return
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const deltaX = event.clientX - drag.startX
    const targetIndex = drag.horizontal && Math.abs(deltaX) >= SWIPE_COMMIT_THRESHOLD_PX
      ? activeIndexRef.current + (deltaX < 0 ? 1 : -1)
      : activeIndexRef.current
    if (drag.horizontal && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    dragRef.current = null
    if (drag.horizontal) {
      setIsDragging(false)
      scrollToIndex(targetIndex)
    }
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (viewerOpenRef.current || !event.currentTarget.contains(event.target as Node)) return
    const drag = dragRef.current
    const wasHorizontal = drag?.pointerId === event.pointerId && drag.horizontal
    if (drag?.pointerId === event.pointerId && event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    dragRef.current = null
    suppressClickRef.current = false
    if (wasHorizontal) {
      setIsDragging(false)
      scrollToIndex(activeIndexRef.current)
    }
  }

  function handleClickCapture(event: React.MouseEvent<HTMLDivElement>) {
    if (viewerOpenRef.current || !event.currentTarget.contains(event.target as Node)) return
    showControls()
    if (!suppressClickRef.current) return
    event.preventDefault()
    event.stopPropagation()
    suppressClickRef.current = false
  }

  function markImageFailed(id: string) {
    setFailedImageIds((current) => {
      if (current.has(id)) return current
      const next = new Set(current)
      next.add(id)
      return next
    })
    showControls()
  }

  const handleMediaLoad = useCallback((id: string, size: MediaSize) => {
    if (!size.width || !size.height) return
    setMeasuredSizes((current) => {
      const previous = current[id]
      if (previous && previous.width === size.width && previous.height === size.height) return current
      return { ...current, [id]: size }
    })
  }, [])

  if (!items.length) return null

  const isMultiImage = items.length > 1
  // The picture lays itself out from its own intrinsic ratio (`width:100%`,
  // `height:auto`), so it is full width from the very first paint and can never
  // be letterboxed left/right. Only a *measured* size is allowed to pin the box,
  // and at that point the box and the picture agree exactly. Stored metadata is
  // used for one thing only: reserving a same-width placeholder height.
  const activeItem = items[currentIndex] ?? items[0]
  const activeAspect = mediaAspectRatio(measuredSizes[activeItem.id]?.width, measuredSizes[activeItem.id]?.height)
  const placeholderAspect = mediaAspectRatio(activeItem.width, activeItem.height)
  const sizing = activeAspect ? 'ratio' : 'natural'
  const frameStyle = activeAspect ? mediaAspectStyle(activeAspect) : mediaPlaceholderStyle(placeholderAspect)
  const controlsClassName = `post-media-carousel-controls${controlsVisible ? ' is-visible' : ''}`
  const counterClassName = `post-media-carousel-counter${controlsVisible ? ' is-visible' : ''}`

  return (
    <LivePhotoAutoplayProvider enabled={autoPlayLivePhoto && !isViewerOpen} onActiveChange={setLivePlayingId}>
    <div
      ref={rootRef}
      className={`post-media-carousel${isMultiImage ? ' post-media-carousel-multiple' : ' post-media-carousel-single'}`}
      data-media-sizing={sizing}
      data-live-playing={livePlayingId ? 'true' : 'false'}
      style={frameStyle}
      role={isMultiImage ? 'region' : undefined}
      aria-roledescription={isMultiImage ? 'carousel' : undefined}
      aria-label={isMultiImage ? `帖子图片，共 ${items.length} 张` : undefined}
      onMouseEnter={isMultiImage ? showControls : undefined}
    >
      <div
        ref={viewportRef}
        className="post-media-carousel-viewport"
        onScroll={isMultiImage ? handleScroll : undefined}
        onPointerDown={isMultiImage ? handlePointerDown : undefined}
        onPointerMove={isMultiImage ? handlePointerMove : undefined}
        onPointerUp={isMultiImage ? finishPointerDrag : undefined}
        onPointerCancel={isMultiImage ? handlePointerCancel : undefined}
        onClickCapture={isMultiImage ? handleClickCapture : undefined}
        onWheel={isMultiImage ? showControls : undefined}
      >
        <div className="post-media-carousel-track">
          {items.map((item, index) => {
            const postVideo = postVideoSourcesFromCover(item.url)
            const failed = item.broken || (failedImageIds.has(item.id) && viewerOpenerIdRef.current !== item.id)
            const previewSrc = publicImageVariantUrl(item.url, index === currentIndex ? 'large' : 'card') || item.url
            return (
              <div key={item.id} className="post-media-carousel-slide" aria-hidden={isMultiImage && index !== currentIndex}>
                {postVideo ? (
                  <PostVideoPlayer source={postVideo.source} poster={postVideo.poster}
                    active={index === currentIndex && isPageVisible && isCarouselVisible && !isViewerOpen} />
                ) : failed ? (
                  <MediaFallback position={index + 1} />
                ) : (
                  <ImageViewer
                    src={item.url}
                    previewSrc={previewSrc}
                    alt={`帖子图片 ${index + 1}`}
                    videoUrl={item.videoUrl}
                    mediaId={item.id}
                    autoPlayLivePhoto={autoPlayLivePhoto}
                    showPlaybackDiagnostics={showPlaybackDiagnostics}
                    gallery={viewerGallery}
                    initialIndex={viewerGallery.findIndex((viewerItem) => viewerItem.id === item.id)}
                    autoPlay={false}
                    pauseInlineLivePhoto={isViewerOpen}
                    loading={index <= currentIndex + 1 ? 'eager' : 'lazy'}
                    fetchPriority={index === currentIndex ? 'high' : 'low'}
                    onError={() => markImageFailed(item.id)}
                    onMediaLoad={(size) => handleMediaLoad(item.id, size)}
                    onOpenChange={(open) => handleViewerOpenChange(open, item.id)}
                    onIndexChange={handleViewerIndexChange}
                    buttonClassName="post-media-carousel-image-button"
                    imageClassName="post-media-carousel-image"
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>
      {isMultiImage ? (
        <span className={counterClassName} aria-live="polite" aria-hidden={!controlsVisible}>
          {currentIndex + 1}/{items.length}
        </span>
      ) : null}
      {isMultiImage ? (
        <div className={controlsClassName} aria-hidden={!controlsVisible}>
          {currentIndex > 0 ? (
            <button
              type="button"
              className="post-media-carousel-arrow post-media-carousel-arrow-previous"
              onClick={(event) => scrollToIndex(currentIndex - 1, event)}
              aria-label="上一张图片"
              tabIndex={controlsVisible ? 0 : -1}
            >
              ‹
            </button>
          ) : null}
          {currentIndex < items.length - 1 ? (
            <button
              type="button"
              className="post-media-carousel-arrow post-media-carousel-arrow-next"
              onClick={(event) => scrollToIndex(currentIndex + 1, event)}
              aria-label="下一张图片"
              tabIndex={controlsVisible ? 0 : -1}
            >
              ›
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
    </LivePhotoAutoplayProvider>
  )
}
