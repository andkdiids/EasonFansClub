'use client'

import { useEffect, useId, useMemo, useState, type CSSProperties, type RefObject } from 'react'
import {
  getAvatarFrameEffectBudget, normalizeAvatarFrameEffects, readAvatarFrameEffectsPreference,
  subscribeAvatarFrameEffectsPreference, type AvatarFrameEffectConfig, type AvatarFrameEffectScene,
  type AvatarFrameEffectsConfig, type AvatarFrameEffectsMode,
} from '@/lib/avatar-frame-effects'

type Mode = AvatarFrameEffectsMode
type Scene = AvatarFrameEffectScene
type Style = CSSProperties & Record<`--${string}`, string | number>
type Effect = Required<Omit<AvatarFrameEffectConfig, 'assetUrl' | 'id'>> & Pick<AvatarFrameEffectConfig, 'assetUrl'>

const priority = { profile: 3, header: 3, detail: 3, preview: 2, feed: 1, comments: 1, list: 0 }
type Slot = {
  scene: Scene
  override?: Mode
  active?: Mode
  visible: boolean
  update: (mode: Mode) => void
}
const slots = new Map<Element, Slot>()
let observer: IntersectionObserver | undefined
let unsubscribe: (() => void) | undefined
let scheduled = false

// One shared observer and one allocation pass per batch, even when a whole feed unmounts.
function allocate() {
  scheduled = false
  if (!slots.size) return
  const device = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
  const limited = (device.deviceMemory ?? 8) <= 2 || (device.hardwareConcurrency || 8) <= 2 || device.connection?.saveData
  const preference = readAvatarFrameEffectsPreference()
  let remaining = document.hidden ? 0 : limited ? 8 : 24
  // Keep the entire visible list within a small shared compositor budget.
  const dense = slots.size > 40
  let listSlots = limited ? 2 : dense ? 4 : 8
  const sorted = Array.from(slots.values()).sort((a, b) => priority[b.scene] - priority[a.scene])
  for (const slot of sorted) {
    const requested = slot.override ?? preference
    let mode: Mode = 'off'
    if (slot.visible && remaining > 0 && requested !== 'off' && (slot.scene !== 'list' || listSlots > 0)) {
      if (slot.scene === 'list') listSlots--
      mode = limited || priority[slot.scene] < 2 ? 'reduced' : requested
      remaining--
    }
    if (slot.active !== mode) {
      slot.active = mode
      slot.update(mode)
    }
  }
}

function schedule() {
  if (!scheduled) {
    scheduled = true
    queueMicrotask(allocate)
  }
}

function observe(host: Element, slot: Slot) {
  if (!slots.size) {
    unsubscribe = subscribeAvatarFrameEffectsPreference(schedule)
    document.addEventListener('visibilitychange', schedule)
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          const target = slots.get(entry.target)
          if (target) target.visible = entry.isIntersecting
        }
        schedule()
      })
    }
  }
  slot.visible = !observer
  slots.set(host, slot)
  observer?.observe(host)
  if (slot.visible) schedule()
  return () => {
    slots.delete(host)
    observer?.unobserve(host)
    if (!slots.size) {
      observer?.disconnect()
      observer = undefined
      unsubscribe?.()
      unsubscribe = undefined
      document.removeEventListener('visibilitychange', schedule)
    } else if (slot.active !== 'off') schedule()
  }
}

const fields = new Set(['LIGHT_ORBIT', 'METAL_SWEEP', 'BREATHING_GLOW', 'ENERGY_PULSE', 'WATER_RIPPLE', 'AURORA_FLOW'])
const masks = new Set(['LIGHT_ORBIT', 'METAL_SWEEP', 'AURORA_FLOW'])
const glyphs: Partial<Record<Effect['type'], string>> = {
  COIN_RISE: '¥', SNOWFALL: '❄', FLOATING_NOTES: '♪', RISING_HEARTS: '♥',
}
const stars = { star: '✦', cross: '✧', dot: '●' }

