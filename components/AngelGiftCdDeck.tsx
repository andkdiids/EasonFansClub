'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import css from './angelGiftCdDeck.module.css'

export type CdDeckPoint = { x: number; y: number }
export type CdDeckPhase = 'loading' | 'seated' | 'ejecting'
export type CdDeckTray<T> = { serial: number; disc: T; phase: CdDeckPhase; from?: CdDeckPoint }
export type CdDeckPlayback = { serial: number; title?: string; autoplay?: boolean; state: 'ready' | 'playing' | 'paused'; levels?: readonly number[]; sampleLevels?:(output:Float32Array)=>boolean; elapsed?:number;duration?:number;volume?:number;muted?:boolean;requestStop?:(serial:number)=>void;requestVolume?:(value:number)=>void;requestMute?:()=>void; requestPlay: (serial: number) => void; requestPause: (serial: number) => void }
type DeckProps = {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
  dropTargetRef?: Ref<HTMLDivElement>
  dropState?: 'idle' | 'armed' | 'over'
  tray?: { serial: number; title: string; phase: CdDeckPhase; from?: CdDeckPoint; face: ReactNode }
  reduced?: boolean
  playback?: CdDeckPlayback
  loadingAudio?: boolean
  onEject: () => void
  onPlaybackStarted?: (serial: number) => void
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
  const load = (disc: T, from?: CdDeckPoint, reservedSerial?: number) => {
    if (!active) return
    const serial = reservedSerial ?? ++sequence.current
    sequence.current=Math.max(sequence.current,serial)
    setTray({ serial, disc, from, phase: reduced || document.hidden ? 'seated' : 'loading' })
    return serial
  }
  const eject = useCallback(() => {
    if (!active) return
    const serial = ++sequence.current
    setTray(current => current ? reduced || document.hidden ? null : { ...current, serial, from: undefined, phase: 'ejecting' } : null)
  },[active,reduced])
  const reset = useCallback(() => setTray(null), [])
  const restore = useCallback((disc: T, serial: number) => setTray({serial,disc,phase:'seated'}), [])
  return { tray: active ? tray : null, load, eject, reset, restore }
}

