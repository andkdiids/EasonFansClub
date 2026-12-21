'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import css from './angelGiftCdDeck.module.css'

export type CdDeckPoint = { x: number; y: number }
export type CdDeckPhase = 'loading' | 'seated' | 'ejecting'
export type CdDeckTray<T> = { serial: number; disc: T; phase: CdDeckPhase; from?: CdDeckPoint }
type DeckProps = {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  dropTargetRef?: Ref<HTMLDivElement>
  dropState?: 'idle' | 'armed' | 'over'
  tray?: { serial: number; title: string; phase: CdDeckPhase; from?: CdDeckPoint; face: ReactNode }
  reduced?: boolean
  onEject: () => void
}

const motionTimes = { loading: 460, ejecting: 345 }

/** Mechanics only. Its state is deliberately never a playback state. */
export function useCdDeckTray<T>(active: boolean, reduced: boolean) {
  const sequence = useRef(0)
  const [tray, setTray] = useState<CdDeckTray<T> | null>(null)
  useEffect(() => { if (!active) setTray(null) }, [active])
  useEffect(() => {
    if (!tray || !active || tray.phase === 'seated') return
    const finish = () => setTray(current => {
      if (current?.serial !== tray.serial || current.phase !== tray.phase) return current
      return tray.phase === 'ejecting' ? null : { serial: tray.serial, disc: tray.disc, phase: 'seated' }
    })
    const hidden = () => { if (document.hidden) finish() }
    const timer = window.setTimeout(finish, reduced || document.hidden ? 0 : motionTimes[tray.phase])
    document.addEventListener('visibilitychange', hidden)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', hidden) }
  }, [active, reduced, tray])
  const load = (disc: T, from?: CdDeckPoint) => {
    if (!active) return
    const serial = ++sequence.current
    setTray({ serial, disc, from, phase: reduced || document.hidden ? 'seated' : 'loading' })
  }
  const eject = () => {
    if (!active) return
    const serial = ++sequence.current
    setTray(current => current ? reduced || document.hidden ? null : { ...current, serial, from: undefined, phase: 'ejecting' } : null)
  }
  const reset = useCallback(() => setTray(null), [])
  return { tray: active ? tray : null, load, eject, reset }
}

function TrayMark({ eject = false }: { eject?: boolean }) {
  return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
    {eject ? <><path d="M5 13h14l-7-7zM5 17.5h14" strokeLinejoin="round" /></> : <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2" /><path d="M14.5 6.8a5.8 5.8 0 0 1 2.7 2.7M9.5 17.2a5.8 5.8 0 0 1-2.7-2.7" strokeLinecap="round" /></>}
  </svg>
}

export default function AngelGiftCdDeck({ expanded, onExpandedChange, dropTargetRef, dropState = 'idle', tray, reduced, onEject }: DeckProps) {
  const id = useId()
  const seat = useRef<HTMLDivElement>(null)
  const motion = useRef<HTMLDivElement>(null)
  const phase = tray?.phase ?? 'empty'
  const serial = tray?.serial
  const from = tray?.from
  useLayoutEffect(() => {
    if (!expanded || phase === 'empty' || phase === 'seated' || reduced || document.hidden) return
    const node = motion.current
    const box = seat.current?.getBoundingClientRect()
    if (!node || !box || !box.width || typeof node.animate !== 'function') return
    const startX = from ? from.x - (box.left + box.width / 2) : 0
    const startY = from ? from.y - (box.top + box.height / 2) : -Math.min(78, box.height * .63)
    const frames = phase === 'loading' ? [
      { transform: `translate3d(${startX}px,${startY}px,26px) rotateX(18deg) scale(.76)`, opacity: .86 },
      { transform: 'translate3d(0,-5px,8px) rotateX(6deg) scale(.95)', opacity: 1, offset: .76 },
      { transform: 'none', opacity: 1 },
    ] : [
      { transform: 'none', opacity: 1 },
      { transform: 'translate3d(0,8px,14px) rotateX(13deg) scale(.92)', opacity: 1, offset: .44 },
      { transform: 'translate3d(0,60px,33px) rotateX(16deg) scale(.74)', opacity: 0 },
    ]
    const run = node.animate(frames, { duration: motionTimes[phase] - 35, easing: 'cubic-bezier(.18,.68,.27,1)', fill: 'both' })
    const hidden = () => { if (document.hidden) run.cancel() }
    document.addEventListener('visibilitychange', hidden)
    return () => { run.cancel(); document.removeEventListener('visibilitychange', hidden) }
  }, [expanded, from, phase, reduced, serial])

  const status = dropState === 'over' ? '可放入' : dropState === 'armed' ? '等待唱片' :
    phase === 'loading' ? '正在装入' : phase === 'ejecting' ? '正在退碟' : phase === 'seated' ? '已装入' : '空载'
  return <aside className={css.deck} data-cd-deck="" data-expanded={expanded || undefined} data-compact={!expanded ? tray ? 'mini' : 'empty' : undefined} aria-label="CD 唱片机">
    <button type="button" className={css.compact} aria-expanded={expanded} aria-controls={id} aria-label={expanded ? '收起唱片机' : '展开唱片机'}
      onClick={() => onExpandedChange(!expanded)}>
      {tray && !expanded ? <><span className={css.miniDisc}>{tray.face}</span><span className={css.miniTitle}>{tray.title}</span></> : <><TrayMark /><span>CD</span></>}
      <i aria-hidden="true" />
    </button>
    <section id={id} className={css.chassis} aria-label="唱片机托盘" hidden={!expanded}>
      <header className={css.header}>
        <div><strong>唱片机</strong><small>CD TRANSPORT</small></div>
        <div className={css.indicator} data-armed={dropState !== 'idle' || undefined} data-seated={phase === 'seated' || undefined}><i aria-hidden="true" />{status}</div>
      </header>
      <div ref={dropTargetRef} className={css.drawer} data-cd-drop-target="" data-drop-state={dropState} data-transport={phase} data-loaded={phase === 'seated' || undefined}>
        <div className={css.well} aria-hidden="true">
          <i className={css.guide} /><i className={css.spindle} /><i className={css.spindleMark} />
          <div ref={seat} className={css.loadedDisc}>
            {expanded && tray ? <div key={tray.serial} ref={motion} className={css.trayDisc} data-tray-disc="">{tray.face}</div> : null}
          </div>
        </div>
        <span className={css.windowReflection} aria-hidden="true" />
        <span className={css.sideDetail} aria-hidden="true" />
        <span className={css.trayLabel} role="status">{dropState === 'over' ? '松手放入' : dropState === 'armed' ? '拖到唱盘上方' :
          phase === 'loading' ? '唱片正在落座' : phase === 'ejecting' ? '唱片正在退出' : tray ? tray.title : '等待放入唱片'}</span>
      </div>
      <footer className={css.controls}>
        <span className={css.controlLabel}>机械预览 <b>试听尚未启用</b></span>
        <button type="button" aria-label="退出唱片" className={css.eject} disabled={!tray || phase==='ejecting'} onClick={onEject}><TrayMark eject /></button>
      </footer>
    </section>
  </aside>
}