function particle(effect: Effect, index: number, count: number, seed: number, size: number, reduced: boolean) {
  const { type, spawn, assetUrl } = effect
  const field = fields.has(type)
  // Stable jitter prevents synchronized duplicates and keeps live editor adjustments smooth.
  const random = (salt: number) => {
    const value = Math.sin(seed + index * 93.17 + salt * 71.3) * 43758.5453
    return value - Math.floor(value)
  }
  const side = spawn === 'left' ? -1 : spawn === 'right' ? 1 : (index + seed) % 2 ? 1 : -1
  const angle = (index + random(1) * .65) * Math.PI * 2 / count
  const radius = 41 + random(2) * 8
  const rise = type === 'COIN_RISE' || type === 'RISING_HEARTS' || type === 'FLOATING_NOTES'
  const fall = type === 'SNOWFALL' || type === 'PETAL_FALL' || type === 'RIBBON_FALL'
  const x = rise || fall ? 50 + side * (spawn === 'bottom' ? 12 + random(3) * 28 : 36 + random(3) * 11) : 50 + Math.cos(angle) * radius
  const y = rise ? 85 + random(4) * 11 : fall ? 4 + random(4) * 10 : 50 + Math.sin(angle) * radius
  const travel = size * effect.distance * (.66 + random(5) * .26)
  const scale = effect.size * (effect.sizeMin + random(6) * (effect.sizeMax - effect.sizeMin))
  const cycle = Math.max(1.6, (effect.duration + effect.interval / (field ? 1 : effect.spawnRate)) / effect.speed
    * (field ? 1 : .85 + random(7) * .3) * (reduced ? 1.35 : 1))
  const shape = effect.starShape === 'mixed' ? (['star', 'cross', 'dot'] as const)[index % 3] : effect.starShape
  const glyph = type === 'STAR_TWINKLE' ? stars[shape] : glyphs[type]
  const style: Style = {
    '--fx-time': `${cycle}s`,
    '--fx-delay': `${-cycle * (index + random(8) * .85) / count}s`,
    '--fx-size': `${Math.min(26, Math.max(5, size * .105)) * scale * (type === 'STAR_TWINKLE' && shape === 'dot' ? .45 : 1)}px`,
    '--fx-travel': `${travel}px`,
    '--fx-drift': `${side * size * (.035 + random(9) * .07)}px`,
    '--fx-spin': `${effect.rotation * cycle}deg`,
    '--fx-turn': `${360 * effect.direction}deg`,
    '--fx-angle': `${angle}rad`,
    '--fx-orbit': `${size * .44 * effect.distance}px`,
    '--fx-x': `${x}%`, '--fx-y': `${y}%`,
  }
  const name = type.toLowerCase().replaceAll('_', '-')
  return <span key={index} className={`avatar-effect-${field ? 'field' : 'particle'} avatar-effect-${name}`} style={style}>
    {!field && (assetUrl
      // eslint-disable-next-line @next/next/no-img-element
      ? <img alt="" src={assetUrl} draggable={false} />
      : <span className="avatar-effect-art">{glyph}</span>)}
  </span>
}

type Props = {
  host: RefObject<HTMLSpanElement | null>
  config: AvatarFrameEffectsConfig
  scene: Scene
  mode?: Mode
  paused: boolean
  imageUrl: string
  size: number
}

export function AvatarFrameEffects({ host, config, scene, mode, paused, imageUrl, size }: Props) {
  const [active, setActive] = useState<Mode>('off')
  const id = useId()
  const seed = Array.from(id).reduce((total, c) => (total * 31 + c.charCodeAt(0)) % 100003, 0)
  useEffect(() => {
    if (host.current) return observe(host.current, { scene, override: mode, visible: false, update: setActive })
  }, [host, scene, mode])
  const layers = useMemo(() => normalizeAvatarFrameEffects(config).effects.filter(e => e.enabled), [config])
  if (active === 'off') return null
  const reduced = active === 'reduced'
  const visible = layers.slice(0, getAvatarFrameEffectBudget(scene, active)) as Effect[]
  const cap = scene === 'list' ? 1 : reduced ? 4 : 24
  const limit = Math.max(1, Math.floor((reduced ? 8 : 48) / Math.max(1, visible.filter(e => !fields.has(e.type)).length)))
  return <span className="avatar-frame-effects" data-avatar-frame-effects="true" data-scene={scene} data-mode={active} data-paused={paused} aria-hidden="true">
    {visible.map((effect, i) => {
      const count = fields.has(effect.type) ? 1 : Math.min(cap, limit, effect.count)
      const masked = masks.has(effect.type)
      const style: Style = {
        '--fx-primary': effect.color, '--fx-secondary': effect.secondaryColor,
        '--fx-glow': `${effect.glowRadius}px`, '--fx-strength': `${effect.glow * 50}%`,
        '--fx-length': `${effect.length * 70}deg`, '--fx-width': `${effect.width * 4}deg`,
        '--fx-ox': `${effect.offsetX}%`, '--fx-oy': `${effect.offsetY}%`,
        opacity: effect.opacity,
      }
      const mask = masked ? `url(${JSON.stringify(imageUrl)})` : undefined
      return <span key={`${effect.type}-${i}`} className={`avatar-frame-effect-layer avatar-frame-effect-layer-${effect.layer.toLowerCase()}`} style={style}>
        <span className={masked ? 'avatar-effect-mask' : 'avatar-effect-plane'} style={masked ? {maskImage: mask, WebkitMaskImage: mask} : effect.type==='BREATHING_GLOW' ? {scale:effect.size} : undefined}>
          {Array.from({length: count}, (_, j) => particle(effect, j, count, seed + i * 97, size, reduced))}
        </span>
      </span>
    })}
  </span>
}
