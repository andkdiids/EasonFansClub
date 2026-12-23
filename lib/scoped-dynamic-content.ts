import { toStoredMediaUrl,PUBLIC_COS_HOST } from './media-url'
export type ScopedDynamicPurpose={kind:'post'|'reply';ownerId:string;postId?:string}
type ParsedPurpose={kind:'post'|'reply'|'concert';ownerId:string;postId?:string}
const id=/^[a-zA-Z0-9_-]{1,191}$/
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[a-f0-9]{12}$/i
export function dynamicContentDirectory(scope:ScopedDynamicPurpose,assetId:string){
  if(!id.test(scope.ownerId)||!uuid.test(assetId)||scope.kind==='reply'&&(!scope.postId||!id.test(scope.postId)))throw Error('Invalid scoped content asset')
  return ['content',scope.ownerId,scope.kind==='post'?'post-gif':'reply-gif',...(scope.kind==='reply'?[scope.postId!]:[]),assetId].join('/')
}
export function readScopedDynamicContentUrl(value:unknown):ParsedPurpose|null{
  if(typeof value!=='string')return null
  try{
    const stored=toStoredMediaUrl(value);if(!stored)return null
    const url=new URL(stored);if(url.hostname.toLowerCase()!==PUBLIC_COS_HOST)return null
    const p=url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if(p[0]!=='content'||!id.test(p[1]||'')||p.at(-1)!=='motion-original.gif')return null
    if(p.length===5&&p[2]==='post-gif'&&uuid.test(p[3]))return {kind:'post',ownerId:p[1]}
    if(p.length===6&&p[2]==='reply-gif'&&id.test(p[3])&&uuid.test(p[4]))return {kind:'reply',ownerId:p[1],postId:p[3]}
    if(p.length===7&&p[2]==='concert-discussion')return {kind:'concert',ownerId:p[1]}
    return null
  }catch{return null}
}
/** Reject a newly scoped attachment from another purpose/owner; leave all historical paths intact. */
export function validateScopedDynamicReferences(value:unknown,scope:ScopedDynamicPurpose,additionalTrustedOwners:readonly string[]=[],existingReferences:unknown=null){
  const retained=new Set<string>()
  const readRetained=[existingReferences]
  while(readRetained.length){
    const item=readRetained.pop()
    if(typeof item==='string'){for(const current of [item,...[...item.matchAll(/\[\[content-image:([^\]]+)\]\]/g)].map(match=>match[1])]){if(readScopedDynamicContentUrl(current)?.kind===scope.kind){const stored=toStoredMediaUrl(current);if(stored)retained.add(stored)}}}
    else if(item&&typeof item==='object'){for(const child of Object.values(item))readRetained.push(child)}
  }
  const stack=[value];let count=0
  while(stack.length){
    if(++count>100000)return false
    const item=stack.pop()
    if(typeof item==='string'){
      const values=[item,...[...item.matchAll(/\[\[content-image:([^\]]+)\]\]/g)].map(match=>match[1])]
      for(const current of values){
        const asset=readScopedDynamicContentUrl(current)
        if(asset&&!retained.has(toStoredMediaUrl(current)||'')&&(asset.kind!==scope.kind||asset.ownerId!==scope.ownerId&&!additionalTrustedOwners.includes(asset.ownerId)||scope.kind==='reply'&&asset.postId!==scope.postId))return false
      }
    }else if(Array.isArray(item)){for(const child of item)stack.push(child)}
    else if(item&&typeof item==='object'){for(const child of Object.values(item))stack.push(child)}
  }
  return true
}
