'use client'

import { useEffect, useRef, useState } from 'react'
import { fitAvatarFrameForAvatar, type AvatarFramePlacement } from '@/lib/avatar-frame'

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
 * 头像框完整预览：保持实际佩戴比例，将头像和头像框整体放入给定画布。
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
  const box = fitAvatarFrameForAvatar(size, size, placement)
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
        className="avatar-frame-preview-art"
        style={{ position: 'absolute', left: box.frameLeft, top: box.frameTop, width: box.frameSize, height: box.frameSize, objectFit: 'contain' }}
      />
    </span>
  )
}
