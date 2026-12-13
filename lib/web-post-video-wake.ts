import { constants, watch } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'

function wakePath() {
  const path = process.env.WEB_POST_VIDEO_WAKE_FILE?.trim()
  return path && isAbsolute(path) ? path : null
}

// An optional same-host hint, never the source of truth. The durable queue is
// polled at a bounded idle interval after a missed signal or process restart.
export async function signalWebPostVideoWork() {
  const path = wakePath()
  if (!path) return
  try {
    const handle = await open(path, constants.O_WRONLY | constants.O_CREAT | (constants.O_NOFOLLOW || 0), 0o600)
    try {
      const now = new Date()
      await handle.utimes(now, now)
    } finally {
      await handle.close()
    }
  } catch {
    // A failed hint never invalidates a successfully queued upload.
  }
}

export function watchWebPostVideoWork(wake: () => void) {
  const path = wakePath()
  if (!path) return () => {}
  try {
    const watcher = watch(dirname(path), {persistent: false}, (_event, name) => {
      if (name === basename(path) || name === null) wake()
    })
    watcher.on('error', () => watcher.close())
    return () => watcher.close()
  } catch {
    return () => {}
  }
}

export function createWebPostVideoLoop(
  step: () => Promise<'busy' | 'idle'>,
  {idleMs = 15_000, busyMs = 100}: {idleMs?: number; busyMs?: number} = {},
) {
  let stopped = false
  let pendingWake = false
  let current: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null

  function schedule(ms: number) {
    if (stopped || current) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      pendingWake = false
      current = Promise.resolve().then(step).catch(() => 'idle' as const).then(state => {
        current = null
        schedule(pendingWake || state === 'busy' ? busyMs : idleMs)
      })
    }, ms)
  }

  return {
    wake() {
      if (stopped || pendingWake) return
      pendingWake = true
      if (!current) schedule(busyMs)
    },
    async stop() {
      stopped = true
      if (timer) clearTimeout(timer)
      timer = null
      await current
    },
  }
}
