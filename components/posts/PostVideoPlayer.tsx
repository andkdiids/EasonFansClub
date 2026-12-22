'use client'

import { AccountMediaVideo } from '@/components/WebAccountMedia'
import { useEffect, useRef, useState } from 'react'

let playing: HTMLVideoElement | null = null

export function PostVideoPlayer({ source, poster, active, reportSize, startMuted = false }: {
  source: string; poster: string; active: boolean; startMuted?: boolean; reportSize?: (size: {width: number; height: number}) => void
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const player = ref.current
    function pause() {
      player?.pause()
      if (playing === player) playing = null
    }
    function onVisibility() {
      if (document.visibilityState === 'hidden') pause()
    }
    if (!active) { pause(); return }
    document.addEventListener('visibilitychange', onVisibility)
    const retire = () => {pause();player?.removeAttribute('src');player?.load()}
    window.addEventListener('ecfc:account-view-invalidated',retire)
    window.addEventListener('pagehide', pause)
    return () => {
      window.removeEventListener('ecfc:account-view-invalidated',retire)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', pause)
      pause()
    }
  }, [active, source])

  return <div className="relative grid w-full place-items-center bg-black" data-post-video-player="">
    <AccountMediaVideo ref={ref} controls={active} playsInline preload="none" muted={startMuted} autoPlay={active && startMuted} poster={poster} src={active ? source : undefined}
      className="block h-auto max-h-[75dvh] w-full object-contain" aria-label="帖子视频"
      onLoadedMetadata={event => {
        const media = event.currentTarget
        if (media.videoWidth && media.videoHeight) reportSize?.({width: media.videoWidth, height: media.videoHeight})
      }}
      onPlay={event => {
        const video = event.currentTarget
        if (!active || document.visibilityState === 'hidden') { video.pause(); return }
        if (playing && playing !== video) playing.pause()
        playing = video
      }}
      onPause={event => { if (playing === event.currentTarget) playing = null }}
      onError={() => { if (active) setFailed(true) }} />
    {active && failed && <button type="button" className="absolute rounded-md bg-black/80 px-3 py-1.5 text-white"
      onClick={() => {
        const player = ref.current
        if (!player) return
        setFailed(false)
        player.load()
        void player.play().catch(() => setFailed(true))
      }}>重试播放</button>}
  </div>
}
