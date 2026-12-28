/** A single short voice/recording owner per account document. The existing
 * music/CD drivers remain authoritative for pausing and resuming their source.
 * A new user music operation invalidates every stale restoration closure. */
export type VoiceMusicSuspension={resume:(stillCurrent:()=>boolean)=>void|Promise<void>}
export type VoiceMusicBridge={suspend:()=>VoiceMusicSuspension|null|undefined}
export function createVoiceMediaCoordinator(){
 let epoch=0
 const bridges=new Map<symbol,{priority:number;bridge:VoiceMusicBridge}>()
 let active:{token:symbol;stop:()=>void;saved:{owner:symbol;suspension:VoiceMusicSuspension}|null}|null=null
 function endWithoutResume(){
  epoch++
  const previous=active;active=null
  previous?.stop()
 }
 function register(bridge:VoiceMusicBridge,priority=0){
  const owner=Symbol('music-bridge');bridges.set(owner,{priority,bridge})
  return ()=>{bridges.delete(owner);if(active?.saved?.owner===owner)endWithoutResume()}
 }
 function suspend(){
  for(const [owner,entry] of [...bridges.entries()].sort((a,b)=>b[1].priority-a[1].priority)){
   const result=entry.bridge.suspend()
   if(result===undefined)continue
   return result?{owner,suspension:result}:null
  }
  return null
 }
 function begin(stop:()=>void){
  const previous=active,saved=previous?previous.saved:suspend(),token=Symbol('voice-media')
  epoch++;active={token,stop,saved}
  // Install the new lease before stopping the old voice; a stale callback
  // cannot resume music between two successive voice comments.
  previous?.stop()
  return {isCurrent:()=>active?.token===token,release(resume=true){
   if(active?.token!==token)return false
   const restore=active.saved;active=null;const ticket=++epoch
   const stillCurrent=()=>epoch===ticket&&!active
   if(resume&&restore&&bridges.has(restore.owner)&&stillCurrent()){try{void Promise.resolve(restore.suspension.resume(stillCurrent)).catch(()=>{})}catch{}}
   return true
  }}
 }
 function musicAction(willPlay:boolean){
  epoch++
  if(!active)return
  active.saved=null
  if(willPlay){const old=active;active=null;old.stop()}
 }
 return {register,begin,musicAction,retire:endWithoutResume,hasActive:()=>active!==null}
}
const voiceMedia=createVoiceMediaCoordinator()
export const registerVoiceMusicBridge=voiceMedia.register
export const beginVoiceMedia=voiceMedia.begin
export const voiceMusicUserAction=voiceMedia.musicAction
export const retireVoiceMedia=voiceMedia.retire
export const hasActiveVoiceMedia=voiceMedia.hasActive
