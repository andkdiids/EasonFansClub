// Tab-local, viewer-scoped navigation only. Never persist content, credentials,
// profile data or a caller-supplied return URL in storage or query strings.
type Entry = { key:string|null; index:number|null }
type Bookmark = {
  id:number; scope:string; source:string; sourceEntry:Entry; target:string; targetEntry:Entry|null
  modal:boolean; at:number; y:number; anchorId:string|null; anchorOccurrence:number; anchorPostId:string|null; anchorTop:number
  fishPostId:string|null; fishHistory:boolean; innerY:number|null; innerOffset:number|null; expanded:string[]
}
const sourceMarker='__ecfcPostProfileSource'
const modalMarker='__ecfcPostProfileModal'
const targetMarker='__ecfcPostProfileTarget'
const lifetime=10*60_000
const visits=new Map<number,Bookmark>()
let viewer='',serial=0,pending:number|null=null,returned:number|null=null,activeTarget:number|null=null

const current=()=>window.location.pathname+window.location.search+window.location.hash
const state=()=>window.history.state||{}
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,191}$/.test(id)

export function postProfileSafeSource(value:string){
  if(!value.startsWith('/')||value.startsWith('//')||value.length>4096||/[\u0000-\u001f\u007f\\]/u.test(value))return false
  try{
    const url=new URL(value,'https://ecfc.internal')
    return url.origin==='https://ecfc.internal'&&
      (['/','/forum','/search','/trending','/anywhere-door'].includes(url.pathname)||/^\/posts\/(?!new(?:\/|$))[A-Za-z0-9_-]{1,191}\/?$/.test(url.pathname))
  }catch{return false}
}

function profilePath(value:string){
  try{const url=new URL(value,window.location.origin);return url.origin===window.location.origin&&/^\/user\/\d+\/?$/.test(url.pathname)?url.pathname.replace(/\/$/,''):null}catch{return null}
}
function entry():Entry{
  const nav=(window as Window & {navigation?:{currentEntry?:{key?:string;index?:number}}}).navigation?.currentEntry
  return {key:nav?.key||null,index:typeof nav?.index==='number'&&nav.index>=0?nav.index:null}
}
function sameEntry(a:Entry,b:Entry){
  return a.key!==null?a.key===b.key:a.index===null||a.index===b.index
}
function read(id:unknown){
  const visit=typeof id==='number'?visits.get(id):undefined
  return visit&&visit.scope===viewer&&Date.now()-visit.at<=lifetime?visit:null
}
function fishId(value:string){
  const hash=new URL(value,'https://ecfc.internal').hash
  if(!hash.startsWith('#fish-post='))return null
  try{const id=decodeURIComponent(hash.slice(11));return validId(id)?id:null}catch{return null}
}
function replyAnchor(node:HTMLElement){
  return node.closest<HTMLElement>('[id^="reply-"],[id^="fish-mode-reply-"],[data-post-id]')
}
function fishScroller(node?:HTMLElement|null){
  return node?.closest<HTMLElement>('.fish-mode-preview-body')||null
}
export function resetPostProfileVisits(scope=viewer){
  viewer=scope
  pending=returned=activeTarget=null
  visits.clear()
}
export function setPostProfileViewer(scope:string){if(scope!==viewer)resetPostProfileVisits(scope)}

