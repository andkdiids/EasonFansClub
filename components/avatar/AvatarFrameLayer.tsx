'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { fitAvatarFrameLayerForAvatar, resolveAvatarFrameForAvatar, type AvatarFramePublicInfo } from '@/lib/avatar-frame'
import { getCachedAvatarFrame, subscribeAvatarFrameCache } from '@/lib/avatar-frame-client'

/**
 * 头像框装饰层：绝对定位覆盖在头像上方，只负责绘制，
 * 不参与任何点击/跳转，也不修改原始头像数据。
 */
export function AvatarFrameLayer({ frame, size, centeredIn = size, maxCanvasSize }: Readonly<{ frame: AvatarFramePublicInfo; size: number; centeredIn?: number; maxCanvasSize?: number }>) {
  const box = maxCanvasSize === undefined
    ? resolveAvatarFrameForAvatar(size, frame)
    : fitAvatarFrameLayerForAvatar(size, maxCanvasSize, frame)
  return (
    <span
      className="avatar-frame-layer"
      data-avatar-frame-layer={frame.frameId}
      aria-hidden="true"
      style={{
        left: box.frameLeft + (centeredIn - box.avatarSize) / 2,
        top: box.frameTop + (centeredIn - box.avatarSize) / 2,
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
  const [size, setSize] = useState(0)
  const lookupUid = enabled && explicitFrame === undefined ? uid : null
  const subscribe = useCallback((listener: () => void) => lookupUid ? subscribeAvatarFrameCache(lookupUid, listener) : () => {}, [lookupUid])
  const snapshot = useCallback(() => lookupUid ? getCachedAvatarFrame(lookupUid) ?? null : null, [lookupUid])
  const frame = useSyncExternalStore(subscribe, snapshot, () => null)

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
