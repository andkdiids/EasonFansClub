export type VideoTimelineFrame = Readonly<{timeMs: number; src: string}>

export async function sampleLocalVideoTimeline(source: string, durationMs: number, signal: AbortSignal): Promise<VideoTimelineFrame[]> {
  // Only sample the user's selected local file, never download a remote video for editing previews.
  if (!source.startsWith('blob:') || !Number.isFinite(durationMs) || durationMs < 1 || signal.aborted) return []
  const media = document.createElement('video')
  media.preload = 'auto'
  media.muted = true
  media.playsInline = true
  const canvas = document.createElement('canvas')
  canvas.width = 96
  canvas.height = 88
  const context = canvas.getContext('2d')
  if (!context) return []
  function waitFor(event: 'loadeddata' | 'seeked', run: () => void, timeoutMs: number) {
    return new Promise<void>((resolve,reject) => {
      function done() { remove(); resolve() }
      function failed() { remove(); reject(new Error('video_frame_unavailable')) }
      const timer = window.setTimeout(failed, timeoutMs)
      function remove() {
        window.clearTimeout(timer)
        media.removeEventListener(event, done)
        media.removeEventListener('error', failed)
        signal.removeEventListener('abort', failed)
      }
      if (signal.aborted) { failed(); return }
      media.addEventListener(event, done, {once: true})
      media.addEventListener('error', failed, {once: true})
      signal.addEventListener('abort', failed, {once: true})
      try { run() } catch { failed() }
    })
  }
  const count = Math.max(4, Math.min(12, Math.ceil(durationMs / 7000)))
  const frames: VideoTimelineFrame[] = []
  try {
    await waitFor('loadeddata', () => { media.src = source }, 3500)
    if (!media.videoWidth || !media.videoHeight) return []
    const factor = Math.max(canvas.width / media.videoWidth, canvas.height / media.videoHeight)
    const width = media.videoWidth * factor
    const height = media.videoHeight * factor
    for (let i = 0; i < count && !signal.aborted; i++) {
      const timeMs = Math.floor(durationMs * (i + 0.5) / count)
      const seconds = Math.min(timeMs / 1000, Math.max(0, media.duration - 0.025))
      if (Math.abs(seconds - media.currentTime) > 0.001) {
        await waitFor('seeked', () => { media.currentTime = seconds }, 800)
      }
      if (signal.aborted || media.readyState < 2) break
      context.drawImage(media, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height)
      frames.push({timeMs, src: canvas.toDataURL('image/jpeg', 0.72)})
    }
    return frames
  } catch {
    return signal.aborted ? [] : frames
  } finally {
    media.pause()
    media.removeAttribute('src')
    media.load()
  }
}