export function beginPostProfileCard(scope:string,targetHref:string,trigger:HTMLElement){
  if(scope!==viewer||!trigger.isConnected||!postProfileSafeSource(current()))return null
  const target=profilePath(targetHref)
  if(!target)return null
  const id=++serial,source=current(),anchor=replyAnchor(trigger),inner=fishScroller(trigger)
  const fishPostId=fishId(source)
  const expandedRoot=fishPostId?document.querySelector('[data-fish-mode-preview]'):document.querySelector('[data-post-profile-replies]')
  const expanded=expandedRoot?Array.from(expandedRoot.querySelectorAll<HTMLElement>('[data-post-profile-expanded]')).map(node=>node.dataset.postProfileExpanded).filter(validId).slice(0,100):[]
  const bookmark:Bookmark={
    id,scope,source,sourceEntry:entry(),target,targetEntry:null,modal:false,at:Date.now(),y:window.scrollY,
    anchorId:anchor?.id&&/^(?:reply-|fish-mode-reply-)[A-Za-z0-9_-]{1,191}$/.test(anchor.id)?anchor.id:null,
    anchorOccurrence:anchor?.id&&/^(?:reply-|fish-mode-reply-)[A-Za-z0-9_-]{1,191}$/.test(anchor.id)?Array.from(document.querySelectorAll('[id="'+anchor.id+'"]')).indexOf(anchor):0,
    anchorPostId:anchor&&validId(anchor.dataset.postId)?anchor.dataset.postId:null,
    anchorTop:(anchor||trigger).getBoundingClientRect().top,
    fishPostId,fishHistory:Boolean(fishPostId&&state().fishPreviewPostId===fishPostId),
    innerY:inner?inner.scrollTop:null,
    innerOffset:inner?(anchor||trigger).getBoundingClientRect().top-inner.getBoundingClientRect().top:null,
    expanded,
  }
  visits.set(id,bookmark);if(visits.size>16)visits.delete(visits.keys().next().value!)
  returned=null;pending=null
  try{
    window.history.replaceState({...state(),[sourceMarker]:id},'')
    window.history.pushState({...state(),[modalMarker]:id},'')
    bookmark.modal=true
  }catch{/* The ordinary profile link remains usable if browser history is not writable. */}
  return id
}

/** Explicit modal closure consumes the temporary entry, never the source post. */
export function closePostProfileCard(id:number|null){
  const visit=read(id)
  if(visit?.modal&&visit.source===current()&&state()[modalMarker]===id){window.history.back();return true}
  return false
}

/** Only a normal same-tab successful profile CTA may commit the bookmark. */
export function preparePostProfileNavigation(id:number|null,targetHref:string){
  const visit=read(id)
  if(!visit||visit.source!==current()||visit.target!==profilePath(targetHref))return 'push' as const
  if(visit.modal&&state()[modalMarker]!==id)return 'push' as const
  if(!visit.modal&&state()[sourceMarker]!==id)return 'push' as const
  pending=id
  return visit.modal?'replace' as const:'push' as const
}

export function finishPostProfileNavigation(){
  const visit=read(pending)
  if(visit&&profilePath(current())===visit.target){
    const actual=entry()
    if(visit.sourceEntry.index===null||actual.index===null||actual.index===visit.sourceEntry.index+1){
      visit.targetEntry=actual
      try{
        const next={...state(),[targetMarker]:visit.id};delete next[modalMarker]
        window.history.replaceState(next,'')
      }catch{/* No verified return without a target marker. */}
    }
    pending=null;returned=null;activeTarget=visit.targetEntry?visit.id:null
  }else if(visit&&current()!==visit.source){pending=null}
  const existing=read(state()[targetMarker])
  if(existing?.targetEntry&&existing.target===profilePath(current())&&sameEntry(existing.targetEntry,entry()))activeTarget=existing.id
  else if(!visit||visit.target!==profilePath(current()))activeTarget=null
  if(read(returned)?.source!==current())returned=null
}

export function notePostProfileReturnPop(event:PopStateEvent){
  const marker=event.state?.[sourceMarker]
  const visit=read(activeTarget)
  // A source marker alone is insufficient: it must belong to an observed,
  // committed profile visit in this viewer's tab, returning to the exact entry.
  returned=visit&&visit.targetEntry&&visit.source===current()&&sameEntry(visit.sourceEntry,entry())&&(marker===undefined||marker===visit.id)?visit.id:null
  pending=null;activeTarget=null
}