function TrayMark({ eject = false }: { eject?: boolean }) {
  return <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
    {eject ? <><path d="M5 13h14l-7-7zM5 17.5h14" strokeLinejoin="round" /></> : <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2" /><path d="M14.5 6.8a5.8 5.8 0 0 1 2.7 2.7M9.5 17.2a5.8 5.8 0 0 1-2.7-2.7" strokeLinecap="round" /></>}
  </svg>
}

export default function AngelGiftCdDeck({ expanded, onExpandedChange, dropTargetRef, dropState = 'idle', tray, reduced, onEject, playback, loadingAudio, onPlaybackStarted }: DeckProps) {
  const id = useId()
  const surface = useRef<HTMLElement>(null)
  const seat = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!expanded || dropState !== 'idle') return
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('[data-cd-load-quick]')) return
      if (event.target instanceof Node && !surface.current?.contains(event.target)) onExpandedChange(false)
    }
    document.addEventListener('click', outside)
    return () => document.removeEventListener('click', outside)
  }, [expanded, dropState, onExpandedChange])
  const motion = useRef<HTMLDivElement>(null)
  const rotor = useRef<HTMLDivElement>(null)
  const miniRotor = useRef<HTMLSpanElement>(null)
  const phase = tray?.phase ?? 'empty'
  const serial = tray?.serial
  const from = tray?.from
  const player = phase === 'seated' && playback && playback.serial === serial ? playback : undefined
  const [armed, setArmed] = useState<number | null>(null)
  const issued = useRef<number | null>(null)
  const [cancelled, setCancelled] = useState<number | null>(null)
  const state = player?.state
  const levelPanel=useRef<HTMLDivElement>(null)
  const sampleLevels=player?.sampleLevels
  useEffect(()=>{
    if(!sampleLevels || !expanded || state!=='playing')return
    const sample=sampleLevels
    const meters=Array.from(levelPanel.current?.querySelectorAll('meter')??[])
    const target=new Float32Array(meters.length), smooth=new Float32Array(meters.length)
    let frame=0, previous=performance.now()
    function clear(){smooth.fill(0);for(const meter of meters)meter.value=0}
    function draw(now:number){
      if(document.hidden)return
      const elapsed=Math.max(0,Math.min(now-previous,100));previous=now
      if(!sample(target))target.fill(0)
      for(let i=0;i<meters.length;i++){
        const value=Math.max(0,Math.min(1,target[i]||0))
        const alpha=1-Math.exp(-elapsed/(value>smooth[i]?45:95))
        smooth[i]+=(value-smooth[i])*alpha
        meters[i].value=smooth[i]
      }
      frame=requestAnimationFrame(draw)
    }
    function visibility(){cancelAnimationFrame(frame);clear();previous=performance.now();if(!document.hidden)frame=requestAnimationFrame(draw)}
    if(!document.hidden)frame=requestAnimationFrame(draw)
    document.addEventListener('visibilitychange',visibility)
    return()=>{cancelAnimationFrame(frame);document.removeEventListener('visibilitychange',visibility);clear()}
  },[expanded,state,sampleLevels,serial])
  useEffect(() => {
    if (state === 'playing' && serial !== undefined) onPlaybackStarted?.(serial)
  }, [onPlaybackStarted, serial, state])
  const [cueSerial, setCueSerial] = useState<number | null>(null)
  const firstPlay = cueSerial !== serial && state === 'ready' && (armed === serial || player?.autoplay && cancelled !== serial)
  const spinning = !reduced && (state === 'playing' || firstPlay)
  // The authorized adapter owns audio; this cue only acknowledges mechanical readiness.
  const cue = player?.requestPlay
  useLayoutEffect(() => {
    if (!firstPlay || serial === undefined || issued.current === serial || !cue) return
    let frame = 0
    let frames = 0
    const cancel = () => { setArmed(null); setCancelled(serial) }
    const tick = () => {
      if (document.hidden) { cancel(); return }
      const node = expanded ? rotor.current : miniRotor.current
      const pose = node ? getComputedStyle(node).transform : 'none'
      const rotated = pose !== 'none' && pose !== 'matrix(1, 0, 0, 1, 0, 0)'
      if (++frames < 2 || !reduced && !rotated) {
        if (frames < 30) frame = requestAnimationFrame(tick)
        else cancel()
        return
      }
      issued.current = serial
      setCueSerial(serial)
      cue(serial)
    }
    frame = requestAnimationFrame(tick)
    const hide = () => { if (document.hidden) cancel() }
    document.addEventListener('visibilitychange', hide)
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', hide) }
  }, [firstPlay, serial, cue, expanded, reduced])
  const toggle = () => {
    if (!player) return
    if (state === 'playing') { setArmed(null); player.requestPause(player.serial) }
    else if (state === 'paused') player.requestPlay(player.serial)
    else if (issued.current === player.serial) player.requestPlay(player.serial)
    else setArmed(player.serial)
  }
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

  const timestamp=(seconds:number)=>String(Math.floor(Math.max(0,seconds)/60)).padStart(2,'0')+':'+String(Math.floor(Math.max(0,seconds)%60)).padStart(2,'0')
  const status = dropState === 'over' ? '可放入' : dropState === 'armed' ? '等待唱片' :
    phase === 'loading' ? '正在装入' : phase === 'ejecting' ? '正在退碟' : loadingAudio ? '读取唱片' : phase === 'seated' ? '已装入' : '空载'
  return <aside ref={surface} className={css.deck} data-cd-deck="" data-expanded={expanded || undefined} data-compact={!expanded ? tray ? 'mini' : 'empty' : undefined} aria-label="CD 唱片机">
    <button type="button" className={css.compact} aria-expanded={expanded} aria-controls={id} aria-label={expanded ? '收起唱片机' : '展开唱片机'}
      onClick={() => onExpandedChange(!expanded)}>
      {tray && !expanded ? <><span className={css.miniDisc}><span ref={miniRotor} className={css.rotor} data-spinning={spinning || undefined}>{tray.face}</span></span><span className={css.miniTitle}>{player?.title || status}</span></> : <><TrayMark /><span>CD</span></>}
      <i aria-hidden="true" />
    </button>
    {!expanded&&player&&<button type="button" aria-label={state==="playing"?"暂停唱片":"播放唱片"} className={css.miniControl} onClick={event=>{event.stopPropagation();toggle()}}>{state==="playing"?"Ⅱ":"▶"}</button>}
    <section id={id} className={css.chassis} aria-label="唱片机托盘" hidden={!expanded}>
      <header className={css.header}>
        <strong>唱片机</strong>
        <div className={css.indicator} data-armed={dropState !== 'idle' || undefined} data-seated={phase === 'seated' || undefined}><i aria-hidden="true" />{status}</div>
      </header>
      <div className={css.drawer} data-cd-drop-target="" data-drop-state={dropState} data-transport={phase} data-loaded={phase === 'seated' || undefined}>
        <div ref={dropTargetRef} className={css.well} data-cd-well="" aria-hidden="true">
          <i className={css.guide} /><i className={css.spindle} data-cd-spindle="" /><i className={css.spindleMark} />
          <div ref={seat} className={css.loadedDisc}>
            {expanded && tray ? <div key={tray.serial} ref={motion} className={css.trayDisc} data-tray-disc=""><div ref={rotor} className={css.rotor} data-spinning={spinning || undefined}>{tray.face}</div></div> : null}
          </div>
        </div>
        <span className={css.windowReflection} aria-hidden="true" />
        <div ref={levelPanel} className={css.meter} data-cd-levels="" role="img" aria-label="音量声纹">
          {Array.from({ length: 5 }, (_, i) => {
            const sample = !sampleLevels && state === 'playing' && expanded ? player?.levels?.[i] ?? 0 : 0
            return <meter key={i} min={0} max={1} value={Number.isFinite(sample) ? Math.min(1, Math.max(0, sample)) : 0} aria-hidden="true" />
          })}
        </div>
        {player?.requestVolume&&<div className={css.volumeRail} data-cd-volume-rail="">
          <input type="range" min="0" max="1" step=".05" aria-label="唱片音量" aria-orientation="vertical" value={player.volume??1} onChange={e=>player.requestVolume?.(Number(e.target.value))}/>
          <button type="button" aria-label={player.muted?'取消静音':'静音'} onClick={player.requestMute}>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 9h4l5-4v14l-5-4H3z"/>{player.muted?<path d="m16 9 5 6m0-6-5 6"/>:<><path d="M16 9a4 4 0 0 1 0 6"/><path d="M19 6a8 8 0 0 1 0 12"/></>}
            </svg>
          </button>
        </div>}
      </div>
      <footer className={css.controls}>
        <div className={css.readout} data-cd-readout="" aria-live="polite">
          {player?.title ? <strong title={player.title}>{player.title}</strong> : null}
          {player?.duration?<small>{timestamp(player.elapsed??0)} / {timestamp(player.duration)}</small>:null}
          <span>{dropState === 'over' ? '松手放入' : dropState === 'armed' ? '拖到唱盘上方' : state === 'playing' ? '正在播放' :
            state === 'paused' ? '已暂停' : phase === 'loading' ? '唱片正在落座' : phase === 'ejecting' ? '唱片正在退出' :
            player ? '可以试听' : loadingAudio ? '正在读取音乐' : phase === 'seated' ? '试听尚未启用' : '等待放入唱片'}</span>
        </div>
        <button type="button" aria-label={state === 'playing' ? '暂停播放' : '播放唱片'} className={css.eject}
          disabled={!player || firstPlay} onClick={toggle}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
            {state === 'playing' ? <path d="M7 5h3v14H7zM14 5h3v14h-3z" /> : <path d="M8 5.5v13l11-6.5z" />}
          </svg>
        </button>
        <button type="button" aria-label="退出唱片" className={css.eject} disabled={!tray || phase==='ejecting'} onClick={() => { setArmed(null); setCancelled(serial ?? null); onEject() }}><TrayMark eject /></button>
      </footer>
    </section>
  </aside>
}
