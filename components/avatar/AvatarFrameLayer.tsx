'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { fitAvatarFrameLayerForAvatar, resolveAvatarFrameForAvatar, type AvatarFramePublicInfo } from '@/lib/avatar-frame'
import { getCachedAvatarFrame, subscribeAvatarFrameCache } from '@/lib/avatar-frame-client'
import { AvatarFrameEffects } from '@/components/avatar/AvatarFrameEffects'
import { useAccountMediaURL } from '@/components/WebAccountMedia'
import { AVATAR_FRAME_EFFECT_PNG_MOTION, readAvatarFrameEffectsPreference, subscribeAvatarFrameEffectsPreference, type AvatarFrameEffectScene, type AvatarFrameEffectsMode, type AvatarFrameEffectPngOverlay } from '@/lib/avatar-frame-effects'
import { effectPngBox } from '@/lib/avatar-frame-effect-png-geometry'

const readServerEffectsPreference = () => 'full' as const

function FramePngOverlays({ overlays, side, size, left, top, scene, mode, paused }: {
  overlays: readonly AvatarFrameEffectPngOverlay[]
  side: 'BACK' | 'FRONT'
  size: number
  left: number
  top: number
  scene: AvatarFrameEffectScene
  mode?: AvatarFrameEffectsMode
  paused: boolean
}) {
  const preference = useSyncExternalStore(subscribeAvatarFrameEffectsPreference, readAvatarFrameEffectsPreference, readServerEffectsPreference)
  if ((mode ?? preference) === 'off') return null
  const items = overlays.filter(item => item.enabled && item.layer === side)
  if (!items.length) return null
  const dense = scene === 'comments' || scene === 'feed' || scene === 'list'
  const clipMargin = Math.ceil(size * (dense ? 0.5 : 1.5))
  return (
    <span className="avatar-frame-layer avatar-frame-png-overlays" aria-hidden="true" data-avatar-frame-png-plane={side}
      style={{ left, top, width: size, height: size, zIndex: side === 'BACK' ? 1 : 3, overflow: 'clip', overflowClipMargin: `${clipMargin}px` }}>
      {items.map(overlay => {
        const box = effectPngBox(size, overlay)
        const motion = overlay.motion
        const time = motion ? Math.max(.4, motion.duration / motion.speed) : 0
        const animation = motion ? {
          animationName: AVATAR_FRAME_EFFECT_PNG_MOTION[motion.type],
          animationDuration: `${time}s`,
          animationIterationCount: 'infinite',
          animationTimingFunction: 'linear',
          animationPlayState: paused ? 'paused' : 'running',
          '--fx-travel': `${size * .5 * motion.distance}px`, '--fx-drift': `${size * .05}px`,
          '--fx-spin': `${motion.rotation * time}deg`, '--fx-turn': `${360 * motion.direction}deg`,
          '--fx-angle': '0deg', '--fx-orbit': `${size * .44 * motion.distance}px`,
        } as CSSProperties : undefined
        return (
          <span key={overlay.id} data-avatar-frame-png-overlay={overlay.id}
            style={{ position: 'absolute', left: box.centerX, top: box.centerY, width: box.width, height: box.height,
              opacity: overlay.opacity, transform: `translate(-50%, -50%) rotate(${overlay.angle}deg)` }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="avatar-frame-png-overlay-motion" src={overlay.assetUrl} alt="" loading="lazy" decoding="async" draggable={false}
              style={{ display: 'block', width: '100%', height: '100%', maxWidth: 'none', ...animation }} />
          </span>
        )
      })}
    </span>
  )
}

/**
 * 头像框装饰层：绝对定位覆盖在头像上方，只负责绘制，
 * 不参与任何点击/跳转，也不修改原始头像数据。
 */
export function AvatarFrameLayer({ frame, size, centeredIn = size, maxCanvasSize, scene = 'profile', effectsMode, paused = false }: Readonly<{ frame: AvatarFramePublicInfo; size: number; centeredIn?: number; maxCanvasSize?: number; scene?: AvatarFrameEffectScene; effectsMode?: AvatarFrameEffectsMode; paused?: boolean }>) {
  const host = useRef<HTMLSpanElement>(null)
  const frameImageUrl = useAccountMediaURL(frame.imageUrl)
  const box = maxCanvasSize === undefined
    ? resolveAvatarFrameForAvatar(size, frame)
    : fitAvatarFrameLayerForAvatar(size, maxCanvasSize, frame)
  const left = box.frameLeft + (centeredIn - box.avatarSize) / 2
  const top = box.frameTop + (centeredIn - box.avatarSize) / 2
  const overlays = frame.effects?.enabled ? frame.effects.pngOverlays : undefined
  const overlayProps = overlays?.length ? { overlays, size: box.frameSize, left, top, scene, mode: effectsMode, paused } : null
  return (
    <>
    {overlayProps && <FramePngOverlays {...overlayProps} side="BACK" />}
    <span
      ref={host}
      className="avatar-frame-layer"
      data-avatar-frame-layer={frame.frameId}
      aria-hidden="true"
      style={{
        left,
        top,
        width: box.frameSize,
        height: box.frameSize,
      }}
    >
      {frame.effects?.enabled && frame.effects.effects.some(effect => effect.enabled !== false) && (
        <AvatarFrameEffects host={host} config={frame.effects} scene={scene} mode={effectsMode}
          paused={paused} imageUrl={frameImageUrl} size={box.frameSize} />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={frameImageUrl} alt="" draggable={false} loading="lazy" decoding="async" />
    </span>
    {overlayProps && <FramePngOverlays {...overlayProps} side="FRONT" />}
    </>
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
