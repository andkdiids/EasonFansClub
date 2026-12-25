'use client'

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { fitMuseumBadgeRelief, museumFrameDamping, type FoilPose, type createMuseumFoil } from '@/lib/badge-museum-foil'
import { prepareMuseumMotionPlayback, validatedMuseumMediaUrl, validMuseumMotionBytes } from '@/lib/badge-museum-motion-media'
import styles from './badgeMuseumPreview.module.css'

export type BadgeMuseumMotionStatus = 'static' | 'loading' | 'playing' | 'failed'
type Props = { name: string; imageUrl: string; detailMotion?: boolean; maskUrl?: string; serialEdition?: { text: string }; motionBadgeId?: string; adminMotion?: boolean; hideCaption?: boolean; bareArt?: boolean; onMotionStatus?: (status: BadgeMuseumMotionStatus) => void; onBareTap?: () => void; onArtAspect?: (aspect: number) => void }
type Orientation = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> }
type Driver = ReturnType<typeof createMuseumFoil>
const center: FoilPose = { pitch: 0, yaw: 0 }
let badgeMuseumPlaybackSequence = 0
const engraving = '/badge-foil/card-engraving.svg'
const clamp = (n: number, max: number) => Math.max(-max, Math.min(max, n))
const signedDistance = (n: number, from: number) => ((n-from+540)%360)-180
function prepareImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Cannot load foil texture'))
    img.src = src
  })
}

