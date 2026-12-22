import { readBrowserAccountView } from './web-account-browser'

type UploadTarget=Pick<XMLHttpRequest,'setRequestHeader'>
type DocumentScope=Readonly<{ecfcAccountScope?:string;ecfcLegacyOwner?:string;ecfcLegacyVersion?:string}>
/** Only call on the two audited same-origin upload endpoints. COS presigned
 * uploads remain untouched; never attach a site identity header externally. */
export function setPinnedUploadView(target:UploadTarget,scope:DocumentScope) {
  if(scope.ecfcAccountScope){
    const [containerId,generation,...rest]=scope.ecfcAccountScope.split(':')
    const view=rest.length?null:readBrowserAccountView({containerId,generation})
    if(!view)throw new Error('STALE_ACCOUNT_VIEW')
    target.setRequestHeader('x-ecfc-account-container',view.containerId)
    target.setRequestHeader('x-ecfc-account-generation',view.generation)
  }else if(scope.ecfcLegacyOwner||scope.ecfcLegacyVersion){
    if(!scope.ecfcLegacyOwner||!/^[a-z0-9_-]{1,80}$/i.test(scope.ecfcLegacyOwner)||!scope.ecfcLegacyVersion||!/^[a-f0-9]{64}$/.test(scope.ecfcLegacyVersion))throw new Error('STALE_ACCOUNT_VIEW')
    target.setRequestHeader('x-ecfc-account-legacy-owner',scope.ecfcLegacyOwner)
    target.setRequestHeader('x-ecfc-account-legacy-session',scope.ecfcLegacyVersion)
  }
}
export function setCurrentDocumentUploadView(target:UploadTarget){
  if(typeof document==='undefined')return
  const {ecfcAccountScope,ecfcLegacyOwner,ecfcLegacyVersion}=document.documentElement.dataset
  setPinnedUploadView(target,{ecfcAccountScope,ecfcLegacyOwner,ecfcLegacyVersion})
}
