import { readBrowserAccountView, type BrowserAccountView } from './web-account-browser'

// These are read-only, already-authorized same-origin streaming handlers.
// Never use a query assertion to authorize an API mutation or a general fetch.
// The browser view is deliberately not a credential: only the HttpOnly cookie
// can resolve the actual server-side actor, and the handler checks media rights.
const frame = 'ecfcAccountView'
const generation = 'ecfcAccountGeneration'
export function isWebAccountProtectedAudioPath(pathname: string) {
  return /^\/api\/angel-gift\/cd-preview\/[a-z0-9_-]{1,80}\/audio$/i.test(pathname)
    || /^\/api\/music\/songs\/[a-z0-9_-]{1,80}\/playback\/audio$/i.test(pathname)
}
export function readWebAccountMediaReadView(target: string) {
  const at=target.indexOf('?')
  if(at<0)return {present:false,view:null}
  const params=new URLSearchParams(target.slice(at+1))
  const groups=params.getAll(frame),versions=params.getAll(generation)
  if(!groups.length&&!versions.length)return {present:false,view:null}
  return {present:true,view:groups.length===1&&versions.length===1&&isWebAccountProtectedAudioPath(target.slice(0,at))
    ? readBrowserAccountView({containerId:groups[0],generation:versions[0]}) : null}
}
/** Invoke only after admission; preserve the original media route's strict query contract. */
export function stripWebAccountMediaReadView(target: string) {
  const at=target.indexOf('?')
  if(at<0)return target
  const params=new URLSearchParams(target.slice(at+1))
  params.delete(frame);params.delete(generation)
  return target.slice(0,at)+(params.size?'?'+params.toString():'')
}
export function pinWebAccountAudioURL(value: string, origin: string, view: BrowserAccountView | null) {
  if(!view)return value
  const captured=readBrowserAccountView(view)
  if(!captured)throw new TypeError('Invalid account media view')
  const url=new URL(value,origin)
  if(url.origin!==origin||!isWebAccountProtectedAudioPath(url.pathname))return value
  const existing=readWebAccountMediaReadView(url.pathname+url.search)
  if(existing.present&&(!existing.view||existing.view.containerId!==captured.containerId||existing.view.generation!==captured.generation)) throw new Error('STALE_ACCOUNT_VIEW')
  url.searchParams.set(frame,captured.containerId)
  url.searchParams.set(generation,captured.generation)
  return url.pathname+url.search
}
export function pinCurrentDocumentAudioURL(value: string) {
  if(typeof window==='undefined')return value
  const scope=document.documentElement.dataset.ecfcAccountScope
  if(!scope)return value
  const [containerId,generation,...rest]=scope.split(':')
  const view=rest.length?null:readBrowserAccountView({containerId,generation})
  if(!view)throw new Error('STALE_ACCOUNT_VIEW')
  return pinWebAccountAudioURL(value,window.location.origin,view)
}