export function useBadgeMuseumMotion(id: string | undefined, admin: boolean, bounded = false, detail = false, play = true) {
  const [availability, setAvailability] = useState({ visible: false, allowed: false })
  const [item, setItem] = useState<{ scope: string; url: string; ready: boolean; failed: boolean } | null>(null)
  const [poster, setPoster] = useState<{ scope: string; url: string } | null>(null)
  const scope = (admin ? 'admin:' : 'public:') + id
  const { visible, allowed } = availability
  useEffect(() => {
    if (!id) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      const visible = !document.hidden
      const allowed = visible && !reduced.matches
      setAvailability({ visible, allowed })
      if (!allowed) setItem(null)
      if (!visible) setPoster(null)
    }
    update()
    if (typeof reduced.addEventListener === 'function') reduced.addEventListener('change', update)
    else reduced.addListener(update)
    document.addEventListener('visibilitychange', update)
    return () => {
      if (typeof reduced.removeEventListener === 'function') reduced.removeEventListener('change', update)
      else reduced.removeListener(update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [id])
  useEffect(() => {
    if (!id || !visible || (!allowed && !detail)) return
    const controller = new AbortController()
    let playbackObjectUrl: string | null = null
    setItem(null)
    setPoster(null)
    const failure = () => { if (!controller.signal.aborted) setItem({ scope, url: '', ready: false, failed: true }) }
    const deadline = bounded ? window.setTimeout(() => {
      setItem((previous) => previous?.scope === scope && previous.ready ? previous : { scope, url: '', ready: false, failed: true })
      controller.abort()
    }, 12000) : undefined
    void fetch((admin ? '/api/admin/badges/' : '/api/badges/') + encodeURIComponent(id) + '/motion', {
      cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
    }).then(async response => {
      if (!response.ok) { failure(); return }
      const data: unknown = await response.json()
      if (!data || typeof data !== 'object' || !('url' in data)) { failure(); return }
      const url = validatedMuseumMediaUrl(data.url)
      if (controller.signal.aborted || !url) { failure(); return }
      if (detail && !admin && 'detailPosterUrl' in data) {
        const still = validatedMuseumMediaUrl(data.detailPosterUrl)
        if (still) setPoster({ scope, url: still.href })
      }
      if (!allowed || !play) return
      if (detail && !admin && 'displayBytes' in data && validMuseumMotionBytes(data.displayBytes)) {
        const objectUrl = await prepareMuseumMotionPlayback(url.href, data.displayBytes, controller.signal)
        if (controller.signal.aborted) { if (objectUrl) URL.revokeObjectURL(objectUrl); return }
        playbackObjectUrl = objectUrl
      }
      if (controller.signal.aborted) return
      // Older media gateways without CORS retain native GIF playback semantics.
      // A fresh object URL on the normal path replays the immutable cached bytes.
      if (!playbackObjectUrl) url.searchParams.set('playback', Date.now().toString(36) + '-' + (++badgeMuseumPlaybackSequence).toString(36))
      setItem({ scope, url: playbackObjectUrl ?? url.href, ready: false, failed: false })
    }).catch(failure)
    return () => { window.clearTimeout(deadline); controller.abort(); if (playbackObjectUrl) URL.revokeObjectURL(playbackObjectUrl) }
  }, [id, visible, allowed, admin, bounded, detail, scope, play])
  const motion = play && allowed && item && item.scope === scope && !item.failed ? item : null
  const status: BadgeMuseumMotionStatus = !id || !allowed || !play ? 'static' : item?.scope === scope && item.failed ? 'failed' : motion?.ready ? 'playing' : 'loading'
  return {
    motion,
    status,
    posterUrl: visible && poster?.scope === scope ? poster.url : null,
    loaded: () => setItem(current => current && current.url === motion?.url ? { ...current, ready: true } : current),
    failed: () => setItem(current => current && current.url === motion?.url ? { ...current, failed: true } : current),
  }
}

export function BadgeMuseumPreview({ name, imageUrl, maskUrl, serialEdition, motionBadgeId, adminMotion = false, detailMotion = false, hideCaption = false, bareArt = false, onMotionStatus, onBareTap, onArtAspect }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const scene = useRef<HTMLDivElement>(null)
  const art = useRef<HTMLDivElement>(null)
  const cardCanvas = useRef<HTMLCanvasElement>(null)
  const artCanvas = useRef<HTMLCanvasElement>(null)
  const card = useRef<Driver | null>(null)
  const badge = useRef<Driver | null>(null)
  const target = useRef<FoilPose>(center)
  const pose = useRef<FoilPose>(center)
  const badgePose = useRef<FoilPose>(center)
  const raf = useRef(0)
  const frameTime = useRef<number | null>(null)
  const geometry = useRef<{ artWidth:number; artHeight:number; stageWidth:number; stageHeight:number } | null>(null)
  const less = useRef(false)
  const drag = useRef<{ id: number; x:number; y:number; base:FoilPose } | null>(null)
  const movedSinceDown = useRef(false)
  const inputUntil = useRef(0)
  const returningFromDrag = useRef(false)
  const releasePose = useRef<{ at: number; card: FoilPose; badge: FoilPose } | null>(null)
  const sensorSeen = useRef(0)
  const origin = useRef<{ beta:number; gamma:number; orientation:number; base:FoilPose } | null>(null)
  const permission = useRef<'idle'|'pending'|'granted'|'denied'>('idle')
  const alive = useRef(false)
  const [sensorEnabled, setSensorEnabled] = useState(false)
  const [restore, setRestore] = useState(0)
  const [ready, setReady] = useState({card:false,badge:false})
  const [imageFailed, setImageFailed] = useState(false)
  const { motion, loaded: motionLoaded, failed: motionFailed, status: motionStatus, posterUrl } = useBadgeMuseumMotion(motionBadgeId, adminMotion, Boolean(onMotionStatus), detailMotion)
  const [loadedPoster, setLoadedPoster] = useState<string | null>(null)
  const detailPoster = posterUrl && loadedPoster === posterUrl ? posterUrl : null
  const stillUrl = detailPoster ?? imageUrl
  const smallStill = detailMotion && !bareArt && Boolean(motionBadgeId) && !detailPoster
  useEffect(() => { setImageFailed(false) }, [stillUrl])
  useEffect(() => { onMotionStatus?.(motionStatus) }, [motionStatus, onMotionStatus])

  function redraw() {
    if (raf.current || document.hidden) return
    if (frameTime.current === null) frameTime.current = performance.now()
    raf.current = requestAnimationFrame(function tick(now) {
      raf.current = 0
      if (document.hidden) { frameTime.current = null; return }
      const delta = Math.max(0, now - (frameTime.current ?? now))
      frameTime.current = now
      // Read layout only when its actual dimensions change; never interleave reads with writes.
      if (!geometry.current || typeof ResizeObserver === 'undefined') geometry.current = {
        artWidth:art.current?.clientWidth ?? 0, artHeight:art.current?.clientHeight ?? 0,
        stageWidth:stage.current?.clientWidth ?? 0, stageHeight:stage.current?.clientHeight ?? 0,
      }
      const {artWidth, artHeight, stageWidth, stageHeight} = geometry.current
      const cardDamping = museumFrameDamping(.29, delta), badgeDamping = museumFrameDamping(.17, delta)
      const pending = target.current
      const previous = pose.current
      const release = releasePose.current
      const elapsed = Math.max(0, now-(release?.at ?? now))
      // Time-based easing keeps release motion consistent across 60/120 Hz displays.
      const cardReturnMs=860, badgeReturnMs=980
      const remaining=(ms:number)=>Math.max(0,1-elapsed/ms)**2
      const rested = less.current || (release ? elapsed>=cardReturnMs : Math.hypot(pending.pitch-previous.pitch,pending.yaw-previous.yaw)<.1)
      const current = rested ? pending
        : release ? {pitch:release.card.pitch*remaining(cardReturnMs),yaw:release.card.yaw*remaining(cardReturnMs)}
        : {pitch:previous.pitch+(pending.pitch-previous.pitch)*cardDamping,yaw:previous.yaw+(pending.yaw-previous.yaw)*cardDamping}
      pose.current = current
      const {pitch,yaw}=current
      // The thin relief follows the same gesture with its own damped orientation.
      // Keeping the small relative turn separate makes it read as an object, not a printed decal.
      const priorBadge=badgePose.current
      const goal=less.current ? current : {pitch:pending.pitch*.81,yaw:pending.yaw*.84}
      const badgeRested=less.current || (release ? elapsed>=badgeReturnMs : Math.hypot(goal.pitch-priorBadge.pitch,goal.yaw-priorBadge.yaw)<.12)
      badgePose.current=badgeRested ? goal
        : release ? {pitch:release.badge.pitch*remaining(badgeReturnMs),yaw:release.badge.yaw*remaining(badgeReturnMs)}
        : {pitch:priorBadge.pitch+(goal.pitch-priorBadge.pitch)*badgeDamping,yaw:priorBadge.yaw+(goal.yaw-priorBadge.yaw)*badgeDamping}
      const relative={pitch:clamp(badgePose.current.pitch-pitch,11),yaw:clamp(badgePose.current.yaw-yaw,13)}
      const relief=fitMuseumBadgeRelief(relative,artWidth,artHeight,stageWidth)
      const slipX=relative.yaw*.28, slipY=-relative.pitch*.28
      const lightPose={pitch:pitch+relief.pitch,yaw:yaw+relief.yaw}
      if (art.current) {
        art.current.style.setProperty('--badge-depth', `${relief.depth}px`)
        art.current.style.setProperty('--badge-pitch', `${relief.pitch}deg`)
        art.current.style.setProperty('--badge-yaw', `${relief.yaw}deg`)
        art.current.style.setProperty('--badge-x', `${slipX}px`)
        art.current.style.setProperty('--badge-y', `${slipY}px`)
        const sweep = Math.sin((yaw+pitch*.52)*Math.PI/180*1.65)
        art.current.style.setProperty('--badge-sweep', `${50 + 82*sweep}%`)
        art.current.style.setProperty('--badge-shine', String(Math.min(.83,Math.max(0,Math.hypot(pitch,yaw)-2)/23)))
      }
      if (scene.current) {
        scene.current.style.transform=`rotateY(${yaw}deg) rotateX(${pitch}deg)`
        scene.current.style.setProperty('--shadow-x',`${2-yaw*.085+slipX}px`)
        scene.current.style.setProperty('--shadow-y',`${3+pitch*.09+slipY}px`)
        scene.current.style.setProperty('--fallback-x',`${50+yaw*1.28}%`)
        scene.current.style.setProperty('--fallback-y',`${50-pitch*1.24}%`)
        scene.current.style.setProperty('--fallback-opacity',String(Math.min(.39,Math.hypot(pitch,yaw)/115)))
      }
      if (stageWidth && stageHeight) card.current?.render(current,stageWidth,stageHeight)
      // The animated image has its own per-frame alpha foil; the hidden static canvas is not visible.
      if (artWidth && artHeight && !artCanvas.current?.hidden) badge.current?.render(lightPose,artWidth,artHeight,current)
      if (!rested || !badgeRested) raf.current=requestAnimationFrame(tick)
      else returningFromDrag.current=false
      if(rested && badgeRested){releasePose.current=null;frameTime.current=null}
    })
  }
  const draw = useRef(redraw)
  // A visible canvas may replace the animated layer after an error or reduced-motion change.
  useLayoutEffect(() => { draw.current() }, [ready.card, ready.badge, motion?.ready])

  useEffect(()=>{
    alive.current=true
    const m=matchMedia('(prefers-reduced-motion: reduce)')
    const media=()=>{less.current=m.matches}
    const visibility=()=>{
      geometry.current=null
      if(document.hidden){cancelAnimationFrame(raf.current);raf.current=0;frameTime.current=null;origin.current=null;sensorSeen.current=0}
      else draw.current()
    }
    media()
    m.addEventListener?.('change',media)
    document.addEventListener('visibilitychange',visibility)
    const resize=typeof ResizeObserver==='undefined'?null:new ResizeObserver(()=>{geometry.current=null;draw.current()})
    if(stage.current) resize?.observe(stage.current)
    if(art.current) resize?.observe(art.current)
    window.addEventListener('resize',visibility)
    if(window.isSecureContext && typeof DeviceOrientationEvent!=='undefined' && typeof (DeviceOrientationEvent as Orientation).requestPermission!=='function'){
      permission.current='granted'
      setSensorEnabled(true)
    }
    return ()=>{
      alive.current=false
      cancelAnimationFrame(raf.current);raf.current=0;frameTime.current=null;geometry.current=null
      resize?.disconnect()
      window.removeEventListener('resize',visibility)
      document.removeEventListener('visibilitychange',visibility)
      m.removeEventListener?.('change',media)
    }
  },[])

  // Keep the card's independent foil renderer installed while the detail still
  // changes from the gallery icon to the verified full-size terminal frame.
  useEffect(()=>{
    if(!cardCanvas.current)return
    const c=cardCanvas.current
    let stopped=false
    let cardRenderer:Driver|null=null
    const lost=(ev:Event)=>{ev.preventDefault();cardRenderer?.dispose();card.current=null;setReady(r=>({...r,card:false}))}
    const recover=()=>setRestore(n=>n+1)
    c.addEventListener('webglcontextlost',lost);c.addEventListener('webglcontextrestored',recover)
    setReady(r=>({...r,card:false}))
    void Promise.all([import('@/lib/badge-museum-foil'),prepareImage(engraving)]).then(([module,mat])=>{
      if(stopped)return
      cardRenderer=module.createMuseumFoil(c,mat,null,mat,'card')
      card.current=cardRenderer
      setReady(r=>({...r,card:true}));draw.current()
    }).catch(()=>{})
    return ()=>{
      stopped=true;cardRenderer?.dispose()
      if(card.current===cardRenderer) card.current=null
      c.removeEventListener('webglcontextlost',lost);c.removeEventListener('webglcontextrestored',recover)
    }
  },[restore])

  useEffect(()=>{
    if(!artCanvas.current)return
    const a=artCanvas.current
    let stopped=false
    let badgeRenderer:Driver|null=null
    const lost=(ev:Event)=>{ev.preventDefault();badgeRenderer?.dispose();badge.current=null;setReady(r=>({...r,badge:false}))}
    const recover=()=>setRestore(n=>n+1)
    a.addEventListener('webglcontextlost',lost);a.addEventListener('webglcontextrestored',recover)
    setReady(r=>({...r,badge:false}))
    if (!smallStill) void Promise.all([import('@/lib/badge-museum-foil'),prepareImage(stillUrl),maskUrl?prepareImage(maskUrl).catch(()=>null):null]).then(([module,photo,mask])=>{
      if(stopped)return
      badgeRenderer=module.createMuseumFoil(a,photo,mask,null,'badge')
      badge.current=badgeRenderer
      setReady(r=>({...r,badge:true}));draw.current()
    }).catch(()=>{})
    return ()=>{
      stopped=true;badgeRenderer?.dispose()
      if(badge.current===badgeRenderer) badge.current=null
      a.removeEventListener('webglcontextlost',lost);a.removeEventListener('webglcontextrestored',recover)
    }
  },[stillUrl,maskUrl,restore,smallStill])

  useEffect(()=>{
    if(!sensorEnabled)return
    const listen=(event:DeviceOrientationEvent)=>{
      if(document.hidden || drag.current || performance.now()<inputUntil.current || returningFromDrag.current || less.current)return
      const {beta,gamma}=event
      if(beta==null||gamma==null||!Number.isFinite(beta)||!Number.isFinite(gamma))return
      const sensorNow=performance.now()
      const sensorDelta=sensorSeen.current ? Math.max(0,sensorNow-sensorSeen.current) : 1000/60
      sensorSeen.current=sensorNow
      const angle=screen.orientation?.angle ?? Number((window as Window & {orientation?:number}).orientation||0)
      const base=origin.current
      if(!base||base.orientation!==angle){
        origin.current={beta,gamma,orientation:angle,base:{...target.current}}
        return
      }
      const x=signedDistance(gamma,base.gamma), y=signedDistance(beta,base.beta), a=angle*Math.PI/180
      const expected={pitch:clamp(base.base.pitch+(-y*Math.cos(a)-x*Math.sin(a))*.86,46),yaw:clamp(base.base.yaw+(x*Math.cos(a)-y*Math.sin(a))*.93,54)}
      const sensorDamping=museumFrameDamping(.37,sensorDelta)
      target.current={pitch:target.current.pitch+(expected.pitch-target.current.pitch)*sensorDamping,yaw:target.current.yaw+(expected.yaw-target.current.yaw)*sensorDamping}
      draw.current()
    }
    const active=()=>{
      window.removeEventListener('deviceorientation',listen)
      if(!document.hidden)window.addEventListener('deviceorientation',listen,{passive:true})
    }
    active()
    document.addEventListener('visibilitychange',active)
    return ()=>{document.removeEventListener('visibilitychange',active);window.removeEventListener('deviceorientation',listen)}
  },[sensorEnabled])

  async function requestSensorOnce() {
    if(permission.current!=='idle'||!window.isSecureContext||typeof DeviceOrientationEvent==='undefined')return
    const api=DeviceOrientationEvent as Orientation
    if(typeof api.requestPermission!=='function')return
    permission.current='pending'
    try {
      const answer=await api.requestPermission()
      permission.current=answer
      if(alive.current&&answer==='granted'){origin.current=null;setSensorEnabled(true)}
    } catch { permission.current='denied' }
  }
  function move(event:ReactPointerEvent<HTMLDivElement>) {
    const d=drag.current
    if(d && d.id===event.pointerId){
      if(Math.hypot(event.clientX-d.x,event.clientY-d.y)>6)movedSinceDown.current=true
      target.current={pitch:clamp(d.base.pitch+(event.clientY-d.y)*.35,46),yaw:clamp(d.base.yaw+(event.clientX-d.x)*.46,62)}
    }else if(!d && !less.current && !returningFromDrag.current && performance.now()>=inputUntil.current && event.pointerType==='mouse' && (!sensorSeen.current||performance.now()-sensorSeen.current>450)){
      const b=event.currentTarget.getBoundingClientRect()
      target.current={pitch:clamp((event.clientY-b.top-b.height/2)*.24,30),yaw:clamp((event.clientX-b.left-b.width/2)*.34,41)}
    }else return
    redraw()
  }
  function end(event:ReactPointerEvent<HTMLDivElement>){
    if(drag.current?.id!==event.pointerId)return
    drag.current=null
    origin.current=null
    // Release the manual pose, then let the next sensor sample establish a new baseline.
    target.current=center
    const now=performance.now()
    const hasTilt=Math.hypot(pose.current.pitch,pose.current.yaw,badgePose.current.pitch,badgePose.current.yaw)>.1
    releasePose.current=hasTilt && !less.current ? {at:now,card:pose.current,badge:badgePose.current} : null
    returningFromDrag.current=true
    inputUntil.current=now+420
    redraw()
  }
  return <figure className={styles.preview}>
    <div ref={stage} role="group" tabIndex={0}
      aria-label={`${name}浮雕收藏卡，拖动、倾斜手机或使用方向键旋转`}
      className={styles.stage} data-bare-art={bareArt || undefined} data-serial-edition={serialEdition ? 'true' : undefined} data-badge-turnable={onBareTap ? '' : undefined} onClick={()=>{
        void requestSensorOnce()
        if(!movedSinceDown.current)onBareTap?.()
        movedSinceDown.current=false
      }} onPointerMove={move}
      onPointerDown={event=>{
        if(!event.isPrimary||event.button!==0)return
        event.currentTarget.setPointerCapture(event.pointerId)
        returningFromDrag.current=false
        releasePose.current=null
        movedSinceDown.current=false
        drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,base:{...pose.current}}
      }}
      onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onKeyDown={event=>{
        if(onBareTap&&(event.key==='Enter'||event.key===' ')){event.preventDefault();onBareTap();return}
        const key={ArrowRight:[0,7],ArrowLeft:[0,-7],ArrowDown:[7,0],ArrowUp:[-7,0]}[event.key]
        if(!key)return
        event.preventDefault()
        returningFromDrag.current=false
        releasePose.current=null
        origin.current=null;inputUntil.current=performance.now()+550
        target.current={pitch:clamp(target.current.pitch+key[0],46),yaw:clamp(target.current.yaw+key[1],62)}
        redraw()
      }}>
      <div className={styles.scene} ref={scene}>
        <div className={styles.plate}>
          <div className={styles.engraving} aria-hidden="true" />
          {!bareArt ? <div className={styles.cardTitle} aria-hidden="true">私家E院</div> : null}
          {!bareArt && !hideCaption ? <div className={styles.cardCaption} aria-hidden="true"><strong>{name}</strong></div> : null}
          <canvas ref={cardCanvas} className={styles.cardFoil} aria-hidden="true" hidden={!ready.card} />
          {!ready.card ? <div className={styles.cardFallback} aria-hidden="true" /> : null}
          {!bareArt && serialEdition ? <div className={styles.serialEdition}>
            <span className={styles.serialEditionLabel}>LIMITED EDITION</span>
            <strong className={styles.serialEditionNumber}>{serialEdition.text}</strong>
          </div> : null}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {!imageFailed ? <img src={stillUrl} alt="" className={styles.shadow} data-small-still={smallStill || undefined} aria-hidden="true" draggable={false} /> : null}
        <div ref={art} className={styles.artArea}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={stillUrl} alt={name} className={styles.art} data-small-still={smallStill || undefined} draggable={false} hidden={imageFailed || motion?.ready === true} onLoad={event=>{const img=event.currentTarget;if(!motion?.ready&&img.naturalHeight)onArtAspect?.(img.naturalWidth/img.naturalHeight)}} onError={()=>setImageFailed(true)} />
          {/* A plain image keeps its original alpha even when a source cannot be uploaded to WebGL. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {(!ready.badge || smallStill) && !imageFailed && !motion?.ready ? <img src={stillUrl} alt="" className={styles.artFallback} data-small-still={smallStill || undefined} aria-hidden="true" draggable={false} /> : null}
          {imageFailed && !motion?.ready ? <span className={styles.unavailable}>暂时无法加载勋章</span> : null}
          <canvas ref={artCanvas} className={styles.badgeFoil} aria-hidden="true" hidden={!ready.badge || smallStill || motion?.ready === true} />
          {posterUrl && posterUrl !== detailPoster && !motion?.ready && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={posterUrl} alt="" aria-hidden="true" hidden data-badge-detail-poster-preload onLoad={()=>setLoadedPoster(posterUrl)} referrerPolicy="no-referrer" />
          )}
          {motion && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={motion.url} src={motion.url} alt={motion.ready ? name : ''} aria-hidden={!motion.ready} data-badge-museum-motion
              className={styles.art} style={{ visibility: motion.ready ? 'visible' : 'hidden' }} draggable={false} referrerPolicy="no-referrer"
              onLoad={event=>{const img=event.currentTarget;if(img.naturalHeight)onArtAspect?.(img.naturalWidth/img.naturalHeight);motionLoaded()}} onError={motionFailed} />
          )}
            {motion?.ready && (
              // Reuse the playing image and its per-frame alpha for the existing foil sweep.
              // eslint-disable-next-line @next/next/no-img-element
              <img key={motion.url + ':foil'} src={motion.url} alt="" aria-hidden="true" data-badge-museum-motion-foil
                className={styles.artFallback + ' ' + styles.motionFoil} draggable={false} referrerPolicy="no-referrer" />
            )}
        </div>
      </div>
    </div>
  </figure>
}
