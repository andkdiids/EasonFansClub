'use client'

import { useState } from 'react'
import { profileImageUrl } from '@/lib/images'
import { publicImageVariantUrl, type ImageVariant } from '@/lib/image-variants'
import type { AvatarFrameEffectScene } from '@/lib/avatar-frame-effects'
import type { AvatarFramePublicInfo } from '@/lib/avatar-frame'
import { AvatarFrameLayer, useAvatarFrame } from '@/components/avatar/AvatarFrameLayer'

export function SafeAvatar({
  src,
  name,
  uid,
  className = 'h-full w-full',
  textClassName = 'text-sm',
  variant = 'avatar-md',
  preferOriginal = false,
  frame,
  showFrame = true,
  frameOutset,
  scene,
}: {
  src?: string | null
  name: string
  uid?: number | null
  className?: string
  textClassName?: string
  variant?: ImageVariant
  /** Large try-on previews can use the public source image instead of a small avatar variant. */
  preferOriginal?: boolean
  /** 明确指定头像框（服务端已知时直接传入）；不传则按 uid 批量读取佩戴状态。 */
  frame?: AvatarFramePublicInfo | null
  /** 极少数场景（如背景图内的装饰头像）可关闭头像框渲染。 */
  showFrame?: boolean
  /** Compact surfaces can reserve this many pixels outside each avatar edge for frame art only. */
  frameOutset?: number
  scene?: AvatarFrameEffectScene
}) {
  const [failed, setFailed] = useState(false)
  const [failedOriginal, setFailedOriginal] = useState<string | null>(null)
  const originalUrl = profileImageUrl(src)
  const usingOriginal = preferOriginal && originalUrl !== null && failedOriginal !== originalUrl
  const url = usingOriginal ? originalUrl : failed ? null : publicImageVariantUrl(originalUrl, variant)
  const fallback = uid !== undefined && uid !== null
    ? String(uid).padStart(5, '0').slice(0, 1)
    : 'E'
  const { frame: resolvedFrame, hostRef, size } = useAvatarFrame(uid, showFrame, frame)
  const activeFrame = showFrame ? (frame === undefined ? resolvedFrame : frame) : null

  const avatar = url
    ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={url}
        alt={name}
        className={`object-cover ${className}`}
        onError={() => { if (usingOriginal) setFailedOriginal(originalUrl); else setFailed(true) }}
        loading="lazy"
      />
    )
    : <span className={`grid place-items-center bg-brand-950 font-black text-white ${className} ${textClassName}`}>{fallback}</span>

  // 没有头像框时 DOM 结构与旧版完全一致，避免影响既有布局与点击区域。
  if (!activeFrame) return avatar

  // 头像本身仍然决定盒子尺寸；头像框以绝对定位叠加，允许超出圆形边界。
  const fillsParent = /\bh-full\b/.test(className) && /\bw-full\b/.test(className)
  return (
    <span
      ref={hostRef}
      className="avatar-frame-host"
      data-avatar-frame="on"
      data-avatar-frame-id={activeFrame.frameId}
      style={fillsParent ? { width: '100%', height: '100%' } : undefined}
    >
      {avatar}
      {(frameOutset === undefined || size > 0) ? <AvatarFrameLayer
        frame={activeFrame} size={size}
        scene={scene ?? (frame || size >= 80 ? 'profile' : 'list')}
        maxCanvasSize={frameOutset !== undefined ? size + frameOutset * 2 : undefined}
      /> : null}
    </span>
  )
}
