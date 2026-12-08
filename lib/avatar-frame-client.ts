'use client'

import type { AvatarFramePublicInfo } from '@/lib/avatar-frame'

type CacheEntry = AvatarFramePublicInfo | null
const cache = new Map<number, { frame: CacheEntry; checkedAt: number }>()
const subscribers = new Map<number, Set<() => void>>()
const pending = new Set<number>()
const loading = new Set<number>()
const revisions = new Map<number, number>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
let refreshTimer: ReturnType<typeof setInterval> | null = null
let inFlight = false
let channel: BroadcastChannel | undefined
const REVALIDATE_MS = 30000
const BATCH_SIZE = 120

export function getCachedAvatarFrame(uid: number) {
  return cache.get(uid)?.frame
}

function emit(uid: number) {
  subscribers.get(uid)?.forEach(listener => listener())
}

function commit(uid: number, frame: CacheEntry) {
  cache.delete(uid)
  cache.set(uid, { frame, checkedAt: Date.now() })
  if (cache.size > 1000) {
    for (const key of cache.keys()) {
      if (!subscribers.has(key) && !loading.has(key)) cache.delete(key)
      if (cache.size <= 1000) break
    }
  }
  emit(uid)
}

function schedule() {
  if (flushTimer !== null || inFlight) return
  flushTimer = setTimeout(() => { void flush() }, 16)
}

function queue(uid: number) {
  pending.add(uid)
  schedule()
}

function refreshVisible(minAge = 0) {
  for (const uid of subscribers.keys()) {
    if (!loading.has(uid) && Date.now() - (cache.get(uid)?.checkedAt ?? 0) >= minAge) queue(uid)
  }
}

function bumpRevision(uid: number) {
  if (loading.has(uid)) revisions.set(uid, (revisions.get(uid) ?? 0) + 1)
}

function getChannel() {
  if (!channel && typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      channel = new BroadcastChannel('ecfc-avatar-frame-v1')
      channel.onmessage = ({ data }) => {
        const uid = data?.uid
        if (!Number.isSafeInteger(uid) || uid <= 0) return
        bumpRevision(uid)
        if (subscribers.has(uid)) queue(uid)
        else cache.delete(uid)
      }
    } catch { /* periodic revalidation remains available */ }
  }
  return channel
}

export function applyConfirmedAvatarFrame(uid: number, frame: CacheEntry) {
  if (!Number.isSafeInteger(uid) || uid <= 0 || frame === undefined) return
  bumpRevision(uid)
  pending.delete(uid)
  commit(uid, frame)
  getChannel()?.postMessage({ uid })
}

export function subscribeAvatarFrameCache(uid: number, listener: () => void) {
  const listeners = subscribers.get(uid) ?? new Set<() => void>()
  listeners.add(listener)
  subscribers.set(uid, listeners)
  if (!loading.has(uid) && Date.now() - (cache.get(uid)?.checkedAt ?? 0) >= REVALIDATE_MS) queue(uid)
  getChannel()
  refreshTimer ??= setInterval(() => {
    if (document.visibilityState !== 'hidden') refreshVisible(REVALIDATE_MS)
  }, REVALIDATE_MS)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      subscribers.delete(uid)
      pending.delete(uid)
    }
    if (!subscribers.size && refreshTimer !== null) {
      clearInterval(refreshTimer)
      refreshTimer = null
    }
  }
}

async function flush() {
  flushTimer = null
  if (inFlight || !pending.size) return
  const uids = [...pending].slice(0, BATCH_SIZE)
  for (const uid of uids) {
    pending.delete(uid)
    loading.add(uid)
  }
  inFlight = true
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch(`/api/avatar-frames/equipped?uids=${uids.join(',')}`, { cache: 'no-store', signal: controller.signal })
    if (!response.ok) return
    const payload = await response.json() as { frames?: Record<string, AvatarFramePublicInfo> }
    if (!payload.frames || typeof payload.frames !== 'object') return
    for (const uid of uids) {
      if (!revisions.has(uid)) commit(uid, payload.frames[String(uid)] || null)
    }
  } catch {
    // Keep the last confirmed result during a network failure.
  } finally {
    clearTimeout(timeout)
    for (const uid of uids) {
      loading.delete(uid)
      revisions.delete(uid)
    }
    inFlight = false
    if (pending.size) schedule()
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('focus', () => refreshVisible(1000))
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refreshVisible(1000)
  })
}
