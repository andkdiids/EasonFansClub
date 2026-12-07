'use client'

import type { AvatarFramePublicInfo } from '@/lib/avatar-frame'

/**
 * 全站头像框注册表（客户端）。
 *
 * 所有 Avatar 都通过 uid 注册到同一个队列，再一次性批量拉取佩戴状态，
 * 因此列表页不会出现「每个头像一次请求」的 N+1；切换佩戴后清空缓存，
 * 全站头像在同一次事件里刷新。
 */

type CacheEntry = AvatarFramePublicInfo | null

const cache = new Map<number, CacheEntry>()
const listeners = new Set<() => void>()
const pending = new Set<number>()
let flushTimer: ReturnType<typeof setTimeout> | null = null
let inFlight = false
let generation = 0
let refreshTimer: ReturnType<typeof setInterval> | null = null
const REVALIDATE_MS = 30000

const BATCH_SIZE = 120
const FLUSH_DELAY_MS = 16

function emit() {
  for (const listener of listeners) listener()
}

export function subscribeAvatarFrameCache(listener: () => void) {
  const first = listeners.size === 0
  listeners.add(listener)
  if (first) invalidateAvatarFrames()
  if (typeof window !== 'undefined' && refreshTimer === null) refreshTimer = setInterval(() => {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') invalidateAvatarFrames()
  }, REVALIDATE_MS)
  return () => {
    listeners.delete(listener)
    if (!listeners.size && refreshTimer !== null) { clearInterval(refreshTimer); refreshTimer = null }
  }
}

/** undefined 表示“尚未知”，null 表示“已知没有佩戴头像框”。 */
export function getCachedAvatarFrame(uid: number): CacheEntry | undefined {
  return cache.get(uid)
}

async function flush() {
  flushTimer = null
  if (inFlight || !pending.size) return
  const uids = [...pending].slice(0, BATCH_SIZE)
  for (const uid of uids) pending.delete(uid)
  inFlight = true
  const requestGeneration = generation
  try {
    const response = await fetch(`/api/avatar-frames/equipped?uids=${uids.join(',')}`, { cache: 'no-store' })
    if (!response.ok) {
      // 接口异常时不缓存失败结果，下次渲染可重试。
      return
    }
    const payload = await response.json() as { frames?: Record<string, AvatarFramePublicInfo> }
    if (requestGeneration !== generation) return
    const frames = payload.frames || {}
    for (const uid of uids) cache.set(uid, frames[String(uid)] || null)
    emit()
  } catch {
    // 网络失败保持未缓存状态，避免把“失败”当成“没有头像框”。
  } finally {
    inFlight = false
    if (pending.size) schedule()
  }
}

function schedule() {
  if (flushTimer !== null) return
  flushTimer = setTimeout(() => { void flush() }, FLUSH_DELAY_MS)
}

export function requestAvatarFrame(uid?: number | null) {
  if (!uid || uid <= 0) return
  if (cache.has(uid) || pending.has(uid)) return
  pending.add(uid)
  schedule()
}

/** 佩戴/取消佩戴后调用：清空缓存并让所有可见头像重新拉取。 */
export function invalidateAvatarFrames() {
  generation += 1
  cache.clear()
  pending.clear()
  emit()
}

if (typeof window !== 'undefined') {
  window.addEventListener('avatar-frame-updated', invalidateAvatarFrames)
  window.addEventListener('focus', invalidateAvatarFrames)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') invalidateAvatarFrames() })
}
