'use client'

import { useRef, useState } from 'react'
import { clearNavigationCache } from '@/lib/clear-navigation-cache'

export function NavigationCacheControl({ viewerId }: { viewerId: string }) {
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const updating = useRef(false)

  async function clear() {
    if (updating.current) return
    updating.current = true
    setPending(true)
    setMessage('')
    try {
      const cleared = await clearNavigationCache()
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          const channel = new BroadcastChannel('eason-private-sync:' + viewerId)
          channel.postMessage({ type: 'clear-navigation-cache', userId: viewerId })
          channel.close()
        } catch { /* Current tab and the shared bookmark have already been handled. */ }
      }
      setMessage(cleared ? '已清除浏览缓存。' : '部分浏览缓存未能清除，请稍后重试。')
    } finally {
      updating.current = false
      setPending(false)
    }
  }

  return <section className="mt-5 rounded-md border border-[var(--border)] bg-[var(--surface)] p-4 text-[var(--foreground)] sm:p-5">
    <h2 className="text-base font-black">浏览缓存</h2>
    <p className="mt-1 text-sm text-[var(--foreground-muted)]">清除本浏览器保存的浏览位置和列表缓存，不会退出登录或删除草稿。</p>
    <button type="button" className="mt-3 min-h-10 rounded-sm border border-[var(--border)] px-3 text-sm font-black"
      disabled={pending} onClick={() => void clear()}>{pending ? '正在清除…' : '清除浏览缓存'}</button>
    {message ? <p className="mt-2 text-sm" role="status">{message}</p> : null}
  </section>
}
