'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { useDecoration } from './DecorationProvider'
import { christmasSnowMix, christmasSnowSizes, isQuietSnowRoute, paintChristmasSnowAtlas, type SnowKind } from './christmasSnow'

type Flake={ x:number;y:number;depth:number;phase:number;angle:number;spin:number;kind:SnowKind }
type EffectRange={desktop:boolean;mobile:boolean;day:boolean;midnight:boolean}
const limits={LIGHT:20,STANDARD:48,RICH:64}

export function DecorationSnow({ preview=false,previewDevice,previewScheme }: Readonly<{preview?:boolean;previewDevice?:'DESKTOP'|'MOBILE';previewScheme?:'DAY'|'MIDNIGHT'}>) {
  const pathname=usePathname()
  const state=useDecoration()
  const pref=state?.snapshot.preference
  const effect=state?.snapshot.activePack?.slots.effect?.[0]
  const density=pref?.density
  const vintage=state?.snapshot.activePack?.id==='merry-christmas'
  const effectRange=effect && {
    desktop:effect.devices.includes('DESKTOP'),mobile:effect.devices.includes('MOBILE'),
    day:effect.schemes.includes('DAY'),midnight:effect.schemes.includes('MIDNIGHT'),
  }
  const pausedRoute=!preview && (/^\/(?:admin|login|register|forgot-password|welcome)(?:\/|$)/.test(pathname) ||
    /^\/posts\/(?:new|[^/]+\/edit)\/?$/.test(pathname) || /^\/games\/[^/]+\/play(?:\/|$)/.test(pathname) ||
    /^\/(?:games|entertainment)\/guess-song\/duel(?:\/|$)/.test(pathname) || /^\/games\/undercover-star(?:\/|$)/.test(pathname))
  const enabled=Boolean(pref?.snow && effect?.animation==='SNOW' && !pausedRoute)
  const canvas=useRef<HTMLCanvasElement>(null)
  const motion=useRef<(() => void) | null>(null)
  const range=useRef<EffectRange|undefined>(effectRange)
  range.current=effectRange
  const quietRoute=useRef(false)
  quietRoute.current=!preview && isQuietSnowRoute(pathname)

  useEffect(()=>{
    if(!enabled || !density || !canvas.current) return
    const target=canvas.current
    const context=target.getContext('2d',{alpha:true})
    if(!context) { target.dataset.snowStatus='canvas-unavailable'; return }
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)')
    const phone=window.matchMedia('(max-width: 767px)')
    const flakes:Flake[]=[]
    const atlases = vintage ? [false, true].map(dark => {
      const source=document.createElement('canvas')
      return {source, atlas:paintChristmasSnowAtlas(source,dark)}
    }) : []
    let chatOpen=false, nextModeCheck=0
    let width=0,height=0,frame=0,last=0,drawLast=0,drawLoad=0,count=0
    const weak=(navigator.hardwareConcurrency||4)<=4
    const view=()=>preview ? target.getBoundingClientRect() : {width:window.innerWidth,height:window.innerHeight}
    const resize=()=>{
      const size=view()
      width=Math.max(1,Math.floor(size.width));height=Math.max(1,Math.floor(size.height))
      const dpr=Math.min(window.devicePixelRatio||1,phone.matches ? 1.25 : 1.5,Math.sqrt((vintage?1_800_000:2_400_000)/(width*height)))
      const pixelsWidth=Math.max(1,Math.floor(width*dpr)),pixelsHeight=Math.max(1,Math.floor(height*dpr))
      if(target.width!==pixelsWidth||target.height!==pixelsHeight){target.width=pixelsWidth;target.height=pixelsHeight;context.setTransform(dpr,0,0,dpr,0,0)}
      const configured=limits[density]
      const wideArea = !preview&&!phone.matches&&density!=='LIGHT' ? Math.min(1.32,Math.max(1,Math.sqrt(width*height/850_000))) : 1
      count=Math.max(6,Math.min(vintage?64:72,Math.round(configured*wideArea*(phone.matches?(vintage?.52:.58):1)*(weak?(vintage?.61:.68):1)*(preview?.65:1))))
      while(flakes.length<count) flakes.push({
        x:Math.random(),y:Math.random(),depth:.18+Math.random()*.82,phase:Math.random()*Math.PI*2,
        angle:Math.random()*Math.PI*2,spin:(.09+Math.random()*.31)*(Math.random()<.5?-1:1),
        kind:christmasSnowMix[flakes.length%christmasSnowMix.length],
      })
      if(flakes.length>count) flakes.length=count
    }
    const stop=()=>{
      if(frame) cancelAnimationFrame(frame)
      frame=0;last=0;drawLast=0
      context.clearRect(0,0,width,height)
      target.dataset.snowRunning='false'
    }
    const draw=(ts:number)=>{
      if(!last) last=ts
      if(vintage && !preview && ts>=nextModeCheck){
        chatOpen=Boolean(document.querySelector('.friend-dock-panel.is-chat'))
        nextModeCheck=ts+500
      }
      const quiet=vintage && (quietRoute.current||chatOpen)
      const interval=vintage ? (weak ? 62 : phone.matches || quiet ? 48 : 38) : 32
      if(ts-drawLast>=interval){
        const drawStart=performance.now()
        const dt=Math.min(vintage?.09:.06,(ts-last)/1000)
        last=ts;drawLast=ts
        const dark=previewScheme ? previewScheme==='MIDNIGHT' : document.documentElement.dataset.theme==='midnight'
        context.clearRect(0,0,width,height)
        const sprite=atlases[dark?1:0]
        const visibleCount=quiet ? Math.ceil(flakes.length*.46) : flakes.length
        for(let i=0;i<flakes.length;i++){
          const flake=flakes[i]
          flake.phase+=dt*(.35+flake.depth*.3)
          flake.y+=dt*(vintage ? 7+flake.depth*19 : 9+flake.depth*23)/height
          flake.x+=Math.sin(flake.phase)*dt*(3+flake.depth*10)/width
          if(flake.y>1.015){flake.y=-.015;flake.x=Math.random()}
          if(flake.x>1.03)flake.x=-.02
          if(flake.x<-.03)flake.x=1.02
          if(i>=visibleCount) continue
          if(sprite?.atlas){
            const px=flake.x*width, py=flake.y*height
            const [min,max]=christmasSnowSizes[flake.kind]
            const size=Math.min(12,(min+(max-min)*flake.depth)*(phone.matches || previewDevice==='MOBILE' ? .86 : 1))
            const edge=Math.min(1,Math.max(0,py/24),Math.max(0,(height-py)/24))
            context.globalAlpha=((dark?.23:.2)+flake.depth*(dark?.30:.23))*edge*(quiet?.8:1)
            const cell=sprite.atlas.cell, sx=sprite.atlas.frames[flake.kind]*cell
            if(flake.kind==='flake'||flake.kind==='crystal'){
              flake.angle+=dt*flake.spin
              context.save()
              context.translate(px,py);context.rotate(flake.angle)
              context.drawImage(sprite.source,sx,0,cell,cell,-size/2,-size/2,size,size)
              context.restore()
            }else{
              context.drawImage(sprite.source,sx,0,cell,cell,px-size/2,py-size/2,size,size)
            }
            continue
          }
          const clear = !preview&&!phone.matches
          const px=flake.x*width,py=flake.y*height
          context.fillStyle=vintage?(dark?'#fff3db':clear?'#b9b09f':'#e1d2aa'):dark?'#f3fbff':clear?'#a5c9dd':'#c6dbe4'
          context.globalAlpha=(dark?.21:clear?.33:.28)+flake.depth*(clear?.45:.40)
          if(vintage)context.globalAlpha*=.68
          const radius=.6+flake.depth*(vintage?1.55:clear?2.55:2.1)
          context.beginPath();context.arc(px,py,radius,0,Math.PI*2);context.fill()
          if(vintage&&flake.depth>.92){
            context.strokeStyle=context.fillStyle;context.lineWidth=.55;context.beginPath()
            context.moveTo(px-radius*1.65,py);context.lineTo(px+radius*1.65,py)
            context.moveTo(px,py-radius*1.65);context.lineTo(px,py+radius*1.65);context.stroke()
          }
        }
        if(performance.now()-drawStart>7 && ++drawLoad>=6 && flakes.length>8){flakes.length=Math.max(8,flakes.length-4);drawLoad=0}
        context.globalAlpha=1
      }
      frame=requestAnimationFrame(draw)
    }
    const reconcile=()=>{
      const rules=range.current
      const midnight=previewScheme ? previewScheme==='MIDNIGHT' : document.documentElement.dataset.theme==='midnight'
      const allow=rules && ((previewDevice ? previewDevice==='MOBILE' : phone.matches)?rules.mobile:rules.desktop) && (midnight?rules.midnight:rules.day)
      if(!allow || document.hidden || reduced.matches){
        target.dataset.snowStatus=reduced.matches?'reduced-motion':document.hidden?'background':'outside-effect-range'
        stop(); return
      }
      target.dataset.snowStatus='running'
      resize()
      if(!frame)frame=requestAnimationFrame(draw)
      target.dataset.snowRunning='true'
    }
    motion.current=reconcile
    const observer=new MutationObserver(reconcile)
    observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
    const resizeObserver=typeof ResizeObserver!=='undefined' && preview ? new ResizeObserver(reconcile) : null
    resizeObserver?.observe(target)
    const motionEvents=[reduced,phone]
    for(const media of motionEvents){if(media.addEventListener) media.addEventListener('change',reconcile); else media.addListener(reconcile)}
    window.addEventListener('resize',reconcile,{passive:true})
    document.addEventListener('visibilitychange',reconcile)
    reconcile()
    return()=>{
      stop()
      motion.current=null
      observer.disconnect();resizeObserver?.disconnect()
      for(const media of motionEvents){if(media.removeEventListener)media.removeEventListener('change',reconcile); else media.removeListener(reconcile)}
      window.removeEventListener('resize',reconcile)
      document.removeEventListener('visibilitychange',reconcile)
      target.width=1;target.height=1;flakes.length=0
      for(const {source} of atlases){source.width=1;source.height=1}
    }
  },[density,enabled,preview,previewDevice,previewScheme,vintage])
  useEffect(()=>{motion.current?.()},[effect])
  if(!enabled) return null
  return <canvas ref={canvas} data-decoration-snow={preview?'preview':'live'} aria-hidden="true" style={{opacity:effect?.opacity ?? 1}} />
}
