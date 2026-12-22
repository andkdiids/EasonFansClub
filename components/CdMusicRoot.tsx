'use client'
import { pinCurrentDocumentAudioURL } from '@/lib/web-account-media-view'
import { createContext,useContext,useEffect,useLayoutEffect,useRef,useState,useCallback,type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { MusicPlayerProvider,useMusicPlayer } from './music/MusicPlayerProvider'
import AngelGiftCdDeck,{useCdDeckTray,type CdDeckPoint,type CdDeckPlayback} from './AngelGiftCdDeck'
import { CdDeckDisc } from './AngelGiftCdStage'
import { createCdAudio } from './angel-gift-cd-audio'
import { createCdPlayerBridge,type CdBridgeSnapshot } from '@/lib/angel-gift-cd-player-bridge'
import type { CdPrize } from '@/lib/angel-gift-cd'

type Driver=ReturnType<typeof createCdPlayerBridge>
type Observer={audio:HTMLAudioElement;driver:Driver}
type Surface=ReturnType<typeof useCdRootState>
const Context=createContext<Surface|null>(null)
export const useCdMusicHost=()=>useContext(Context)
function useCdRootState(viewerId:string,scope:string,owned:React.MutableRefObject<Observer|null>,legacy:React.MutableRefObject<(()=>void)|null>){
  const music=useMusicPlayer()
  const current=useRef(music);current.current=music
  const [state,setState]=useState<CdBridgeSnapshot>({serial:null,state:'empty'})
  const [ready,setReady]=useState<{serial:number;title?:string}|null>(null)
  const [expanded,setExpanded]=useState(false)
  const [progress,setProgress]=useState({elapsed:0,duration:0})
  const [levels,setLevels]=useState<number[]>([])
  const [volume,setVolume]=useState(1)
  const volumeRef=useRef(volume);volumeRef.current=volume
  const legacyVolume=useRef<number|null>(null)
  const played=useRef<number|null>(null)
  const [cue]=useState(createCdAudio)
  const bridge=useRef<Driver|null>(null)
  const seq=useRef(0)
  const latest=useRef(0)
  const selection=useRef<{campaignId:string;prize:CdPrize}|null>(null)
  const transport=useCdDeckTray<CdPrize>(true,false)
  if(!bridge.current)bridge.current=createCdPlayerBridge({
    audio:()=>current.current.audioRef.current,origin:()=>location.origin,now:()=>Date.now(),mediaSource:pinCurrentDocumentAudioURL,
    resolve:async(candidate,signal)=>{
      const response=await fetch('/api/angel-gift/cd-preview',{method:'POST',cache:'no-store',signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({campaignId:candidate.campaignId,prizeId:candidate.prizeId})})
      return response.ok?(await response.json()).preview:null
    },
    beforeMediaChange:lease=>{
      const audio=current.current.audioRef.current
      if(lease.kind==='cd'&&audio){
        if(!owned.current)legacyVolume.current=audio.volume
        audio.volume=volumeRef.current
        current.current.suspendForExternalMedia?.()
        owned.current={audio,driver:bridge.current!}
      }else{if(audio&&legacyVolume.current!==null)audio.volume=legacyVolume.current;legacyVolume.current=null;owned.current=null}
    },
    change:setState,
  })
  const driver=bridge.current
  useLayoutEffect(()=>{
    driver.syncIdentity({viewerId,containerId:scope,generation:scope})
    legacy.current=()=>{
      const stage=driver.beginEasMusic()
      if(stage)driver.commitEasMusic(stage)
      latest.current=++seq.current
      cue.stopTransport()
    }
    return ()=>{
      legacy.current=null
      driver.invalidateIdentity()
      owned.current=null
      cue.close()
    }
  },[driver,scope,viewerId,legacy,owned,cue])
  const resetTray=transport.reset
  useEffect(()=>{
    const retire=()=>{
      latest.current=++seq.current
      selection.current=null
      driver.invalidateIdentity()
      cue.stopTransport()
      owned.current=null
      setReady(null)
      resetTray()
      setExpanded(false)
      setProgress({elapsed:0,duration:0})
      setLevels([])
    }
    window.addEventListener('ecfc:account-view-invalidated',retire)
    return()=>window.removeEventListener('ecfc:account-view-invalidated',retire)
  },[driver,cue,owned,resetTray])
  useEffect(()=>{
    if(state.state==='playing'){played.current=state.serial;cue.stopTransport(state.serial??undefined)}
    if(state.state==='empty'){const audio=current.current.audioRef.current;if(audio&&legacyVolume.current!==null)audio.volume=legacyVolume.current;legacyVolume.current=null;owned.current=null;current.current.releaseExternalMedia?.()}
  },[state,owned,cue])
  const requestLoad=async(campaignId:string,prize:CdPrize,audible:boolean,from?:CdDeckPoint)=>{
    if(!prize.badgeId)return false
    if(audible)cue.prepare()
    current.current.prepareExternalMedia?.()
    const serial=++seq.current;latest.current=serial
    const ok=await driver.preflight({campaignId,prizeId:prize.playbackPrizeId||prize.id,serial})
    if(!ok||latest.current!==serial)return false
    selection.current={campaignId,prize}
    setReady({serial,title:driver.pendingSnapshot()?.title})
    transport.load(prize,from,serial)
    cue.acceptedLoad(serial,audible)
    return true
  }
  const requestPlay=(serial:number)=>{
    if(state.state==='empty'&&selection.current){void requestLoad(selection.current.campaignId,selection.current.prize,false);return}
    if(state.serial===serial){
      if(state.state==='paused'||state.state==='blocked'||state.state==='error'){void driver.resume(serial);return}
      if(state.state==='ended'&&selection.current){
        void requestLoad(selection.current.campaignId,selection.current.prize,false)
        return
      }
    }
    void driver.commitCdAfterSeatedAndSpinning(serial)
  }
  const eject=()=>{
    latest.current=++seq.current
    if(transport.tray){driver.cancelPending(transport.tray.serial);driver.eject(transport.tray.serial)}
    const active=driver.activeSnapshot().serial
    if(active)driver.eject(active)
    owned.current=null;current.current.releaseExternalMedia?.();setReady(null);cue.stopTransport();transport.eject()
  }
  useEffect(()=>{
    if(state.state!=='playing')return
    const update=()=>{
      const info=driver.activeDetails()
      if(info)setProgress({elapsed:info.elapsed,duration:info.preview.durationMs/1000})
      if(!expanded||document.hidden)return
      const analyser=current.current.analyserNode
      if(!analyser)return
      const bins=new Uint8Array(analyser.frequencyBinCount)
      analyser.getByteFrequencyData(bins)
      const step=Math.max(1,Math.floor(bins.length/16))
      setLevels(Array.from({length:5},(_,i)=>{
        const values=bins.subarray(i*step,(i+1)*step)
        return values.reduce((a,b)=>a+b,0)/Math.max(1,values.length)/255
      }))
    }
    update()
    const timer=window.setInterval(update,150)
    return()=>window.clearInterval(timer)
  },[state.state,driver,expanded])
  useEffect(()=>{
    if(state.state!=='playing')return
    const controller=new AbortController()
    const validate=async()=>{
      const details=driver.activeDetails()
      if(!details)return
      if(Date.now()>=details.preview.expiresAtMs){driver.eject(state.serial!);return}
      try{
        const response=await fetch(details.preview.streamPath,{method:'HEAD',cache:'no-store',signal:controller.signal})
        if(!controller.signal.aborted&&(response.status===401||response.status===403||response.status===404))driver.eject(state.serial!)
      }catch{/* temporary network issue does not create a new playback */}
    }
    const timer=window.setInterval(()=>void validate(),10000)
    return()=>{controller.abort();window.clearInterval(timer)}
  },[state.state,state.serial,driver])
  const serial=transport.tray?.serial
  const playback:CdDeckPlayback|undefined=serial&&ready?.serial===serial?{
    serial,title:played.current===serial?(state.title??ready.title):undefined,
    elapsed:state.serial===serial?progress.elapsed:0,duration:state.serial===serial?progress.duration:0,levels,volume,
    muted:music.muted,requestStop:value=>{driver.stop(value);setProgress(p=>({...p,elapsed:0}))},
    requestVolume:value=>{setVolume(value);const audio=current.current.audioRef.current;if(audio&&owned.current?.audio===audio)audio.volume=value},requestMute:()=>current.current.toggleMuted(),
    autoplay:true,state:state.serial===serial&&state.state==='playing'?'playing':
      state.state==='empty'||state.serial===serial&&['paused','blocked','error','ended'].includes(state.state)?'paused':'ready',
    requestPlay,requestPause:value=>driver.pause(value)
  }:undefined
  return {transport,expanded,setExpanded,requestLoad,eject,playback,cue}
}
function RootSurface({children,viewerId,scope,owned,legacy}:{children:ReactNode;viewerId:string;scope:string;owned:React.MutableRefObject<Observer|null>;legacy:React.MutableRefObject<(()=>void)|null>}){
  const state=useCdRootState(viewerId,scope,owned,legacy)
  const path=usePathname()
  const tray=state.transport.tray
  const setExpanded=state.setExpanded
  useEffect(()=>{if(path!=='/angel-gift')setExpanded(false)},[path,setExpanded])
  return <Context.Provider value={state}>{children}
    {path!=='/angel-gift'&&!/^\/games\/[^/]+\/play(?:\/|$)/.test(path||'')&&tray&&<AngelGiftCdDeck expanded={state.expanded} onExpandedChange={state.setExpanded}
      tray={{serial:tray.serial,title:tray.disc.title,phase:tray.phase,from:tray.from,face:<CdDeckDisc prize={tray.disc}/>}}
      playback={state.playback} onEject={state.eject}/>}
  </Context.Provider>
}
export function CdMusicRoot({children,viewerId,scope}:{children:ReactNode;viewerId:string;scope:string}){
  const owned=useRef<Observer|null>(null),legacy=useRef<(()=>void)|null>(null)
  const observer={
    owns:(audio:HTMLAudioElement)=>owned.current?.audio===audio,
    onEvent:(audio:HTMLAudioElement,event:'timeupdate'|'loadedmetadata'|'playing'|'pause'|'ended'|'error')=>{
      if(event==='playing'||event==='pause'||event==='ended'||event==='error')owned.current?.driver.onMediaEvent(audio,event)
    }
  }
  const onLegacy=useCallback(()=>legacy.current?.(),[])
  return <MusicPlayerProvider ownedMediaObserver={observer} onLegacyResolvedStart={onLegacy}>
    <RootSurface viewerId={viewerId} scope={scope} owned={owned} legacy={legacy}>{children}</RootSurface>
  </MusicPlayerProvider>
}
