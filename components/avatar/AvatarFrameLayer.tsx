'use client'

import { useEffect, useRef, useState } from 'react'
import { resolveAvatarFrameForAvatar, type AvatarFramePublicInfo } from '@/lib/avatar-frame'
import { getCachedAvatarFrame, requestAvatarFrame, subscribeAvatarFrameCache } from '@/lib/avatar-frame-client'

/**
 * 头像框装饰层：绝对定位覆盖在头像上方，只负责绘制，
 * 不参与任何点击/跳转，也不修改原始头像数据。
 */
export function AvatarFrameLayer({ frame, size }: Readonly<{ frame: AvatarFramePublicInfo; size: number }>) {
  const box = resolveAvatarFrameForAvatar(size, frame)
  return (
    <span
      className="avatar-frame-layer"
      data-avatar-frame-layer={frame.frameId}
      aria-hidden="true"
      style={{
        left: box.frameLeft,
        top: box.frameTop,
        width: box.frameSize,
        height: box.frameSize,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={frame.imageUrl} alt="" draggable={false} loading="lazy" decoding="async" />
    </span>
  )
}

/**
 * 读取某个 uid 的佩戴头像框；未命中时进入批量队列，不阻塞首屏渲染。
 * 尺寸用于计算头像在框内的位置（与后台配置的定位参数一致）。
 */
export function useAvatarFrame(uid?: number | null, enabled = true, explicitFrame?: AvatarFramePublicInfo | null) {
  const hostRef = useRef<HTMLSpanElement>(null)
  const [frame, setFrame] = useState<AvatarFramePublicInfo | null>(() => (uid ? getCachedAvatarFrame(uid) ?? null : null))
  const [size, setSize] = useState(0)

  useEffect(() => {
    if (!enabled || !uid) { setFrame(null); return undefined }
    setFrame(getCachedAvatarFrame(uid) ?? null)
    requestAvatarFrame(uid)
    return subscribeAvatarFrameCache(() => {
      const cached = getCachedAvatarFrame(uid)
      setFrame(cached ?? null)
      if (cached === undefined) requestAvatarFrame(uid)
    })
  }, [enabled, uid])

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    const measure = () => setSize(host.clientWidth || 0)
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(host)
    return () => observer.disconnect()
  }, [frame, explicitFrame])

  return { frame: enabled ? frame : null, hostRef, size }
}
