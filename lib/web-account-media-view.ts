import { readBrowserAccountView, type BrowserAccountView } from './web-account-browser'
import type { LegacyAccountView } from './web-account-legacy-view'

// Only audited, native, read-only media handlers. They retain all existing
// owner, role, revision, range and cache checks. No API write is admitted here.
const frame = 'ecfcAccountView'
const generation = 'ecfcAccountGeneration'
const legacyOwner = 'ecfcLegacyOwner'
const legacyVersion = 'ecfcLegacyVersion'
const id = '[a-zA-Z0-9_-]{1,191}'
const protectedPaths = [
  // The handler still independently verifies published public artwork and key bounds.
  /^\/api\/badge-static$/,
  new RegExp('^/api/angel-gift/cd-preview/'+id+'/audio$'),
  new RegExp('^/api/voice-comment/audio/'+id+'$'),
  new RegExp('^/api/admin/voice-comments/reports/'+id+'/evidence$'),
  new RegExp('^/api/music/songs/'+id+'/playback/audio$'),
  new RegExp('^/api/media/live-photo/'+id+'/(?:cover|video)$'),
  new RegExp('^/api/media/post-video/'+id+'/(?:cover|video)$'),
  new RegExp('^/api/entertainment/guess-song/sessions/'+id+'/audio$'),
  new RegExp('^/api/entertainment/guess-song/duel/matches/'+id+'/audio$'),
  new RegExp('^/api/checkin/makeup/challenge/'+id+'/audio$'),
  new RegExp('^/api/admin/badges/'+id+'/cd-music/clip/audio$'),
  new RegExp('^/api/admin/entertainment/guess-song/questions/'+id+'/preview/audio$'),
  new RegExp('^/api/salon/media/'+id+'/original$'),
  new RegExp('^/api/studio/frame-assets/'+id+'$'),
  new RegExp('^/api/activities/'+id+'/assets/'+id+'/preview$'),
  new RegExp('^/api/activities/'+id+'/v2/submissions/'+id+'/assets/'+id+'/original$'),
  new RegExp('^/api/activities/'+id+'/form-submissions/'+id+'/(?:replies/'+id+'/)?assets/'+id+'/original$'),
]
export function isWebAccountProtectedMediaPath(pathname: string) {
  return protectedPaths.some(pattern => pattern.test(pathname))
}
export const isWebAccountProtectedAudioPath = isWebAccountProtectedMediaPath
function parseLegacyView(value: unknown):LegacyAccountView|null {
  if(!value||typeof value!=='object')return null
  const {ownerId,sessionVersion}=value as Partial<LegacyAccountView>
  return typeof ownerId==='string'&&/^[a-z0-9_-]{1,80}$/i.test(ownerId)&&typeof sessionVersion==='string'&&/^[a-f0-9]{64}$/.test(sessionVersion)?{ownerId,sessionVersion}:null
}
export type MediaDocumentView=Readonly<{view:BrowserAccountView|null;legacyView:LegacyAccountView|null}>
export function readWebAccountMediaReadView(target: string) {
  const empty={present:false,view:null,legacyView:null}
  const at=target.indexOf('?')
  if(at<0)return empty
  const params=new URLSearchParams(target.slice(at+1))
  const groups=params.getAll(frame),versions=params.getAll(generation),owners=params.getAll(legacyOwner),sessions=params.getAll(legacyVersion)
  if(!groups.length&&!versions.length&&!owners.length&&!sessions.length)return empty
  if(!isWebAccountProtectedMediaPath(target.slice(0,at)))return {...empty,present:true}
  const view=groups.length===1&&versions.length===1&&!owners.length&&!sessions.length
    ? readBrowserAccountView({containerId:groups[0],generation:versions[0]}) : null
  const legacyView=owners.length===1&&sessions.length===1&&!groups.length&&!versions.length
    ? parseLegacyView({ownerId:owners[0],sessionVersion:sessions[0]}) : null
  return {present:true,view,legacyView}
}
/** Invoke only after admission; preserve the caller's original media query. */
export function stripWebAccountMediaReadView(target: string) {
  const at=target.indexOf('?')
  if(at<0)return target
  // Keep original escaping, order and repeated application-owned parameters.
  const kept=target.slice(at+1).split('&').filter(part=>{
    try{return ![frame,generation,legacyOwner,legacyVersion].includes(decodeURIComponent(part.split('=')[0]))}
    catch{return true}
  })
  return target.slice(0,at)+(kept.length?'?'+kept.join('&'):'')
}
const officialOrigins=new Set(['https://ecfc.fans','https://www.ecfc.fans'])
export function pinWebAccountMediaURL(value:string, origin:string, documentView:MediaDocumentView) {
  const captured=readBrowserAccountView(documentView.view), legacy=parseLegacyView(documentView.legacyView)
  if(!captured&&!legacy)return value
  if(captured&&legacy)throw new TypeError('Ambiguous media account view')
  let url:URL
  try{url=new URL(value,origin)}catch{return value}
  // Historical native URLs may contain the canonical app host. A Web document
  // uses its own host-only session, never forwards an assertion to another host.
  if((url.origin!==origin&&!(officialOrigins.has(origin)&&officialOrigins.has(url.origin)))||!isWebAccountProtectedMediaPath(url.pathname)||url.username||url.password)return value
  const existing=readWebAccountMediaReadView(url.pathname+url.search)
  if(existing.present){
    if(captured&&(!existing.view||existing.view.containerId!==captured.containerId||existing.view.generation!==captured.generation))throw new Error('STALE_ACCOUNT_VIEW')
    if(legacy&&(!existing.legacyView||existing.legacyView.ownerId!==legacy.ownerId||existing.legacyView.sessionVersion!==legacy.sessionVersion))throw new Error('STALE_ACCOUNT_VIEW')
    return url.pathname+url.search+url.hash
  }
  const suffix=captured?frame+'='+encodeURIComponent(captured.containerId)+'&'+generation+'='+encodeURIComponent(captured.generation):
    legacyOwner+'='+encodeURIComponent(legacy!.ownerId)+'&'+legacyVersion+'='+encodeURIComponent(legacy!.sessionVersion)
  return url.pathname+(url.search?url.search+'&':'?')+suffix+url.hash
}
export function pinWebAccountAudioURL(value:string,origin:string,view:BrowserAccountView|null){
  if(view&&!readBrowserAccountView(view))throw new TypeError('Invalid account media view')
  return pinWebAccountMediaURL(value,origin,{view,legacyView:null})
}
export function pinCurrentDocumentAudioURL(value: string) {
  if(typeof window==='undefined')return value
  if(document.documentElement.dataset.ecfcAccountRetired==='1')throw new Error('STALE_ACCOUNT_VIEW')
  const {ecfcAccountScope,ecfcLegacyOwner,ecfcLegacyVersion}=document.documentElement.dataset
  if(ecfcAccountScope){
    const [containerId,generation,...rest]=ecfcAccountScope.split(':')
    const view=rest.length?null:readBrowserAccountView({containerId,generation})
    if(!view)throw new Error('STALE_ACCOUNT_VIEW')
    return pinWebAccountMediaURL(value,window.location.origin,{view,legacyView:null})
  }
  if(ecfcLegacyOwner||ecfcLegacyVersion){
    const legacyView=parseLegacyView({ownerId:ecfcLegacyOwner,sessionVersion:ecfcLegacyVersion})
    if(!legacyView)throw new Error('STALE_ACCOUNT_VIEW')
    return pinWebAccountMediaURL(value,window.location.origin,{view:null,legacyView})
  }
  return value
}
