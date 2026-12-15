'use client'

import { useEffect, useState } from 'react'
import type { AvatarFramePlacement } from '@/lib/avatar-frame'
import { AvatarFrameLayer } from '@/components/avatar/AvatarFrameLayer'
import type { AvatarFrameEffectScene, AvatarFrameEffectsConfig, AvatarFrameEffectsMode } from '@/lib/avatar-frame-effects'

type Props = Readonly<{
  frameImageUrl: string
  frameName: string
  avatarUrl?: string | null
  avatarFallback?: string
  placement: AvatarFramePlacement & { effects?: AvatarFrameEffectsConfig | null }
  size: number
  className?: string
  scene?: AvatarFrameEffectScene
  effectsMode?: AvatarFrameEffectsMode
  paused?: boolean
}>

/** The face has a fixed diameter inside the preview canvas, independent of frame placement. */
export function AvatarFramePreview({
  frameImageUrl,
  frameName,
  avatarUrl,
  avatarFallback = 'E',
  placement,
  size,
  className = '',
  scene = 'preview',
  effectsMode,
  paused = false,
}: Props) {
  const faceSize = size * 0.625
  const faceInset = (size - faceSize) / 2
  const [failed, setFailed] = useState(false)

  useEffect(() => setFailed(false), [avatarUrl])

  return (
    <span
      className={`avatar-frame-preview-box ${className}`.trim()}
      role="img"
      aria-label={frameName}
      data-avatar-frame-preview={frameName}
      style={{ width: size, height: size }}
    >
      {avatarUrl && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt=""
          draggable={false}
          onError={() => setFailed(true)}
          style={{
            position: 'absolute',
            left: faceInset,
            top: faceInset,
            width: faceSize,
            height: faceSize,
          }}
        />
      ) : (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: faceInset,
            top: faceInset,
            width: faceSize,
            height: faceSize,
            borderRadius: '50%',
            display: 'grid',
            placeItems: 'center',
            background: '#0b1220',
            color: '#fff',
            fontWeight: 900,
            fontSize: Math.max(10, faceSize * 0.4),
          }}
        >
          {avatarFallback}
        </span>
      )}
      <AvatarFrameLayer
        frame={{ ...placement, frameId: frameName, name: frameName, imageUrl: frameImageUrl }}
        size={faceSize}
        centeredIn={size}
        maxCanvasSize={size}
        scene={scene}
        effectsMode={effectsMode}
        paused={paused}
      />
    </span>
  )
}
