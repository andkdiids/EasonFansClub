'use client'
import { registerVoiceMusicBridge,retireVoiceMedia,voiceMusicUserAction,type VoiceMusicBridge } from '@/lib/voice-media-session'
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
  const levelBins=useRef<Uint8Array<ArrayBuffer>|null>(null)
  const [volume,setVolume]=useState(1)
  const volumeRef=useRef(volume);volumeRef.current=volume
  const legacyVolume=useRef<number|null>(null)
  const played=useRef<number|null>(null)
  const [cue]=useState(createCdAudio)
  const voiceBridgeRef=useRef<VoiceMusicBridge>({suspend:()=>undefined})
  const bridge=useRef<Driver|null>(null)
  const seq=useRef(0)
  const latest=useRef(0)
  type Selection={serial:number;campaignId:string;prize:CdPrize;title?:string}
  const selection=useRef<Selection|null>(null)
  const activeDisc=useRef<Selection|null>(null)
  const [pendingSerial,setPendingSerial]=useState<number|null>(null)
  const pendingRef=useRef<number|null>(null)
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
  const setLoading=useCallback((serial:number|null)=>{pendingRef.current=serial;setPendingSerial(serial)},[])
  const {restore:restoreTray,eject:ejectTray}=transport
  const restoreConfirmed=useCallback((preferActive=true)=>{
    const active=driver.activeSnapshot()
    const previous=preferActive && activeDisc.current?.serial===active.serial ? activeDisc.current : selection.current
    selection.current=previous
    if(previous){setReady({serial:previous.serial,title:previous.title});restoreTray(previous.prize,previous.serial)}
    else{setReady(null);ejectTray()}
  },[driver,restoreTray,ejectTray])
  useLayoutEffect(()=>{
    driver.syncIdentity({viewerId,containerId:scope,generation:scope})
    legacy.current=()=>{
      const stage=driver.beginEasMusic()
      if(stage)driver.commitEasMusic(stage)
      latest.current=++seq.current
      if(pendingRef.current!==null){setLoading(null);restoreConfirmed(false)}
      cue.stopTransport()
    }
    return ()=>{
      legacy.current=null
      driver.invalidateIdentity()
      owned.current=null
      cue.close()
    }
  },[driver,scope,viewerId,legacy,owned,cue,setLoading,restoreConfirmed])
  const resetTray=transport.reset
  const retired=useRef(false)
  useEffect(()=>{
    const retire=()=>{
      retireVoiceMedia()
      retired.current=true
      latest.current=++seq.current
      setLoading(null)
      selection.current=null
      activeDisc.current=null
      played.current=null
      driver.invalidateIdentity()
      cue.stopTransport()
      owned.current=null
      setReady(null)
      resetTray()
      setExpanded(false)
      setProgress({elapsed:0,duration:0})
      levelBins.current=null
    }
    window.addEventListener('ecfc:account-view-invalidated',retire)
    return()=>window.removeEventListener('ecfc:account-view-invalidated',retire)
  },[driver,cue,owned,resetTray,setLoading])
  useEffect(()=>{
    if(state.state==='playing'){played.current=state.serial;cue.stopTransport(state.serial??undefined)}
    if(state.state==='empty'){const audio=current.current.audioRef.current;if(audio&&legacyVolume.current!==null)audio.volume=legacyVolume.current;legacyVolume.current=null;owned.current=null;current.current.releaseExternalMedia?.()}
  },[state,owned,cue])
  useEffect(()=>{
    if(music.muted)cue.stopTransport()
    const hidden=()=>{if(document.hidden)cue.stopTransport()}
    document.addEventListener('visibilitychange',hidden)
    return()=>document.removeEventListener('visibilitychange',hidden)
  },[music.muted,cue])
  const requestLoad=async(campaignId:string,prize:CdPrize,audible:boolean,from?:CdDeckPoint)=>{
    if(retired.current||!prize.badgeId)return false
    voiceMusicUserAction(true)
    current.current.prepareExternalMedia?.()
    const serial=++seq.current;latest.current=serial
    // Seat the visible disc immediately. The previous authorized lease stays
    // active until the replacement is independently authorized and starts.
    setLoading(serial)
    transport.load(prize,from,serial)
    cue.beginLoad(serial,audible&&!current.current.muted,volumeRef.current)
    const ok=await driver.preflight({campaignId,prizeId:prize.playbackPrizeId||prize.id,serial})
    if(latest.current!==serial)return null
    setLoading(null)
    if(!ok){cue.stopTransport(serial);restoreConfirmed();return false}
    const title=driver.pendingSnapshot()?.title
    selection.current={serial,campaignId,prize,title}
    setReady({serial,title})
    return true
  }
  const requestPlay=(serial:number)=>{
    if(retired.current)return
    if(state.state==='empty'&&selection.current){void requestLoad(selection.current.campaignId,selection.current.prize,false);return}
    if(state.serial===serial){
      if(state.state==='paused'||state.state==='blocked'||state.state==='error'){voiceMusicUserAction(true);void driver.resume(serial);return}
      if(state.state==='ended'&&selection.current){
        void requestLoad(selection.current.campaignId,selection.current.prize,false)
        return
      }
    }
    void driver.commitCdAfterSeatedAndSpinning(serial)
    if(driver.activeSnapshot().serial===serial && driver.activeDetails() && selection.current?.serial===serial)activeDisc.current=selection.current
  }
  const eject=()=>{
    voiceMusicUserAction(false)
    latest.current=++seq.current
    setLoading(null)
    selection.current=null;activeDisc.current=null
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

    }
    update()
    const timer=window.setInterval(update,150)
    return()=>window.clearInterval(timer)
  },[state.state,driver])
  const sampleLevels=useCallback((output:Float32Array)=>{
    const analyser=current.current.analyserNode
    if(!analyser || current.current.muted || !driver.canSampleLevels(!document.hidden))return false
    if(levelBins.current?.length!==analyser.frequencyBinCount)levelBins.current=new Uint8Array(analyser.frequencyBinCount)
    const bins=levelBins.current
    try{analyser.getByteFrequencyData(bins)}catch{return false}
    const step=Math.max(1,Math.floor(bins.length/16))
    for(let i=0;i<output.length;i++){
      let sum=0,count=0
      for(let j=i*step;j<Math.min((i+1)*step,bins.length);j++){sum+=bins[j];count++}
      output[i]=sum/Math.max(1,count)/255*volumeRef.current
    }
    return true
  },[driver])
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
  useEffect(()=>{
    if(state.state!=='ended' || state.serial!==serial || !serial || transport.tray?.phase==='ejecting')return
    if(!driver.eject(serial))return
    selection.current=null;activeDisc.current=null
    setReady(current=>current?.serial===serial?null:current)
    cue.stopTransport(serial)
    transport.eject()
  },[state.state,state.serial,serial,transport,driver,cue])
  const playback:CdDeckPlayback|undefined=serial&&ready?.serial===serial?{
    serial,title:played.current===serial?(state.title??ready.title):undefined,
    elapsed:state.serial===serial?progress.elapsed:0,duration:state.serial===serial?progress.duration:0,sampleLevels,volume,
    muted:music.muted,requestStop:value=>{voiceMusicUserAction(false);driver.stop(value);setProgress(p=>({...p,elapsed:0}))},
    requestVolume:value=>{setVolume(value);const audio=current.current.audioRef.current;if(audio&&owned.current?.audio===audio)audio.volume=value},requestMute:()=>current.current.toggleMuted(),
    autoplay:true,state:state.serial===serial&&state.state==='playing'?'playing':
      state.state==='empty'||state.serial===serial&&['paused','blocked','error','ended'].includes(state.state)?'paused':'ready',
    requestPlay,requestPause:value=>{voiceMusicUserAction(false);return driver.pause(value)}
  }:undefined
  voiceBridgeRef.current={suspend:()=>{
    const pending=driver.pendingSnapshot()?.serial??pendingRef.current
    if(pending!==null&&pending!==undefined){
      latest.current=++seq.current;driver.cancelPending(pending);setLoading(null);cue.stopTransport(pending)
      if(driver.activeSnapshot().serial===null){selection.current=null;setReady(null);ejectTray()}
      else restoreConfirmed()
    }
    const audio=current.current.audioRef.current,active=driver.activeSnapshot()
    if(!audio||owned.current?.audio!==audio)return undefined
    if(active.state!=='playing'||active.serial===null||audio.paused||audio.ended)return null
    const serial=active.serial,source=audio.currentSrc
    if(!driver.pause(serial))return null
    return {resume:async stillCurrent=>{
      if(!stillCurrent()||current.current.audioRef.current!==audio||audio.currentSrc!==source||driver.activeSnapshot().serial!==serial||driver.activeSnapshot().state!=='paused'||audio.ended)return
      await driver.resume(serial)
    }}
  }}
  useEffect(()=>registerVoiceMusicBridge({suspend:()=>voiceBridgeRef.current.suspend()},10),[])
  return {transport,expanded,setExpanded,requestLoad,eject,playback,cue,loadingAudio:pendingSerial!==null&&pendingSerial===serial}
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
      playback={state.playback} loadingAudio={state.loadingAudio} onEject={state.eject}/>}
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
