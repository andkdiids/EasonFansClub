'use client'

import { useEffect, useRef, useState } from 'react'
import { resolveAvatarFramePreview, type AvatarFramePlacement } from '@/lib/avatar-frame'

type Props = Readonly<{
  frameImageUrl: string
  frameName: string
  avatarUrl?: string | null
  avatarFallback?: string
  placement: AvatarFramePlacement
  size: number
  className?: string
}>

/**
 * 头像框完整预览：头像框按给定边长渲染，头像按后台定位参数放入框内。
 * 后台、收藏馆、佩戴弹窗共用同一套几何计算，避免预览与实际佩戴不一致。
 */
export function AvatarFramePreview({
  frameImageUrl,
  frameName,
  avatarUrl,
  avatarFallback = 'E',
  placement,
  size,
  className = '',
}: Props) {
  const box = resolveAvatarFramePreview(size, placement)
  const avatarRef = useRef<HTMLImageElement | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => setFailed(false), [avatarUrl])

  return (
    <span
      className={`avatar-frame-preview-box ${className}`.trim()}
      data-avatar-frame-preview={frameName}
      style={{ width: size, height: size }}
    >
      {avatarUrl && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={avatarRef}
          src={avatarUrl}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          style={{
            position: 'absolute',
            left: box.avatarLeft,
            top: box.avatarTop,
            width: box.avatarSize,
            height: box.avatarSize,
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: box.avatarLeft,
            top: box.avatarTop,
            width: box.avatarSize,
            height: box.avatarSize,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: '#0b1220',
            color: '#fff',
            fontWeight: 900,
            fontSize: Math.max(10, box.avatarSize * 0.4),
          }}
        >
          {avatarFallback}
        </span>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={frameImageUrl}
        alt={frameName}
        draggable={false}
        style={{ position: 'absolute', inset: 0, width: size, height: size, objectFit: 'contain' }}
      />
    </span>
  )
}