export function canGoBackFromPostProfile(){
  const marker=state()[targetMarker]
  const visit=read(activeTarget ?? marker)
  return Boolean(visit?.targetEntry&&visit.target===profilePath(current())&&sameEntry(visit.targetEntry,entry())&&(marker===undefined||marker===visit.id))
}

export function getPostProfileReturn(){
  if(typeof window==='undefined')return null
  const visit=read(returned)
  return visit?.source===current()?visit:null
}

/** Fish's modal-close path can also observe the original entry (without a
 * committed profile visit) after the temporary card history entry is popped. */
export function getPostProfileFishSource(){
  if(typeof window==='undefined')return null
  const visit=getPostProfileReturn()||read(state()[sourceMarker])
  return visit?.fishPostId&&visit.source===current()&&sameEntry(visit.sourceEntry,entry())?visit:null
}

export function restoredPostProfileThreads(postId:string,fish=false):Record<string,boolean>{
  const visit=getPostProfileReturn()
  if(!visit)return {}
  const source=new URL(visit.source,'https://ecfc.internal')
  const valid=fish?visit.fishPostId===postId:source.pathname==='/posts/'+encodeURIComponent(postId)
  return valid?Object.fromEntries(visit.expanded.map(id=>[id,true])):{}
}

export function restorePostProfileReturn(){
  const visit=getPostProfileReturn()
  if(!visit)return
  let frame=0,done=false,stableSince=0
  const start=performance.now()
  const cancelInputs=['wheel','touchstart','pointerdown','keydown'] as const
  const stop=()=>{if(done)return;done=true;window.cancelAnimationFrame(frame);cancelInputs.forEach(type=>window.removeEventListener(type,stop))}
  const step=()=>{
    if(done||getPostProfileReturn()!==visit)return stop()
    const root=visit.fishPostId?document.querySelector<HTMLElement>('.fish-mode-preview-body'):null
    const matching=visit.anchorId?Array.from(document.querySelectorAll<HTMLElement>('[id="'+visit.anchorId+'"]')):[]
    const byId=matching[visit.anchorOccurrence]||matching.find(node=>node.getClientRects().length)||null
    const byPost=visit.anchorPostId?Array.from(document.querySelectorAll<HTMLElement>('[data-post-id]')).find(node=>node.dataset.postId===visit.anchorPostId&&!node.closest('[inert]')&&node.getClientRects().length):null
    const anchor=byId?.getClientRects().length?byId:byPost||null
    const maxY=Math.max(0,(document.scrollingElement?.scrollHeight||0)-window.innerHeight)
    const desiredY=anchor&&!visit.fishPostId?Math.max(0,window.scrollY+anchor.getBoundingClientRect().top-visit.anchorTop):visit.y
    const y=Math.min(desiredY,maxY)
    let reached=desiredY<=maxY+1&&Math.abs(window.scrollY-y)<=2
    if(Math.abs(window.scrollY-y)>2)window.scrollTo({top:y,behavior:'instant'})
    if(visit.innerY!==null){
      if(root){
        const expected=anchor&&root.contains(anchor)&&visit.innerOffset!==null?Math.max(0,root.scrollTop+anchor.getBoundingClientRect().top-root.getBoundingClientRect().top-visit.innerOffset):visit.innerY
        const max=Math.max(0,root.scrollHeight-root.clientHeight),innerY=Math.min(expected,max)
        reached=reached&&expected<=max+1&&Math.abs(root.scrollTop-innerY)<=2
        if(Math.abs(root.scrollTop-innerY)>2)root.scrollTo({top:innerY,behavior:'instant'})
      }else reached=false
    }
    const now=performance.now()
    if(now-start>=4500)return stop()
    if(reached&&(!visit.anchorId&&!visit.anchorPostId||anchor)){
      if(!stableSince)stableSince=now
      if(now-stableSince>250)return stop()
    }else stableSince=0
    frame=window.requestAnimationFrame(step)
  }
  cancelInputs.forEach(type=>window.addEventListener(type,stop,{passive:true}))
  frame=window.requestAnimationFrame(step)
  return stop
}
