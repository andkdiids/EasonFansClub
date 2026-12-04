'use client'

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { FoilPose, createMuseumFoil } from '@/lib/badge-museum-foil'
import styles from './badgeMuseumPreview.module.css'

type Props = { name: string; imageUrl: string; maskUrl?: string }
type Orientation = typeof DeviceOrientationEvent & { requestPermission?: () => Promise<'granted' | 'denied'> }
type Driver = ReturnType<typeof createMuseumFoil>
const center = { pitch: 0, yaw: 0 }
const cardEngraving = '/badge-foil/card-engraving.svg'
const clamp = (n: number, max: number) => Math.max(-max, Math.min(max, n))
const signedDistance = (n: number, from: number) => ((n-from+540)%360)-180

function prepareImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Preview texture could not load'))
    image.src = src
  })
}

export function BadgeMuseumPreview({ name, imageUrl, maskUrl }: Props) {
  const plane = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const glCanvas = useRef<HTMLCanvasElement>(null)
  const driver = useRef<Driver | null>(null)
  const frame = useRef(0)
  const pose = useRef<FoilPose>(center)
  const target = useRef<FoilPose>(center)
  const drag = useRef<{ id:number; x:number; y:number; pitch:number; yaw:number } | null>(null)
  const hovering = useRef(false)
  const calibration = useRef<{ beta:number; gamma:number; screen:number } | null>(null)
  const reduced = useRef(false)
  const [canOrient, setCanOrient] = useState(false)
  const [gyro, setGyro] = useState(false)
  const [foil, setFoil] = useState(true)
  const [gpu, setGpu] = useState(false)
  const [restore, setRestore] = useState(0)
  const [feedback, setFeedback] = useState('')
  const [artFailed, setArtFailed] = useState(false)
  const [manual, setManual] = useState(true)
  const [usingOriginal, setUsingOriginal] = useState(false)
  const permission = useRef(false)
  const mounted = useRef(false)

  function schedule() {
    if (frame.current || document.hidden) return
    frame.current = requestAnimationFrame(function tick() {
      frame.current = 0
      if (document.hidden) return
      const wanted = target.current
      const current = pose.current
      const settle = reduced.current || (Math.abs(current.pitch-wanted.pitch)<.06 && Math.abs(current.yaw-wanted.yaw)<.06)
      pose.current = settle ? wanted : { pitch:current.pitch+(wanted.pitch-current.pitch)*.24, yaw:current.yaw+(wanted.yaw-current.yaw)*.24 }
      const { pitch, yaw } = pose.current
      if (plane.current) {
        plane.current.style.transform = `rotateY(${yaw}deg) rotateX(${pitch}deg)`
        plane.current.style.setProperty('--fallback-x', `${50+yaw*.9}%`)
        plane.current.style.setProperty('--fallback-y', `${50-pitch*.9}%`)
        plane.current.style.setProperty('--fallback-opacity', String(Math.min(.22,Math.hypot(pitch,yaw)/175)))
      }
      const size = stage.current?.clientWidth || 0
      const height = stage.current?.clientHeight || 0
      if (size && height) driver.current?.render(pose.current,size,height)
      if (!settle) frame.current = requestAnimationFrame(tick)
    })
  }
  const invalidate = useRef(schedule)

  useEffect(() => {
    mounted.current = true
    const m = matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => { reduced.current = m.matches }
    const visible = () => {
      if (document.hidden) { cancelAnimationFrame(frame.current); frame.current=0; calibration.current=null }
      else invalidate.current()
    }
    sync()
    // Sensors are opt-in. Some desktop browsers expose the constructor without a device;
    // the opt-in screen handles missing readings without disabling manual rotation.
    setCanOrient(window.isSecureContext && typeof DeviceOrientationEvent !== 'undefined')
    m.addEventListener?.('change',sync)
    document.addEventListener('visibilitychange',visible)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => invalidate.current())
    if (stage.current) observer?.observe(stage.current)
    window.addEventListener('resize',visible)
    return () => {
      mounted.current=false
      cancelAnimationFrame(frame.current)
      frame.current=0
      observer?.disconnect()
      m.removeEventListener?.('change',sync)
      window.removeEventListener('resize',visible)
      document.removeEventListener('visibilitychange',visible)
    }
  },[])

  useEffect(() => {
    if (!foil || usingOriginal || !glCanvas.current) return
    let stopped = false
    const canvas = glCanvas.current
    let renderer: Driver | null = null
    const lost = (ev: Event) => { ev.preventDefault(); renderer?.dispose(); driver.current=null; setGpu(false) }
    const recovered = () => setRestore(n=>n+1)
    canvas.addEventListener('webglcontextlost',lost)
    canvas.addEventListener('webglcontextrestored',recovered)
    void Promise.all([
      import('@/lib/badge-museum-foil'), prepareImage(imageUrl), maskUrl ? prepareImage(maskUrl).catch(()=>null) : null,
      prepareImage(cardEngraving).catch(()=>null),
    ]).then(([module,art,mask,cardMask]) => {
      if (stopped) return
      renderer=module.createMuseumFoil(canvas,art,mask,cardMask)
      driver.current=renderer
      setGpu(true)
      invalidate.current()
    }).catch(() => { if (!stopped) setGpu(false) })
    return () => {
      stopped=true
      renderer?.dispose()
      if (driver.current===renderer) driver.current=null
      canvas.removeEventListener('webglcontextlost',lost)
      canvas.removeEventListener('webglcontextrestored',recovered)
    }
  },[foil,imageUrl,maskUrl,restore,usingOriginal])

  useEffect(() => {
    if (!gyro) return
    let received=false
    const read=(ev: DeviceOrientationEvent) => {
      if (document.hidden || drag.current || ev.beta===null || ev.gamma===null) return
      received=true
      const screenAngle=window.screen.orientation?.angle ?? Number((window as Window & { orientation?: number }).orientation || 0)
      if (!calibration.current || calibration.current.screen!==screenAngle) {
        calibration.current={beta:ev.beta,gamma:ev.gamma,screen:screenAngle}
        target.current=center
        setFeedback('已校准，倾斜手机查看光泽')
        invalidate.current()
        return
      }
      const y=signedDistance(ev.beta,calibration.current.beta)
      const x=signedDistance(ev.gamma,calibration.current.gamma)
      const a=screenAngle*Math.PI/180
      const wanted={pitch:clamp((-y*Math.cos(a)-x*Math.sin(a))*.85,38),yaw:clamp((x*Math.cos(a)-y*Math.sin(a))*.9,50)}
      target.current={pitch:target.current.pitch*.72+wanted.pitch*.28,yaw:target.current.yaw*.72+wanted.yaw*.28}
      invalidate.current()
    }
    let timer=0
    const stop=()=>{window.clearTimeout(timer);window.removeEventListener('deviceorientation',read)}
    const syncSensor=()=>{
      stop()
      calibration.current=null
      if (document.hidden) return
      received=false
      window.addEventListener('deviceorientation',read,{passive:true})
      timer=window.setTimeout(()=>{
        if (!received) { setGyro(false); setFeedback('未收到手机姿态数据，可继续手动旋转') }
      },3200)
    }
    syncSensor()
    document.addEventListener('visibilitychange',syncSensor)
    return ()=>{stop();document.removeEventListener('visibilitychange',syncSensor)}
  },[gyro])

  async function toggleGyro() {
    if (gyro) { setGyro(false); setFeedback('已关闭陀螺仪'); return }
    if (!canOrient || permission.current) return
    permission.current=true
    try {
      const sensor=DeviceOrientationEvent as Orientation
      const result=await (sensor.requestPermission?.() ?? Promise.resolve('granted'))
      if (!mounted.current) return
      if (result!=='granted') { setFeedback('未授予姿态权限，仍可手动旋转');return }
      calibration.current=null
      setFeedback('保持手机正面，正在校准…')
      setGyro(true)
    } catch { if (mounted.current) setFeedback('无法读取手机姿态，仍可手动旋转') }
    finally { permission.current=false }
  }
  function move(event: ReactPointerEvent<HTMLDivElement>) {
    if (!manual || usingOriginal) return
    const started=drag.current
    if (started && started.id===event.pointerId) {
      hovering.current=false
      target.current={ pitch:clamp(started.pitch+(event.clientY-started.y)*.31,42),yaw:clamp(started.yaw+(event.clientX-started.x)*.42,65) }
    } else if (event.pointerType==='mouse' && !gyro && !reduced.current && !started) {
      hovering.current=true
      const bounds=event.currentTarget.getBoundingClientRect()
      target.current={ pitch:clamp((event.clientY-bounds.top-bounds.height/2)*.25,30),yaw:clamp((event.clientX-bounds.left-bounds.width/2)*.31,40) }
    } else return
    schedule()
  }
  function stopDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (drag.current?.id!==event.pointerId) return
    drag.current=null
    if (gyro) calibration.current=null
  }
  function reset() {
    hovering.current=false
    target.current=center
    calibration.current=null
    schedule()
  }
  const renderGpu = gpu && foil && !usingOriginal
  return <div className={styles.preview}>
    <div
      ref={stage}
      tabIndex={0}
      role="group"
      aria-label={`${name}立体预览，可用方向键旋转，Home 恢复正面`}
      className={`${styles.stage} ${manual && !usingOriginal ? styles.drag : ''}`}
      onPointerDown={event => {
        if (!manual || usingOriginal || !event.isPrimary || event.button!==0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,...pose.current}
      }}
      onPointerMove={move}
      onPointerUp={stopDrag}
      onPointerCancel={stopDrag}
      onLostPointerCapture={stopDrag}
      onPointerLeave={() => { if (!gyro && !drag.current && hovering.current) reset() }}
      onKeyDown={event=>{
        if(event.key==='Home'){event.preventDefault();reset();return}
        if(!manual || usingOriginal) return
        const shift={ArrowRight:[0,7],ArrowLeft:[0,-7],ArrowUp:[-7,0],ArrowDown:[7,0]}[event.key]
        if(!shift) return
        event.preventDefault()
        target.current={pitch:clamp(target.current.pitch+shift[0],42),yaw:clamp(target.current.yaw+shift[1],65)}
        schedule()
      }}
    >
      <div className={usingOriginal ? styles.original + " " + styles.plane : styles.plane} ref={plane}>
        {!usingOriginal ? <><div aria-hidden="true" className={styles.engraving} />
          <div className={styles.cardTitle}>私家E院 <span>勋章展览馆</span></div>
          <div className={styles.cardCaption}><strong>{name}</strong><span>展览馆藏品</span></div></> : null}
        <div className={styles.artArea}>
        {/* The original transparency and art are never replaced by the canvas. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imageUrl} className={styles.art} alt={name} draggable={false} hidden={artFailed} onError={()=>setArtFailed(true)}/>
        {artFailed ? <span className={styles.unavailable}>暂时无法加载勋章原图</span> : null}

        {foil && !renderGpu && !usingOriginal && maskUrl ?
          <span aria-hidden="true" className={styles.fallbackAlpha} style={{maskImage:`url(${JSON.stringify(imageUrl)})`,WebkitMaskImage:`url(${JSON.stringify(imageUrl)})`}}><span aria-hidden="true" className={styles.fallback} style={{maskImage:`url(${JSON.stringify(maskUrl)})`,WebkitMaskImage:`url(${JSON.stringify(maskUrl)})`}} /></span> : null}
        </div>
        <canvas ref={glCanvas} aria-hidden="true" className={styles.foil} hidden={!renderGpu}/>
        {foil && !renderGpu && !usingOriginal ? <div aria-hidden="true" className={styles.cardFallback} /> : null}
      </div>
    </div>
    <div className={styles.controls} role="group" aria-label="勋章预览工具">
      <button type="button" aria-pressed={manual} onClick={()=>{setManual(!manual);if(manual)reset()}}>手动旋转</button>
      <button type="button" aria-pressed={gyro} disabled={!canOrient || usingOriginal} onClick={()=>void toggleGyro()}>陀螺仪</button>
      <button type="button" aria-pressed={foil && !usingOriginal} disabled={usingOriginal} onClick={()=>{setGpu(false);setFoil(!foil)}}>烫金效果</button>
      <button type="button" onClick={reset}>恢复正面</button>
      <button type="button" aria-pressed={usingOriginal} onClick={()=>{setGyro(false);setGpu(false);setUsingOriginal(!usingOriginal);reset()}}>查看原图</button>
    </div>
    <p className={styles.hint} aria-live="polite">{feedback || (usingOriginal ? '原图 · 不加光效' : '拖动或使用方向键改变角度')}</p>
  </div>
}
